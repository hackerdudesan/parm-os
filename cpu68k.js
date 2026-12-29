'use strict';
/*
 * cpu68k.js — clean-room Motorola 68000 CPU interpreter (subset covering the
 * instructions used by typical compiled/assembled code) + a tiny machine:
 *   - 16 MiB flat memory (24-bit bus, DragonBall-style)
 *   - framebuffer window at 0xF00000: 160x160, 1bpp, 20 bytes/row, 3200 bytes
 *   - pen registers: 0xFF0000 down(8bit) 0xFF0002 x(16bit) 0xFF0004 y(16bit)
 *   - button register: 0xFF0006 (bit0 = "Home" hardware button)
 *   - memory-mapped I/O reads: the OS layer may register live-value
 *     providers for single addresses in `ioRead` (Map addr -> () =>
 *     byte); reads of those addresses return the provider's current
 *     value instead of the stored byte, like real hardware registers
 *   - A-line opcodes (0xAxxx) are syscalls: id = opcode & 0x0FFF,
 *     args in D1/D2/A0, return value in D0. Syscall 0 = halt.
 * Written from scratch for this project. No Palm ROM is used anywhere.
 */

const MEM_SIZE = 0x1000000; // 16 MiB
const FB_ADDR = 0xF00000, FB_W = 160, FB_H = 160, FB_ROW = 20, FB_SIZE = 3200;
// ToDo 516: color hardware (Palm IIIc class) maps its
// framebuffer at 0x1F000000, and some apps (KMoveColor)
// read/write that address directly. The 24-bit mask used
// to fold it onto low RAM (0x2040 etc.), overwriting the
// OS sentinels with bitmap data until the CPU executed
// the data. Alias the hardware window onto Parm's
// framebuffer instead, in every guest memory accessor
// (HLE MemMove/MemSet go through r8/w8 too).
const HW_FB_ADDR = 0x1F000000, HW_FB_SIZE = 0x10000;
const PEN_ADDR = 0xFF0000;

const SR_C = 0x0001, SR_V = 0x0002, SR_Z = 0x0004, SR_N = 0x0008, SR_X = 0x0010;

// ---- CPU fault kinds, one table (ToDo 606) ----
// Every CPU fault carries a kind from this table; the OS layer
// decides callback-entry quarantine from the kind, never from
// the error-message text (internal 384 matched cpu.error with a
// regex, so a wording change would silently move the boundary
// that internal 380/382 showed matters: a legitimate handler
// faulting on bad data must stay re-enterable for its recovery
// path, J-DOC Reader's Delete Document).
//   quarantine: the entry executed corrupted code (or an
//     instruction this core does not implement); re-entering it
//     would fault again and keep writing through corrupted
//     state, so the entry is reported once and never re-entered
//     (ToDo 598).
//   coreGap: the fault is this core's missing instruction, not
//     corrupted code. Quarantined like corrupted code (the
//     entry cannot make progress), but logged distinctly so a
//     core gap is never hidden as app corruption.
//   re-enterable (quarantine false): the handler itself is
//     legitimate and faulted on its data or stack; the same
//     entry must run again (menu recovery, a later event with
//     sane data). Divide by zero is the J-DOC case. Stack
//     overflow is the runaway-recursion guard (ToDo 315): the
//     entry is a real handler whose stack ran away (Progect's
//     duplicate-uniqueID recursion); quarantining it would kill
//     the app's handler for the session, and the guard already
//     stops the damage before sentinel overwrite, so it stays
//     re-enterable and each recurrence is logged. CHK is a real
//     68000 instruction this core does not implement, so it is
//     a coreGap, not corrupted code.
const CPU_FAULT_KIND = Object.freeze({
  ILLEGAL_OPCODE: 'illegal-opcode',
  BAD_EA: 'bad-ea',
  UNSUPPORTED_OP: 'unsupported-op',
  IMMEDIATE_OP_TO_AN: 'immediate-op-to-an',
  CHK_NOT_SUPPORTED: 'chk-not-supported',
  DIVIDE_BY_ZERO: 'divide-by-zero',
  STACK_OVERFLOW: 'stack-overflow',
});
const CPU_FAULT_POLICY = Object.freeze({
  [CPU_FAULT_KIND.ILLEGAL_OPCODE]: Object.freeze({ quarantine: true, coreGap: false }),
  [CPU_FAULT_KIND.BAD_EA]: Object.freeze({ quarantine: true, coreGap: false }),
  [CPU_FAULT_KIND.UNSUPPORTED_OP]: Object.freeze({ quarantine: true, coreGap: true }),
  [CPU_FAULT_KIND.IMMEDIATE_OP_TO_AN]: Object.freeze({ quarantine: true, coreGap: false }),
  [CPU_FAULT_KIND.CHK_NOT_SUPPORTED]: Object.freeze({ quarantine: true, coreGap: true }),
  [CPU_FAULT_KIND.DIVIDE_BY_ZERO]: Object.freeze({ quarantine: false, coreGap: false }),
  [CPU_FAULT_KIND.STACK_OVERFLOW]: Object.freeze({ quarantine: false, coreGap: false }),
});

class CPU68K {
  constructor() {
    this.mem = new Uint8Array(MEM_SIZE);
    this.d = new Int32Array(8);
    this.a = new Int32Array(8); // a[7] = SP (single stack, supervisor)
    this.pc = 0;
    this.sr = 0x2700;
    this.halted = false;
    this.error = null;
    this.errorKind = null; // CPU_FAULT_KIND of this.error (ToDo 606)
    this.ioRead = null;  // optional Map: addr -> () => byte (memory-mapped I/O)
    this.syscall = null; // function(id, cpu)
    this.pcHook = null;  // optional function(cpu) -> bool, consulted only
                         // when PC leaves the 16 MiB map (§4-201: the OS
                         // layer intercepts its synthetic trap addresses
                         // there; returning true consumes the step)
    this.stackFloor = 0; // optional stack-overflow guard (ToDo 315):
                         // when nonzero, a step starting with SP below
                         // this floor (or outside the 24-bit map) faults
                         // cleanly before executing, so runaway recursion
                         // cannot march SP through low RAM overwriting
                         // the OS layer's sentinels. Set by PalmOS.
    this.cycles = 0;
    // ToDo 630: chunked-run stop conditions, shared with the wasm
    // core so callers (call68k's _cbRun, the monkey harness) can
    // run in blocks instead of stepping from JS -- with the wasm
    // core a per-step JS loop would eat the whole speed gain.
    // stopRequested is set from inside a trap handler (callback
    // sentinel, heap exhaustion) and breaks run() after the
    // current step; the caller clears it before each block.
    // stopOnSuspended breaks run() as soon as a modal wait
    // suspends the CPU, instead of polling it step by step.
    this.stopRequested = false;
    this.stopOnSuspended = false;
  }

  // ---- memory (big-endian) ----
  // Map a guest address into the 16 MiB array, aliasing the
  // hardware framebuffer window (ToDo 516) onto FB_ADDR.
  mapAddr(addr) {
    const a = addr >>> 0;
    if (a >= HW_FB_ADDR && a < HW_FB_ADDR + HW_FB_SIZE)
      return FB_ADDR + (a - HW_FB_ADDR);
    return a & 0xFFFFFF;
  }
  r8(addr) {
    const m = this.mapAddr(addr);
    if (this.ioRead) { const f = this.ioRead.get(m); if (f) return f() & 0xFF; }
    return this.mem[m];
  }
  r16(addr) {
    if (this.ioRead || (addr >>> 0) >= HW_FB_ADDR)
      return (this.r8(addr) << 8) | this.r8(addr + 1);
    addr &= 0xFFFFFF;
    return (this.mem[addr] << 8) | this.mem[addr + 1];
  }
  r32(addr) {
    if (this.ioRead || (addr >>> 0) >= HW_FB_ADDR)
      return (this.r8(addr) << 24) | (this.r8(addr + 1) << 16) | (this.r8(addr + 2) << 8) | this.r8(addr + 3);
    addr &= 0xFFFFFF;
    return (this.mem[addr] << 24) | (this.mem[addr + 1] << 16) | (this.mem[addr + 2] << 8) | this.mem[addr + 3];
  }
  w8(addr, v) { this.mem[this.mapAddr(addr)] = v & 0xFF; }
  w16(addr, v) {
    if ((addr >>> 0) >= HW_FB_ADDR) { this.w8(addr, v >> 8); this.w8(addr + 1, v); return; }
    addr &= 0xFFFFFF; this.mem[addr] = (v >> 8) & 0xFF; this.mem[addr + 1] = v & 0xFF;
  }
  w32(addr, v) {
    if ((addr >>> 0) >= HW_FB_ADDR) {
      this.w8(addr, v >>> 24); this.w8(addr + 1, v >> 16);
      this.w8(addr + 2, v >> 8); this.w8(addr + 3, v); return;
    }
    addr &= 0xFFFFFF; this.mem[addr] = (v >>> 24) & 0xFF; this.mem[addr + 1] = (v >> 16) & 0xFF; this.mem[addr + 2] = (v >> 8) & 0xFF; this.mem[addr + 3] = v & 0xFF;
  }

  loadRom(bytes, at = 0) { this.mem.set(bytes, at); }
  reset() {
    this.a[7] = this.r32(0);
    this.pc = this.r32(4);
    this.sr = 0x2700;
    this.halted = false;
    this.error = null;
    this.errorKind = null;
    this.cycles = 0;
    for (let i = 0; i < 8; i++) { this.d[i] = 0; if (i < 7) this.a[i] = 0; }
  }

  // ---- fetch ----
  fetch16() { const v = this.r16(this.pc); this.pc += 2; return v; }
  fetch32() { const v = this.r32(this.pc); this.pc += 4; return v; }

  // ---- CCR helpers ----
  setFlag(f, on) { if (on) this.sr |= f; else this.sr &= ~f; }
  // set N,Z from result, V,C from args (pass null to leave)
  flagsNZ(result, size) {
    const mask = size === 1 ? 0xFF : size === 2 ? 0xFFFF : 0xFFFFFFFF;
    const r = result & mask;
    this.setFlag(SR_Z, r === 0);
    this.setFlag(SR_N, (r & (size === 1 ? 0x80 : size === 2 ? 0x8000 : 0x80000000)) !== 0);
  }
  flagsAdd(a, b, result, size) {
    const sign = size === 1 ? 0x80 : size === 2 ? 0x8000 : 0x80000000;
    const mask = size === 1 ? 0xFF : size === 2 ? 0xFFFF : 0xFFFFFFFF;
    a &= mask; b &= mask; const r = result & mask;
    this.flagsNZ(result, size);
    this.setFlag(SR_V, ((a ^ r) & (b ^ r) & sign) !== 0);
    // Carry must come from the SIZE-MASKED operands (a, b above):
    // callers pass full-width register values, so the raw `result`
    // can carry garbage above the operand size (e.g. CMP.W with a
    // pointer residue in Dn's high word made (result & ~mask) != 0
    // and set C spuriously -- that broke unsigned branches after
    // word compares, e.g. Memo Pad's BLS in its scroll-bar update).
    this.setFlag(SR_C, size === 4 ? carry32Add(a, b) : (a + b) > mask);
    this.setFlag(SR_X, (this.sr & SR_C) !== 0);
  }
  flagsSub(a, b, result, size) { // result = a - b
    const sign = size === 1 ? 0x80 : size === 2 ? 0x8000 : 0x80000000;
    const mask = size === 1 ? 0xFF : size === 2 ? 0xFFFF : 0xFFFFFFFF;
    a &= mask; b &= mask; const r = result & mask;
    this.flagsNZ(result, size);
    this.setFlag(SR_V, ((a ^ b) & (a ^ r) & sign) !== 0);
    // Borrow from the SIZE-MASKED operands only (see flagsAdd):
    // a < b on the masked values is exactly the unsigned borrow.
    this.setFlag(SR_C, size === 4 ? (a >>> 0) < (b >>> 0) : a < b);
    this.setFlag(SR_X, (this.sr & SR_C) !== 0);
  }
  flagsLogic(result, size) {
    this.flagsNZ(result, size);
    this.setFlag(SR_V, false);
    this.setFlag(SR_C, false);
  }
  condition(cc) {
    const n = (this.sr & SR_N) !== 0, z = (this.sr & SR_Z) !== 0,
          v = (this.sr & SR_V) !== 0, c = (this.sr & SR_C) !== 0;
    switch (cc & 0xF) {
      case 0x0: return true;            // T
      case 0x1: return false;           // F
      case 0x2: return !c && !z;        // HI
      case 0x3: return c || z;          // LS
      case 0x4: return !c;              // CC
      case 0x5: return c;               // CS
      case 0x6: return !z;              // NE
      case 0x7: return z;               // EQ
      case 0x8: return !v;              // VC
      case 0x9: return v;               // VS
      case 0xA: return !n;              // PL
      case 0xB: return n;               // MI
      case 0xC: return n === v;         // GE
      case 0xD: return n !== v;         // LT
      case 0xE: return !z && (n === v); // GT
      case 0xF: return z || (n !== v);  // LE
    }
    return false;
  }

  // ---- effective addresses ----
  // Returns {addr} for memory operands or {reg:'d'|'a', n} for register direct.
  ea(mode, reg, size) {
    switch (mode) {
      case 0: return { reg: 'd', n: reg };
      case 1: return { reg: 'a', n: reg };
      case 2: return { addr: this.a[reg] };
      case 3: { const addr = this.a[reg]; this.a[reg] += (reg === 7 && size === 1) ? 2 : size; return { addr }; }
      case 4: { this.a[reg] -= (reg === 7 && size === 1) ? 2 : size; return { addr: this.a[reg] }; }
      case 5: { const disp = sx16(this.fetch16()); return { addr: this.a[reg] + disp }; }
      case 6: { const ext = this.fetch16(); const disp = sx8(ext & 0xFF);
                const idxReg = (ext >> 12) & 7; const idxIsA = (ext >> 15) & 1;
                let idx = idxIsA ? this.a[idxReg] : this.d[idxReg];
                if (!((ext >> 11) & 1)) idx = sx16(idx & 0xFFFF);
                return { addr: this.a[reg] + disp + idx }; }
      case 7:
        switch (reg) {
          case 0: return { addr: sx16(this.fetch16()) };            // abs.W
          case 1: return { addr: this.fetch32() };                  // abs.L
          case 2: { const base = this.pc; const disp = sx16(this.fetch16()); return { addr: base + disp }; } // d(PC)
          case 3: { const base = this.pc; const ext = this.fetch16(); const disp = sx8(ext & 0xFF);
                    const idxReg = (ext >> 12) & 7; const idxIsA = (ext >> 15) & 1;
                    let idx = idxIsA ? this.a[idxReg] : this.d[idxReg];
                    if (!((ext >> 11) & 1)) idx = sx16(idx & 0xFFFF);
                    return { addr: base + disp + idx }; }           // d(PC,Xn)
          case 4: return { imm: true };                             // #imm (value via readEA)
        }
    }
    throw this.fault(CPU_FAULT_KIND.BAD_EA, 'bad EA mode ' + mode);
  }
  readEA(e, size) {
    if (e.reg === 'd') return size === 1 ? (this.d[e.n] & 0xFF) : size === 2 ? (this.d[e.n] & 0xFFFF) : this.d[e.n];
    if (e.reg === 'a') return size === 2 ? (this.a[e.n] & 0xFFFF) : this.a[e.n];
    if (e.imm) return size === 1 ? (this.fetch16() & 0xFF) : size === 2 ? this.fetch16() : this.fetch32();
    return size === 1 ? this.r8(e.addr) : size === 2 ? this.r16(e.addr) : this.r32(e.addr);
  }
  writeEA(e, size, v) {
    if (e.reg === 'd') {
      if (size === 1) this.d[e.n] = (this.d[e.n] & 0xFFFFFF00) | (v & 0xFF);
      else if (size === 2) this.d[e.n] = (this.d[e.n] & 0xFFFF0000) | (v & 0xFFFF);
      else this.d[e.n] = v | 0;
      return;
    }
    if (e.reg === 'a') { this.a[e.n] = size === 2 ? sx16(v & 0xFFFF) : v | 0; return; }
    if (size === 1) this.w8(e.addr, v); else if (size === 2) this.w16(e.addr, v); else this.w32(e.addr, v);
  }
  // control EA (for LEA/JSR/JMP/PEA): address only
  eaAddr(mode, reg) {
    const e = this.ea(mode, reg, 4);
    if (e.addr === undefined) throw this.fault(CPU_FAULT_KIND.BAD_EA, 'bad control EA');
    return e.addr;
  }

  push32(v) { this.a[7] -= 4; this.w32(this.a[7], v); }
  pop32() { const v = this.r32(this.a[7]); this.a[7] += 4; return v; }
  push16(v) { this.a[7] -= 2; this.w16(this.a[7], v); }

  fault(kind, msg) {
    const e = new Error(msg + ' @PC=0x' + (this.pc >>> 0).toString(16));
    e.isCpuFault = true; e.faultKind = kind; return e;
  }

  // ---- main step ----
  step() {
    // Modal-wait suspension (PalmOS FrmAlert): while suspended the machine
    // is frozen; the poll callback (installed by PalmOS) watches the input
    // registers for the tap that ends the wait and clears the flag.
    if (this.suspended) { if (this.suspendPoll) this.suspendPoll(); return; }
    // Halted (STOP, CPU fault, app exit, fatal stop): the machine
    // stays stopped until the host clears the flag (reset / app
    // switch / callback resume). step() used to execute anyway,
    // so a driver that kept stepping (the monkey harness) ran
    // straight through a fatal stop -- ABPa's uncaught ErrThrow
    // fatal alert (ToDo 560) still re-threw 9,897 times.
    if (this.halted) return;
    // Stack-overflow guard (ToDo 315): checked before the fetch so
    // the fault lands before any write at the runaway SP. One
    // instruction can only overshoot the floor by its own pushes
    // (MOVEM is the widest, 60 bytes), and the floor sits far
    // above the low sentinels, so they are never reached. SP
    // outside the 24-bit map (a huge frame allocation wrapping
    // past zero) is the same overflow. The fault is an ordinary
    // cpu.error/halted, so callback isolation (call68k) and the
    // top-level error log treat it like any other CPU fault.
    if (this.stackFloor) {
      const sp = this.a[7] >>> 0;
      if (sp < this.stackFloor || sp >= MEM_SIZE) {
        this.halted = true;
        this.errorKind = CPU_FAULT_KIND.STACK_OVERFLOW;
        this.error = 'stack overflow (SP=0x' + sp.toString(16) +
          ' below floor 0x' + this.stackFloor.toString(16) +
          ') @PC=0x' + (this.pc >>> 0).toString(16);
        if (this.onFault) this.onFault(this.error);
        return;
      }
    }
    // PC outside the RAM map: give the OS layer a chance to claim it
    // before the fetch masks it onto the 24-bit bus (§4-201 synthetic
    // trap addresses live at 0x10000000+, the hardware ROM base).
    if ((this.pc >>> 0) >= MEM_SIZE && this.pcHook && this.pcHook(this)) { this.cycles += 4; return; }
    const opAddr = this.pc;
    const op = this.fetch16();
    this.cycles += 4;
    if ((this.cycles & 0xFFF) === 0) this.w32(0xFF0010, this.cycles); // memory-mapped cycle counter
    try {
      this.exec(op, opAddr);
    } catch (e) {
      if (e && e.isCpuFault) { this.halted = true; this.error = e.message; this.errorKind = e.faultKind || null; if (this.onFault) this.onFault(this.error); return; }
      throw e;
    }
  }

  run(maxSteps, budgetMs) {
    // Optional wall-clock budget (the page frame loop passes one,
    // §4-35): a fixed step count per frame made one frame's JS time
    // unbounded -- on a phone, a heavy app's 400,000-step frame took
    // seconds, and pen input (sampled only between frames) could not
    // register until it ended, so taps felt dead for seconds. With a
    // budget, the run stops at a block boundary once the budget is
    // spent; at least one block always executes, so progress is
    // guaranteed, and maxSteps still caps the frame (the speed
    // setting keeps its meaning: it is the per-frame step ceiling,
    // the budget is a per-frame time ceiling, both apply). The
    // budget needs a performance clock; where none exists (the
    // page-test sandbox, plain headless runs) the call is exactly
    // the historical fixed-step run, so tests stay deterministic.
    const nowFn = (budgetMs && typeof performance !== 'undefined' && performance &&
      typeof performance.now === 'function') ? () => performance.now() : null;
    let n = 0;
    if (!nowFn) {
      while (!this.halted && !this.stopRequested && n < maxSteps) {
        this.step(); n++;
        if (this.stopOnSuspended && this.suspended) break;
      }
      this.stopRequested = false; // consumed (see cpu68k.c)
      return n;
    }
    const t0 = nowFn();
    while (!this.halted && n < maxSteps) {
      // 512-step blocks: at the slowest observed app rate (~200
      // steps/ms) one block is ~2.5 ms, so the budget overshoot
      // stays small; the clock call per block is negligible.
      const block = Math.min(512, maxSteps - n);
      let i = 0;
      while (i < block && !this.halted && !this.stopRequested) {
        this.step(); i++;
        if (this.stopOnSuspended && this.suspended) break;
      }
      n += i;
      if (this.stopRequested) break;
      if (nowFn() - t0 >= budgetMs) break;
    }
    this.stopRequested = false; // consumed (see cpu68k.c)
    return n;
  }

  exec(op, opAddr) {
    const hi = (op >> 12) & 0xF;
    switch (hi) {
      case 0x0: return this.exec0(op);
      case 0x1: case 0x2: case 0x3: return this.execMove(op);
      case 0x4: return this.exec4(op);
      case 0x5: return this.exec5(op);
      case 0x6: return this.exec6(op);
      case 0x7: { // MOVEQ
        const v = sx8(op & 0xFF);
        this.d[(op >> 9) & 7] = v;
        this.flagsLogic(v, 4);
        return;
      }
      case 0x8: return this.execLogicMulDiv(op, 'or');
      case 0x9: return this.execArith(op, 'sub');
      case 0xB: return this.execCmpEor(op);
      case 0xC: return this.execLogicMulDiv(op, 'and');
      case 0xD: return this.execArith(op, 'add');
      case 0xE: return this.execShift(op);
      case 0xA: { // A-line trap: the installed handler decides semantics.
        // (Firmware tests install no handler -> halt. PalmOS mode installs
        // a dispatcher where 0xA000 is MemInit, 0xAFFF is the app-exit sentinel.)
        const id = op & 0x0FFF;
        if (this.syscall) this.syscall(id, this);
        else this.halted = true;
        return;
      }
      default: throw this.fault(CPU_FAULT_KIND.ILLEGAL_OPCODE, 'illegal opcode 0x' + op.toString(16));
    }
  }

  // group 0: immediate ops, bit ops
  exec0(op) {
    const mode = (op >> 3) & 7, reg = op & 7;
    // bit ops with immediate bit number: 0000 1000 00 mmmrrr
    if ((op & 0xFF00) === 0x0800) {
      const bit = this.fetch16() & 31;
      const kind = (op >> 6) & 3;
      return this.bitOp(kind, bit, mode, reg);
    }
    const kind0 = (op >> 8) & 0xF;
    // dynamic bit ops: 0000 DDD 1 tt mmmrrr (kind nibble is odd)
    if (kind0 & 1) {
      const dn = (op >> 9) & 7;
      return this.bitOp((op >> 6) & 3, this.d[dn], mode, reg);
    }
    const sizeCode = (op >> 6) & 3;
    if (sizeCode === 3) throw this.fault(CPU_FAULT_KIND.UNSUPPORTED_OP, 'unsupported group0 op 0x' + op.toString(16));
    const size = [1, 2, 4][sizeCode];
    const kind = kind0;
    if (mode === 1 && kind !== 0xC) throw this.fault(CPU_FAULT_KIND.IMMEDIATE_OP_TO_AN, 'immediate op to An');
    const imm = this.readEA({ imm: true }, size); // immediate word(s) come before EA extensions
    const e = this.ea(mode, reg, size);
    let val = (mode === 1) ? 0 : this.readEA(e, size);
    switch (kind) {
      case 0x0: { const r = val | imm; this.writeEA(e, size, r); this.flagsLogic(r, size); return; } // ORI
      case 0x2: { const r = val & imm; this.writeEA(e, size, r); this.flagsLogic(r, size); return; } // ANDI
      case 0x4: { const r = val - imm; this.writeEA(e, size, r); this.flagsSub(val, imm, r, size); return; } // SUBI
      case 0x6: { const r = val + imm; this.writeEA(e, size, r); this.flagsAdd(val, imm, r, size); return; } // ADDI
      case 0xA: { const r = val ^ imm; this.writeEA(e, size, r); this.flagsLogic(r, size); return; } // EORI
      case 0xC: { const r = val - imm; this.flagsSub(val, imm, r, size); return; } // CMPI
      default: throw this.fault(CPU_FAULT_KIND.UNSUPPORTED_OP, 'unsupported group0 kind ' + kind);
    }
  }
  bitOp(kind, bit, mode, reg) {
    const isReg = mode === 0;
    const size = isReg ? 4 : 1;
    const b = isReg ? (bit & 31) : (bit & 7);
    const e = this.ea(mode, reg, size);
    let v = this.readEA(e, size);
    const mask = 1 << b;
    this.setFlag(SR_Z, (v & mask) === 0);
    if (kind === 1) v ^= mask;        // BCHG
    else if (kind === 2) v &= ~mask;  // BCLR
    else if (kind === 3) v |= mask;   // BSET
    if (kind !== 0) this.writeEA(e, size, v); // BTST: no write
  }

  // MOVE / MOVEA
  execMove(op) {
    const size = ((op >> 12) & 3) === 1 ? 1 : ((op >> 12) & 3) === 3 ? 2 : 4;
    const dMode = (op >> 6) & 7, dReg = (op >> 9) & 7;
    const sMode = (op >> 3) & 7, sReg = op & 7;
    const se = this.ea(sMode, sReg, size);
    const val = this.readEA(se, size);
    if (dMode === 1) { // MOVEA
      this.a[dReg] = size === 2 ? sx16(val & 0xFFFF) : val | 0;
      return;
    }
    const de = this.ea(dMode, dReg, size);
    this.writeEA(de, size, val);
    this.flagsLogic(size === 1 ? sx8(val & 0xFF) : size === 2 ? sx16(val & 0xFFFF) : val, size);
    // flagsLogic uses masked value internally; pass raw val
    this.flagsNZ(val, size); this.setFlag(SR_V, false); this.setFlag(SR_C, false);
  }

  // group 4: misc
  exec4(op) {
    const mode = (op >> 3) & 7, reg = op & 7;
    if (op === 0x4E71) return;                    // NOP
    if (op === 0x4E70) return;                    // RESET -> nop
    if (op === 0x4E72) { this.halted = true; return; } // STOP
    if (op === 0x4E75) { this.pc = this.pop32(); return; } // RTS
    if (op === 0x4E73) { this.pc = this.pop32(); return; } // RTE (approx)
    if ((op & 0xFFC0) === 0x4E80) { const addr = this.eaAddr(mode, reg); const ret = this.pc; this.push32(ret); this.pc = addr; return; } // JSR
    if ((op & 0xFFC0) === 0x4EC0) { this.pc = this.eaAddr(mode, reg); return; } // JMP
    if ((op & 0xFFF0) === 0x4E40) { // TRAP #n (opcodes 0x4E40-0x4E4F)
      const n = op & 0xF;
      if (n === 15) { // CodeWarrior runtime convention: TRAP #15 followed by DC.W $Axxx
        const w = this.r16(this.pc);
        if ((w & 0xF000) === 0xA000) { this.pc = (this.pc + 2) & 0xFFFFFF; if (this.syscall) this.syscall(w & 0xFFF, this); return; }
      }
      if (this.syscall) this.syscall(0x100 + n, this);
      return;
    }
    if ((op & 0xFFF8) === 0x4E50) { // LINK An,#d
      const an = op & 7; const disp = sx16(this.fetch16());
      this.push32(this.a[an]); this.a[an] = this.a[7]; this.a[7] += disp;
      return;
    }
    if ((op & 0xFFF8) === 0x4E58) { // UNLK An
      const an = op & 7; this.a[7] = this.a[an]; this.a[an] = this.pop32();
      return;
    }
    if ((op & 0xF1C0) === 0x41C0) { // LEA
      const addr = this.eaAddr(mode, reg);
      this.a[(op >> 9) & 7] = addr | 0;
      return;
    }
    if ((op & 0xF1C0) === 0x4180) throw this.fault(CPU_FAULT_KIND.CHK_NOT_SUPPORTED, 'CHK not supported');
    if (((op & 0xFFC0) === 0x4880 || (op & 0xFFC0) === 0x48C0) && ((op >> 3) & 7) === 0) { // EXT.W / EXT.L (Dn only)
      const n = op & 7;
      if (((op >> 6) & 7) === 2) { this.d[n] = (this.d[n] & 0xFFFF0000) | (sx8(this.d[n] & 0xFF) & 0xFFFF); this.flagsLogic(sx16(this.d[n] & 0xFFFF), 2); }
      else { this.d[n] = sx16(this.d[n] & 0xFFFF); this.flagsLogic(this.d[n], 4); }
      return;
    }
    if ((op & 0xFFC0) === 0x4840) { // SWAP / PEA area
      if ((op & 0xFFF8) === 0x4840) { const n = op & 7; const v = this.d[n]; this.d[n] = ((v & 0xFFFF) << 16) | ((v >>> 16) & 0xFFFF); this.flagsLogic(this.d[n], 4); return; } // SWAP
      // PEA
      const addr = this.eaAddr(mode, reg); this.push32(addr); return;
    }
    if ((op & 0xFF00) === 0x4A00) { // TST
      const size = [1, 2, 4][(op >> 6) & 3];
      const e = this.ea(mode, reg, size);
      const v = this.readEA(e, size);
      this.flagsLogic(v, size);
      return;
    }
    if ((op & 0xFF00) === 0x4200) { // CLR
      const size = [1, 2, 4][(op >> 6) & 3];
      const e = this.ea(mode, reg, size);
      this.writeEA(e, size, 0);
      this.setFlag(SR_Z, true); this.setFlag(SR_N, false); this.setFlag(SR_V, false); this.setFlag(SR_C, false);
      return;
    }
    if ((op & 0xFF00) === 0x4400) { // NEG
      const size = [1, 2, 4][(op >> 6) & 3];
      const e = this.ea(mode, reg, size);
      const v = this.readEA(e, size); const r = -v;
      this.writeEA(e, size, r); this.flagsSub(0, v, r, size);
      return;
    }
    if ((op & 0xFF00) === 0x4600) { // NOT
      const size = [1, 2, 4][(op >> 6) & 3];
      const e = this.ea(mode, reg, size);
      const v = this.readEA(e, size); const r = ~v;
      this.writeEA(e, size, r); this.flagsLogic(r, size);
      return;
    }
    if ((op & 0xFF00) === 0x4000) { // NEGX (approx: no X input beyond flag)
      const size = [1, 2, 4][(op >> 6) & 3];
      const e = this.ea(mode, reg, size);
      const v = this.readEA(e, size); const x = (this.sr & SR_X) ? 1 : 0; const r = -v - x;
      this.writeEA(e, size, r);
      const zWas = (this.sr & SR_Z) !== 0;
      this.flagsSub(0, v + x, r, size);
      if (r !== 0) this.setFlag(SR_Z, false); else if (zWas) this.setFlag(SR_Z, true);
      return;
    }
    if ((op & 0xFB80) === 0x4880) { // MOVEM
      return this.execMovem(op);
    }
    throw this.fault(CPU_FAULT_KIND.UNSUPPORTED_OP, 'unsupported group4 op 0x' + op.toString(16));
  }
  execMovem(op) {
    const memToReg = ((op >> 10) & 1) === 1;
    const size = ((op >> 6) & 1) === 1 ? 4 : 2;
    const mask = this.fetch16();
    const mode = (op >> 3) & 7, reg = op & 7;
    if (memToReg) {
      const base = (mode === 3) ? this.a[reg] : this.eaAddr(mode, reg);
      let p = base;
      for (let i = 0; i < 16; i++) if (mask & (1 << i)) {
        const v = size === 4 ? this.r32(p) : sx16(this.r16(p));
        if (i < 8) this.d[i] = v; else this.a[i - 8] = v;
        p += size;
      }
      if (mode === 3) this.a[reg] = p;
      return;
    }
    // registers -> memory
    if (mode === 4) { // predecrement: mask bits are mirrored (bit 15-i = register i)
      let p = this.a[reg];
      for (let i = 15; i >= 0; i--) {
        if (mask & (1 << (15 - i))) {
          p -= size;
          const v = i < 8 ? this.d[i] : this.a[i - 8];
          if (size === 4) this.w32(p, v); else this.w16(p, v & 0xFFFF);
        }
      }
      this.a[reg] = p;
      return;
    }
    let p = this.eaAddr(mode, reg);
    for (let i = 0; i < 16; i++) if (mask & (1 << i)) {
      const v = i < 8 ? this.d[i] : this.a[i - 8];
      if (size === 4) this.w32(p, v); else this.w16(p, v & 0xFFFF);
      p += size;
    }
    return;
  }

  // group 5: ADDQ/SUBQ, Scc, DBcc
  exec5(op) {
    const sizeCode = (op >> 6) & 3;
    const mode = (op >> 3) & 7, reg = op & 7;
    if (sizeCode === 3) {
      if (mode === 1) { // DBcc Dn, disp16 (target = addr of disp word + disp)
        const cc = (op >> 8) & 0xF;
        const dispAddr = this.pc;
        const disp = sx16(this.fetch16());
        if (!this.condition(cc)) {
          const dn = op & 7;
          const cnt = ((this.d[dn] & 0xFFFF) - 1) & 0xFFFF;
          this.d[dn] = (this.d[dn] & 0xFFFF0000) | cnt;
          if (cnt !== 0xFFFF) this.pc = dispAddr + disp;
        }
        return;
      }
      // Scc
      const cc = (op >> 8) & 0xF;
      const e = this.ea(mode, reg, 1);
      this.writeEA(e, 1, this.condition(cc) ? 0xFF : 0x00);
      return;
    }
    const size = [1, 2, 4][sizeCode];
    let data = (op >> 9) & 7; if (data === 0) data = 8;
    const isSub = ((op >> 8) & 1) === 1;
    const e = this.ea(mode, reg, size);
    if (mode === 1) { // ADDQ/SUBQ to An: no flags, full 32-bit
      const v = isSub ? this.a[reg] - data : this.a[reg] + data;
      this.a[reg] = v | 0;
      return;
    }
    const v = this.readEA(e, size);
    const r = isSub ? v - data : v + data;
    this.writeEA(e, size, r);
    if (isSub) this.flagsSub(v, data, r, size); else this.flagsAdd(v, data, r, size);
    return;
  }

  // group 6: BRA/BSR/Bcc
  exec6(op) {
    const cc = (op >> 8) & 0xF;
    let disp = sx8(op & 0xFF);
    const opAddr = this.pc - 2;
    if ((op & 0xFF) === 0) disp = sx16(this.fetch16());
    else if ((op & 0xFF) === 0xFF) disp = this.fetch32();
    if (cc === 1) { // BSR
      this.push32(this.pc);
      this.pc = opAddr + 2 + disp;
      return;
    }
    if (cc === 0 || this.condition(cc)) this.pc = opAddr + 2 + disp;
    return;
  }

  // ADD/SUB (group D/9)
  execArith(op, kind) {
    const dn = (op >> 9) & 7;
    const dir = (op >> 8) & 1;
    const sizeCode = (op >> 6) & 3;
    const mode = (op >> 3) & 7, reg = op & 7;
    if (sizeCode === 3) { // ADDA/SUBA
      const size = ((op >> 8) & 1) === 1 ? 4 : 2;
      const e = this.ea(mode, reg, size);
      let v = this.readEA(e, size);
      if (size === 2) v = sx16(v & 0xFFFF);
      this.a[dn] = (kind === 'add' ? this.a[dn] + v : this.a[dn] - v) | 0;
      return;
    }
    const size = [1, 2, 4][sizeCode];
    // ADDX/SUBX: dir=1 with bits 5-3 == 000 (Dx,Dy) or 001 (-(Ax),-(Ay)).
    // The plain ADD/SUB dir=1 form requires a memory-alterable EA, so
    // modes 0/1 in this slot can only be the X forms. (This was missing:
    // ADDX executed as a plain reverse ADD, silently dropping the X
    // bit -- it broke 64-bit add/shift chains in library-style code,
    // e.g. FloatTone's software multiply/divide.)
    if (dir === 1 && (mode === 0 || mode === 1)) {
      const x = (this.sr & SR_X) ? 1 : 0;
      // All operand arithmetic is UNSIGNED (ToDo 211): at size 4
      // the mask 0xFFFFFFFF is the signed value -1 in JS, so
      // (bv & mask) sign-extended any operand with the top bit
      // set and `r > mask` could never hold -- ADDX.L never set
      // C/X and SUBX.L set them spuriously, breaking multi-word
      // chains (AcidFreeCell's fault). Mask with >>> 0 instead.
      const mask = size === 4 ? 0xFFFFFFFF : size === 2 ? 0xFFFF : 0xFF;
      const sign = size === 4 ? 0x80000000 : size === 2 ? 0x8000 : 0x80;
      let av, bv;
      if (mode === 0) { av = this.d[reg] & mask; bv = this.d[dn] & mask; }
      else {
        // -(Ax),-(Ay): predecrement by the operand size, except
        // byte operands through A7 step by 2 to keep SP even
        // (the same rule ea() applies to -(An) generally).
        this.a[reg] = (this.a[reg] - (reg === 7 && size === 1 ? 2 : size)) | 0;
        this.a[dn] = (this.a[dn] - (dn === 7 && size === 1 ? 2 : size)) | 0;
        av = this.readEA({ addr: this.a[reg] }, size) & mask;
        bv = this.readEA({ addr: this.a[dn] }, size) & mask;
      }
      av = av >>> 0; bv = bv >>> 0;
      let r;
      if (kind === 'add') {
        r = bv + av + x;
        const carry = r > (mask >>> 0);
        this.setFlag(SR_C, carry); this.setFlag(SR_X, carry);
        this.setFlag(SR_V, ((~(bv ^ av) & (bv ^ r)) & sign) !== 0);
      } else {
        r = bv - av - x;
        const borrow = r < 0;
        this.setFlag(SR_C, borrow); this.setFlag(SR_X, borrow);
        this.setFlag(SR_V, (((bv ^ av) & (bv ^ r)) & sign) !== 0);
      }
      r = (r & mask) >>> 0;
      // Z is sticky for X-forms: cleared by a nonzero result, never set.
      if (r !== 0) this.setFlag(SR_Z, false);
      this.setFlag(SR_N, (r & sign) !== 0);
      if (mode === 0) {
        if (size === 4) this.d[dn] = r | 0;
        else this.d[dn] = (this.d[dn] & ~mask) | r;
      } else this.writeEA({ addr: this.a[dn] }, size, r);
      return;
    }
    if (dir === 0) { // op: Dn = Dn +/- <ea>
      const e = this.ea(mode, reg, size);
      const v = this.readEA(e, size);
      const a = this.d[dn];
      const r = kind === 'add' ? a + v : a - v;
      this.writeEA({ reg: 'd', n: dn }, size, r);
      if (kind === 'add') this.flagsAdd(a, v, r, size); else this.flagsSub(a, v, r, size);
    } else { // <ea> = <ea> +/- Dn
      const e = this.ea(mode, reg, size);
      const v = this.readEA(e, size);
      const b = this.d[dn];
      const r = kind === 'add' ? v + b : v - b;
      this.writeEA(e, size, r);
      if (kind === 'add') this.flagsAdd(v, b, r, size); else this.flagsSub(v, b, r, size);
    }
    return;
  }

  // CMP / EOR (group B)
  execCmpEor(op) {
    const dn = (op >> 9) & 7;
    const sizeCode = (op >> 6) & 3;
    const mode = (op >> 3) & 7, reg = op & 7;
    const topBits = (op >> 8) & 1;
    if (sizeCode === 3) { // CMPA
      const size = topBits === 1 ? 4 : 2;
      const e = this.ea(mode, reg, size);
      let v = this.readEA(e, size);
      if (size === 2) v = sx16(v & 0xFFFF);
      const a = this.a[dn];
      this.flagsSub(a, v, a - v, 4);
      return;
    }
    const size = [1, 2, 4][sizeCode];
    if (topBits === 1 && mode !== 1) {
      // EOR Dn -> <ea>  (CMPM has mode 1; EOR requires bit8=1 and is distinguished from CMPM by mode)
      if (mode === 1) { // CMPM (An)+,(An)+
        const srcE = this.ea(3, reg, size);
        const sv = this.readEA(srcE, size);
        const dstE = this.ea(3, dn, size);
        const dv = this.readEA(dstE, size);
        this.flagsSub(dv, sv, dv - sv, size);
        return;
      }
      const e = this.ea(mode, reg, size);
      const v = this.readEA(e, size);
      const r = v ^ this.d[dn];
      this.writeEA(e, size, r);
      this.flagsLogic(r, size);
      return;
    }
    // CMP
    const e = this.ea(mode, reg, size);
    const v = this.readEA(e, size);
    const a = this.d[dn];
    this.flagsSub(a, v, a - v, size);
    return;
  }

  // OR/AND (group 8/C) + DIV/MUL
  execLogicMulDiv(op, kind) {
    // EXG lives in the 0xC group: 1100 RRR 1 OOOOO RRR with the opmode
    // field [7:3] = 01000 (Dx,Dy), 01001 (Ax,Ay) or 10001 (Dx,Ay).
    // Those patterns are not valid AND encodings (their "destination
    // EA" would be register-direct, which AND forbids), so they are
    // unambiguous. EXG swaps the full 32-bit registers, flags intact.
    // (Benchmark's A5 trap-dispatch stub does EXG A7,A4 around every
    // TRAP #15 so the OS call runs on the app's A4 frame stack; the
    // old fall-through decoded it as AND.W D4,A7 and destroyed A7.)
    if (kind === 'and' && ((op >> 8) & 1) === 1) {
      const exgMode = (op >> 3) & 0x1F;
      if (exgMode === 0x08 || exgMode === 0x09 || exgMode === 0x11) {
        const rx = (op >> 9) & 7, ry = op & 7;
        if (exgMode === 0x08) { const t = this.d[rx]; this.d[rx] = this.d[ry]; this.d[ry] = t; }
        else if (exgMode === 0x09) { const t = this.a[rx]; this.a[rx] = this.a[ry]; this.a[ry] = t; }
        else { const t = this.d[rx]; this.d[rx] = this.a[ry]; this.a[ry] = t; }
        return;
      }
    }
    const dn = (op >> 9) & 7;
    const dir = (op >> 8) & 1;
    const sizeCode = (op >> 6) & 3;
    const mode = (op >> 3) & 7, reg = op & 7;
    if (sizeCode === 3) {
      if (kind === 'or') { // DIVU (dir0) / DIVS (dir1)
        const e = this.ea(mode, reg, 2);
        const v = this.readEA(e, 2) & 0xFFFF;
        if (v === 0) throw this.fault(CPU_FAULT_KIND.DIVIDE_BY_ZERO, 'divide by zero');
        const dividend = this.d[dn] >>> 0;
        if (dir === 0) {
          const q = Math.floor(dividend / v), r = dividend % v;
          if (q > 0xFFFF) { this.setFlag(SR_V, true); this.setFlag(SR_C, false); return; }
          this.d[dn] = ((r << 16) | q) | 0;
          this.flagsLogic(q, 2);
        } else {
          const sv = sx16(v); const sd = this.d[dn] | 0;
          const q = Math.trunc(sd / sv), r = sd % sv;
          if (q > 32767 || q < -32768) { this.setFlag(SR_V, true); this.setFlag(SR_C, false); return; }
          this.d[dn] = (((r & 0xFFFF) << 16) | (q & 0xFFFF)) | 0;
          this.flagsLogic(q & 0xFFFF, 2);
        }
        return;
      } else { // MULU (dir0) / MULS (dir1)
        const e = this.ea(mode, reg, 2);
        const v = this.readEA(e, 2) & 0xFFFF;
        let r;
        if (dir === 0) r = (this.d[dn] & 0xFFFF) * v;
        else r = sx16(this.d[dn] & 0xFFFF) * sx16(v);
        this.d[dn] = r | 0;
        this.flagsLogic(r, 4);
        return;
      }
    }
    const size = [1, 2, 4][sizeCode];
    if (dir === 0) {
      const e = this.ea(mode, reg, size);
      const v = this.readEA(e, size);
      const r = kind === 'or' ? (this.d[dn] | v) : (this.d[dn] & v);
      this.writeEA({ reg: 'd', n: dn }, size, r);
      this.flagsLogic(r, size);
    } else {
      const e = this.ea(mode, reg, size);
      const v = this.readEA(e, size);
      const r = kind === 'or' ? (v | this.d[dn]) : (v & this.d[dn]);
      this.writeEA(e, size, r);
      this.flagsLogic(r, size);
    }
    return;
  }

  // shifts/rotates (group E)
  execShift(op) {
    const sizeCode = (op >> 6) & 3;
    const dir = (op >> 8) & 1; // 0 = right, 1 = left
    const type = (op >> 3) & 3; // when sizeCode==3: memory shift type in bits 10-9
    if (sizeCode === 3) { // memory operand, 1 bit
      const kind = (op >> 9) & 3;
      const mode = (op >> 3) & 7, reg = op & 7;
      const e = this.ea(mode, reg, 2);
      const v = this.readEA(e, 2) & 0xFFFF;
      const r = this.shiftOne(kind, dir, v, 2);
      this.writeEA(e, 2, r);
      return;
    }
    const size = [1, 2, 4][sizeCode];
    const kind = (op >> 3) & 3;
    const dn = op & 7;
    let count;
    if (((op >> 5) & 1) === 1) count = this.d[(op >> 9) & 7] & 63;
    else { count = (op >> 9) & 7; if (count === 0) count = 8; }
    let v = this.readEA({ reg: 'd', n: dn }, size);
    const mask = size === 1 ? 0xFF : size === 2 ? 0xFFFF : 0xFFFFFFFF;
    v &= mask;
    let r = v, carry = false;
    for (let i = 0; i < count; i++) {
      const one = this.shiftOneRaw(kind, dir, r, size);
      r = one.v; carry = one.c;
      if (kind === 2) this.setFlag(SR_X, carry); // ROX: next step shifts in this step's carry
    }
    if (count === 0) carry = false;
    this.writeEA({ reg: 'd', n: dn }, size, r);
    this.flagsNZ(r, size);
    this.setFlag(SR_V, false);
    this.setFlag(SR_C, carry);
    if (kind !== 3) this.setFlag(SR_X, carry); // ROL/ROR leave X alone
    return;
  }
  shiftOne(kind, dir, v, size) { // memory form: sets flags, returns value
    const one = this.shiftOneRaw(kind, dir, v & 0xFFFF, 2);
    this.flagsNZ(one.v, 2);
    this.setFlag(SR_C, one.c);
    this.setFlag(SR_X, one.c);
    this.setFlag(SR_V, kind === 0 ? (one.v & 0x8000) !== (v & 0x8000) && false : false);
    if (kind === 0) { // ASL/ASR overflow: recompute simply
      this.setFlag(SR_V, false);
    }
    return one.v;
  }
  shiftOneRaw(kind, dir, v, size) {
    const bits = size * 8;
    const sign = 1 << (bits - 1);
    const mask = size === 4 ? 0xFFFFFFFF : (1 << bits) - 1;
    v &= mask;
    // kind is the Motorola type field (bits 4-3): 0=AS, 1=LS, 2=ROX, 3=RO.
    // (An earlier version had LS and ROX swapped; real apps that scale an
    // index with LSL executed ROXL instead and picked up the X flag as a
    // spurious low bit — e.g. BigClock's bitmap-table index came out as
    // i*4+3 whenever X happened to be set.)
    if (dir === 1) { // left
      const c = (v & sign) !== 0;
      if (kind === 0 || kind === 1) return { v: (v << 1) & mask, c };           // ASL / LSL
      if (kind === 2) return { v: ((v << 1) | ((this.sr & SR_X) ? 1 : 0)) & mask, c }; // ROXL
      return { v: ((v << 1) | (c ? 1 : 0)) & mask, c };                          // ROL
    } else { // right
      const c = (v & 1) !== 0;
      if (kind === 0) return { v: ((v & sign) | (v >> 1)) & mask, c };           // ASR
      if (kind === 1) return { v: (v >>> 1) & mask, c };                         // LSR
      if (kind === 2) return { v: (((this.sr & SR_X) ? sign : 0) | (v >>> 1)) & mask, c }; // ROXR
      return { v: ((c ? sign : 0) | (v >>> 1)) & mask, c };                      // ROR
    }
  }
}

function sx8(v) { return (v & 0x80) ? v - 0x100 : v; }
function sx16(v) { return (v & 0x8000) ? v - 0x10000 : v; }
function countBits(x) { let n = 0; while (x) { n += x & 1; x >>= 1; } return n; }
function carry32Add(a, b) { return ((a >>> 0) + (b >>> 0)) >= 0x100000000; }

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CPU68K, CPU68K_JS: CPU68K, CPU_FAULT_KIND, CPU_FAULT_POLICY, FB_ADDR, FB_W, FB_H, FB_SIZE, PEN_ADDR, MEM_SIZE };
  // ToDo 630: NodeテストのCPUコア切り替え入口。既定はwasm版
  // （ユーザー指示 2026-12-29）で、exports.CPU68K をwasm版に
  // 差し替える。PARM_CPU=js の明示指定でのみJS版になる。
  // JS版クラスは CPU68K_JS として残る。同等性は
  // test/todo630-wasm-cpu-test.js が突き合わせる。
  if (typeof process !== 'undefined' && process.env &&
      process.env.PARM_CPU !== 'js') {
    module.exports.CPU68K = require('./cpu68k-wasm.js').CPU68KWasm;
  }
}
