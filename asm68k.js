'use strict';
/*
 * asm68k.js — a small two-pass assembler for the 68000 subset used by this
 * project's firmware. Written from scratch. Supports:
 *   labels, .org, .equ, .dc.b/.w/.l, .ds.b/.w/.l, .align
 *   move/movea/moveq, lea, pea, jsr, jmp, clr, tst, neg, not, cmp/cmpa/cmpi,
 *   add/adda/addq/addi, sub/suba/subq/subi, and/andi, or/ori, eor/eori,
 *   mulu/muls/divu/divs, shifts & rotates, ext, swap, exg,
 *   bra/bsr/bcc, dbcc, scc, btst/bchg/bclr/bset, movem, link, unlk,
 *   rts, nop, and the pseudo-op `sys #n` (A-line syscall 0xA000+n).
 * Numbers: decimal, $hex, 0x.., %binary, 'c'. Expressions: term (+/- term)*
 */

class AsmError extends Error {}

function parseExpr(str, resolve) {
  // resolve(name) -> number
  let s = String(str).trim();
  if (!s) throw new AsmError('empty expression');
  let pos = 0;
  function term() {
    let t = '';
    let depth = 0;
    while (pos < s.length) {
      const ch = s[pos];
      if (depth === 0 && (ch === '+' || ch === '-') && t.trim() !== '') break;
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      t += ch; pos++;
    }
    t = t.trim();
    if (t.startsWith('(') && t.endsWith(')')) return parseExpr(t.slice(1, -1), resolve);
    if (/^-?\d+$/.test(t)) return parseInt(t, 10);
    if (/^\$[0-9a-fA-F]+$/.test(t)) return parseInt(t.slice(1), 16);
    if (/^0x[0-9a-fA-F]+$/i.test(t)) return parseInt(t, 16);
    if (/^%[01]+$/.test(t)) return parseInt(t.slice(1), 2);
    if (/^'.'$/.test(t)) return t.charCodeAt(1);
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(t)) return resolve(t);
    throw new AsmError('bad term "' + t + '" in expression "' + str + '"');
  }
  let val = term();
  while (pos < s.length) {
    const op = s[pos]; pos++;
    const rhs = term();
    val = op === '+' ? val + rhs : val - rhs;
  }
  return val;
}

function splitOperands(str) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of str) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim() !== '') out.push(cur.trim());
  return out;
}

const CC = { t: 0, f: 1, hi: 2, ls: 3, cc: 4, cs: 5, ne: 6, eq: 7, vc: 8, vs: 9, pl: 10, mi: 11, ge: 12, lt: 13, gt: 14, le: 15, hs: 4, lo: 5 };

class Assembler {
  constructor() {
    this.symbols = new Map();
    this.out = new Map(); // addr -> byte
    this.maxAddr = 0;
    this.pc = 0;
  }
  resolve(name) {
    if (this.symbols.has(name)) return this.symbols.get(name);
    throw new AsmError('undefined symbol "' + name + '"');
  }
  resolveSoft(name) {
    return this.symbols.has(name) ? this.symbols.get(name) : 0;
  }
  emit8(v) { this.out.set(this.pc, v & 0xFF); this.pc++; if (this.pc > this.maxAddr) this.maxAddr = this.pc; }
  emit16(v) { this.emit8((v >> 8) & 0xFF); this.emit8(v & 0xFF); }
  emit32(v) { this.emit16((v >>> 16) & 0xFFFF); this.emit16(v & 0xFFFF); }

  // Encode an effective address. Returns {bits: mode<<3|reg, words: [..]}
  ea(operand, resolve, size) {
    const s = operand.trim();
    let m;
    if ((m = /^([da])(\d)$/i.exec(s))) {
      const isD = m[1].toLowerCase() === 'd';
      return { bits: (isD ? 0 : 1) << 3 | (parseInt(m[2], 10) & 7), words: [] };
    }
    if (/^sp$/i.test(s)) return { bits: 1 << 3 | 7, words: [] };
    if ((m = /^\(([a])(\d)\)\+$/i.exec(s)) || (m = /^\(sp\)\+$/i.exec(s))) {
      const reg = m[2] ? parseInt(m[2], 10) : 7;
      return { bits: 3 << 3 | reg, words: [] };
    }
    if ((m = /^-\(([a])(\d)\)$/i.exec(s)) || /^-\(sp\)$/i.test(s)) {
      const reg = m && m[2] ? parseInt(m[2], 10) : 7;
      return { bits: 4 << 3 | reg, words: [] };
    }
    if ((m = /^\(([a])(\d)\)$/i.exec(s)) || /^\(sp\)$/i.test(s)) {
      const reg = m && m[2] ? parseInt(m[2], 10) : 7;
      return { bits: 2 << 3 | reg, words: [] };
    }
    if ((m = /^(.*?)\(([a])(\d)(?:,([da])(\d)\.([wl]))?\)$/i.exec(s)) || (m = /^(.*?)\(sp(?:,([da])(\d)\.([wl]))?\)$/i.exec(s))) {
      const dispStr = m[1].trim();
      const baseReg = m[2] ? parseInt(m[3], 10) : 7;
      const disp = dispStr === '' ? 0 : parseExpr(dispStr, resolve);
      if (m[4]) {
        const idxIsA = m[4].toLowerCase() === 'a';
        const idxReg = parseInt(m[5], 10);
        const idxLong = m[6].toLowerCase() === 'l';
        const ext = (idxIsA ? 0x8000 : 0) | (idxReg << 12) | (idxLong ? 0x0800 : 0) | (disp & 0xFF);
        return { bits: 6 << 3 | baseReg, words: [ext] };
      }
      return { bits: 5 << 3 | baseReg, words: [disp & 0xFFFF] };
    }
    if ((m = /^(.*?)\(pc(?:,([da])(\d)\.([wl]))?\)$/i.exec(s))) {
      // PC-relative: resolve disp at emit time via special marker
      return { pcRel: true, expr: m[1].trim() === '' ? '0' : m[1].trim(), idx: m[2] ? { isA: m[2].toLowerCase() === 'a', reg: parseInt(m[3], 10), isLong: m[4].toLowerCase() === 'l' } : null };
    }
    if (s.startsWith('#')) {
      return { imm: true, expr: s.slice(1), bits: 7 << 3 | 4, words: [] };
    }
    // absolute
    if (/\.w$/i.test(s)) {
      const v = parseExpr(s.slice(0, -2), resolve);
      return { bits: 7 << 3 | 0, words: [v & 0xFFFF] };
    }
    const v = parseExpr(s, resolve);
    return { bits: 7 << 3 | 1, words: [(v >>> 16) & 0xFFFF, v & 0xFFFF] };
  }
  immWords(expr, resolve, size) {
    const v = parseExpr(expr, resolve);
    if (size === 1) return [v & 0xFF];
    if (size === 2) return [v & 0xFFFF];
    return [(v >>> 16) & 0xFFFF, v & 0xFFFF];
  }

  assemble(source) {
    const lines = source.split(/\r?\n/);
    for (let pass = 1; pass <= 2; pass++) {
      this.pc = 0;
      if (pass === 2) { this.out = new Map(); this.maxAddr = 0; }
      for (let li = 0; li < lines.length; li++) {
        let line = lines[li];
        // strip comment (not inside string)
        let inStr = false, cut = line.length;
        for (let i = 0; i < line.length; i++) {
          if (line[i] === '"') inStr = !inStr;
          if (!inStr && line[i] === ';') { cut = i; break; }
        }
        line = line.slice(0, cut).trim();
        if (!line) continue;
        try {
          this.asmLine(line, pass);
        } catch (e) {
          throw new AsmError('line ' + (li + 1) + ': ' + e.message + '  [' + lines[li].trim() + ']');
        }
      }
    }
    const bytes = new Uint8Array(this.maxAddr);
    for (const [addr, b] of this.out) bytes[addr] = b;
    return bytes;
  }

  asmLine(line, pass) {
    const resolve = pass === 1 ? (n) => this.resolveSoft(n) : (n) => this.resolve(n);
    // label
    const lm = /^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(line);
    if (lm) {
      if (pass === 1) this.symbols.set(lm[1], this.pc);
      line = lm[2].trim();
      if (!line) return;
    }
    // .equ
    let m = /^\.equ\s+([A-Za-z_][A-Za-z0-9_]*)\s*,\s*(.+)$/i.exec(line);
    if (m) {
      if (pass === 1) this.symbols.set(m[1], parseExpr(m[2], (n) => this.resolveSoft(n)));
      return;
    }
    if (/^\.org\s+/i.test(line)) {
      this.pc = parseExpr(line.replace(/^\.org\s+/i, ''), resolve);
      return;
    }
    if (/^\.align/i.test(line)) { if (this.pc & 1) this.pc++; return; }
    m = /^\.ds\.([bwl])\s+(.+)$/i.exec(line);
    if (m) {
      const n = parseExpr(m[2], resolve);
      const sz = { b: 1, w: 2, l: 4 }[m[1].toLowerCase()];
      this.pc += n * sz;
      if (this.pc > this.maxAddr) this.maxAddr = this.pc;
      return;
    }
    m = /^\.dc\.([bwl])\s+(.+)$/i.exec(line);
    if (m) {
      const size = { b: 1, w: 2, l: 4 }[m[1].toLowerCase()];
      const parts = splitOperands(m[2]);
      for (const p of parts) {
        if (size === 1 && /^".*"$/.test(p)) {
          const str = p.slice(1, -1);
          if (pass === 2) for (const ch of str) this.emit8(ch.charCodeAt(0));
          else this.pc += str.length;
          continue;
        }
        const v = parseExpr(p, resolve);
        if (pass === 2) { if (size === 1) this.emit8(v); else if (size === 2) this.emit16(v); else this.emit32(v); }
        else this.pc += size;
      }
      return;
    }
    // instruction
    const im = /^([A-Za-z]+)(?:\.([bwl]))?\s*(.*)$/.exec(line);
    if (!im) throw new AsmError('cannot parse line');
    const mnem = im[1].toLowerCase();
    const sizeSuffix = im[2] ? im[2].toLowerCase() : null;
    const ops = im[3].trim() ? splitOperands(im[3]) : [];
    this.instruction(mnem, sizeSuffix, ops, pass, resolve);
  }

  emitInstr(pass, words) {
    if (pass === 2) for (const w of words) this.emit16(w);
    else this.pc += words.length * 2;
  }

  instruction(mnem, sizeSuffix, ops, pass, resolve) {
    const sizeMap = { b: 1, w: 2, l: 4 };
    const size = sizeSuffix ? sizeMap[sizeSuffix] : 2; // default word
    const sizeCode = { 1: 0, 2: 1, 4: 2 }[size];
    const E = (o, sz) => this.ea(o, resolve, sz === undefined ? size : sz);

    // branches
    if (mnem === 'bra' || mnem === 'bsr' || /^b(hi|ls|cc|cs|ne|eq|vc|vs|pl|mi|ge|lt|gt|le|hs|lo|t|f)$/.test(mnem)) {
      const target = parseExpr(ops[0], resolve);
      const dispAddr = this.pc + 2;
      const disp = target - dispAddr;
      let cc;
      if (mnem === 'bra') cc = 0; else if (mnem === 'bsr') cc = 1; else cc = CC[mnem.slice(1)];
      this.emitInstr(pass, [0x6000 | (cc << 8), disp & 0xFFFF]);
      return;
    }
    if (/^db(ra|f|hi|ls|cc|cs|ne|eq|vc|vs|pl|mi|ge|lt|gt|le|t)$/.test(mnem)) {
      const ccName = mnem.slice(2);
      const cc = ccName === 'ra' || ccName === 'f' ? 1 : CC[ccName];
      const dn = parseInt(ops[0].slice(1), 10);
      const target = parseExpr(ops[1], resolve);
      const disp = target - (this.pc + 2);
      this.emitInstr(pass, [0x50C8 | (cc << 8) | dn, disp & 0xFFFF]);
      return;
    }
    if (/^s(hi|ls|cc|cs|ne|eq|vc|vs|pl|mi|ge|lt|gt|le|t|f)$/.test(mnem)) {
      const cc = CC[mnem.slice(1)];
      const e = E(ops[0], 1);
      this.emitInstr(pass, [0x50C0 | (cc << 8) | e.bits, ...e.words]);
      return;
    }
    switch (mnem) {
      case 'nop': this.emitInstr(pass, [0x4E71]); return;
      case 'rts': this.emitInstr(pass, [0x4E75]); return;
      case 'sys': {
        const n = parseExpr(ops[0].replace(/^#/, ''), resolve);
        this.emitInstr(pass, [0xA000 | (n & 0xFFF)]);
        return;
      }
      case 'moveq': {
        const v = parseExpr(ops[0].replace(/^#/, ''), resolve);
        const dn = parseInt(ops[1].slice(1), 10);
        this.emitInstr(pass, [0x7000 | (dn << 9) | (v & 0xFF)]);
        return;
      }
      case 'move': case 'movea': {
        const sz = sizeSuffix ? size : 2;
        const topBits = { 1: 1, 2: 3, 4: 2 }[sz];
        const se = E(ops[0], sz);
        const de = E(ops[1], sz);
        if (se.pcRel || de.pcRel) throw new AsmError('pc-relative not supported in move');
        const srcWords = se.imm ? this.immWords(se.expr, resolve, sz) : se.words;
        // destination bits are stored reg-then-mode (reversed)
        const dBits = ((de.bits & 7) << 9) | (((de.bits >> 3) & 7) << 6);
        this.emitInstr(pass, [(topBits << 12) | dBits | se.bits, ...srcWords, ...de.words]);
        return;
      }
      case 'lea': {
        const se = E(ops[0], 4);
        const an = parseInt(ops[1].replace(/^[aA]/, ''), 10) || (ops[1].toLowerCase() === 'sp' ? 7 : NaN);
        const anN = ops[1].toLowerCase() === 'sp' ? 7 : parseInt(ops[1].slice(1), 10);
        if (se.pcRel) {
          // lea expr(pc), An -> d16(PC) form (mode 7, reg 2). The
          // displacement is relative to the extension word, exactly
          // like a branch displacement. Needed for position-
          // independent code: a real Palm OS loads a code resource
          // at an arbitrary heap address, so absolute lea of local
          // data (the old default) reads garbage there.
          if (se.idx) throw new AsmError('pc-relative index not supported in lea');
          const target = parseExpr(se.expr, resolve);
          const disp = target - (this.pc + 2);
          this.emitInstr(pass, [0x41C0 | (anN << 9) | (7 << 3 | 2), disp & 0xFFFF]);
          return;
        }
        this.emitInstr(pass, [0x41C0 | (anN << 9) | se.bits, ...se.words]);
        return;
      }
      case 'pea': {
        const se = E(ops[0], 4);
        this.emitInstr(pass, [0x4840 | se.bits, ...se.words]);
        return;
      }
      case 'jsr': case 'jmp': {
        const se = E(ops[0], 4);
        this.emitInstr(pass, [(mnem === 'jsr' ? 0x4E80 : 0x4EC0) | se.bits, ...se.words]);
        return;
      }
      case 'clr': case 'tst': case 'neg': case 'not': {
        const base = { clr: 0x4200, tst: 0x4A00, neg: 0x4400, not: 0x4600 }[mnem];
        const e = E(ops[0]);
        this.emitInstr(pass, [base | (sizeCode << 6) | e.bits, ...e.words]);
        return;
      }
      case 'cmpi': {
        const imm = ops[0].replace(/^#/, '');
        const e = E(ops[1]);
        this.emitInstr(pass, [0x0C00 | (sizeCode << 6) | e.bits, ...this.immWords(imm, resolve, size), ...e.words]);
        return;
      }
      case 'addi': case 'subi': case 'andi': case 'ori': case 'eori': {
        const base = { ori: 0x0000, andi: 0x0200, subi: 0x0400, addi: 0x0600, eori: 0x0A00, cmpi: 0x0C00 }[mnem];
        const imm = ops[0].replace(/^#/, '');
        const e = E(ops[1]);
        this.emitInstr(pass, [base | (sizeCode << 6) | e.bits, ...this.immWords(imm, resolve, size), ...e.words]);
        return;
      }
      case 'cmp': case 'cmpa': {
        const isA = mnem === 'cmpa';
        const sz = sizeSuffix ? size : 2;
        const sc = isA ? (sz === 4 ? 1 : 0) : { 1: 0, 2: 1, 4: 2 }[sz];
        // CMP/CMPA compare <ea> against a register: the destination
        // must be Dn (An for CMPA, sp allowed). Anything else --
        // e.g. `cmp.w #48, $530A0`, whose immediate-to-memory form
        // is CMPI -- used to be silently mis-assembled by reading a
        // register number out of the address text (ToDo 202: the
        // Launcher's 48-entry enumeration cap became cmp.w d2,#48
        // and never fired). Refuse it instead.
        const dst = String(ops[1] || '').trim().toLowerCase();
        const dstOk = isA
          ? (/^a[0-7]$/.test(dst) || dst === 'sp')
          : /^[da][0-7]$/.test(dst);
        if (!dstOk) {
          throw new AsmError('bad operands for ' + mnem + ': ' +
            ops.join(', ') + ' (destination must be a register; ' +
            'use cmpi for immediate-to-memory)');
        }
        const e = E(ops[0], sz);
        const rn = dst === 'sp' ? 7 : parseInt(dst.slice(1), 10);
        const words = e.imm ? this.immWords(e.expr, resolve, sz) : e.words;
        if (isA) this.emitInstr(pass, [0xB000 | (rn << 9) | (sc << 8) | (3 << 6) | e.bits, ...words]);
        else this.emitInstr(pass, [0xB000 | (rn << 9) | (sc << 6) | e.bits, ...words]);
        return;
      }
      case 'add': case 'sub': case 'and': case 'or': case 'eor': {
        const base = { add: 0xD000, sub: 0x9000, and: 0xC000, or: 0x8000, eor: 0xB000 }[mnem];
        const isRegList = (o) => /^[da]\d$/i.test(o) || /^sp$/i.test(o);
        if (mnem === 'eor') {
          const dn = parseInt(ops[0].slice(1), 10);
          const e = E(ops[1]);
          this.emitInstr(pass, [base | (dn << 9) | (1 << 8) | (sizeCode << 6) | e.bits, ...e.words]);
          return;
        }
        // forms: op ea,dn  |  op dn,ea  |  op ea,an (adda/suba handled by caller mnemonic adda)
        if (isRegList(ops[1]) && ops[1][0].toLowerCase() === 'd') {
          const dn = parseInt(ops[1].slice(1), 10);
          const e = E(ops[0]);
          const words = e.imm ? [...this.immWords(e.expr, resolve, size)] : e.words;
          this.emitInstr(pass, [base | (dn << 9) | (sizeCode << 6) | e.bits, ...words]);
          return;
        }
        if (isRegList(ops[0]) && ops[0][0].toLowerCase() === 'd') {
          const dn = parseInt(ops[0].slice(1), 10);
          const e = E(ops[1]);
          this.emitInstr(pass, [base | (dn << 9) | (1 << 8) | (sizeCode << 6) | e.bits, ...e.words]);
          return;
        }
        throw new AsmError('bad operands for ' + mnem);
      }
      case 'adda': case 'suba': {
        const base = mnem === 'adda' ? 0xD000 : 0x9000;
        const sz = sizeSuffix ? size : 4;
        const sc = sz === 4 ? 1 : 0; // bit8: 0=word,1=long with sizeCode field=3
        const e = E(ops[0], sz);
        const an = parseInt(ops[1].slice(1), 10);
        const words = e.imm ? this.immWords(e.expr, resolve, sz) : e.words;
        this.emitInstr(pass, [base | (an << 9) | (sc << 8) | (3 << 6) | e.bits, ...words]);
        return;
      }
      case 'addq': case 'subq': {
        let n = parseExpr(ops[0].replace(/^#/, ''), resolve);
        if (n === 8) n = 0;
        const e = E(ops[1]);
        this.emitInstr(pass, [(mnem === 'subq' ? 0x5100 : 0x5000) | (n << 9) | (sizeCode << 6) | e.bits, ...e.words]);
        return;
      }
      case 'mulu': case 'muls': case 'divu': case 'divs': {
        const base = mnem === 'mulu' ? 0xC0C0 : mnem === 'muls' ? 0xC1C0 : mnem === 'divu' ? 0x80C0 : 0x81C0;
        const e = E(ops[0], 2);
        const dn = parseInt(ops[1].slice(1), 10);
        const words = e.imm ? this.immWords(e.expr, resolve, 2) : e.words;
        this.emitInstr(pass, [base | (dn << 9) | e.bits, ...words]);
        return;
      }
      case 'lsl': case 'lsr': case 'asl': case 'asr': case 'rol': case 'ror': case 'roxl': case 'roxr': {
        // Motorola shift-type field (bits 4-3 register form, 10-9 memory
        // form): AS=0, LS=1, ROX=2, RO=3. LS and ROX were swapped here
        // until 2026-11-23; the CPU core had the same swap, so the two
        // cancelled for firmware code — but once the CPU was fixed for
        // real .prc apps, firmware LSL/LSR silently executed as ROXL/ROXR
        // and picked up the X flag (garbled firmware text).
        const kindMap = { as: 0, ls: 1, rox: 2, ro: 3 };
        const prefix = mnem.startsWith('rox') ? 'rox' : mnem.slice(0, 2);
        const kind = kindMap[prefix];
        const dir = mnem.endsWith('l') ? 1 : 0;
        const isDn = (o) => /^d\d$/i.test(o);
        if (ops.length === 2 && isDn(ops[1])) {
          const dn = parseInt(ops[1].slice(1), 10);
          if (ops[0].startsWith('#')) {
            let cnt = parseExpr(ops[0].slice(1), resolve);
            if (cnt === 8) cnt = 0;
            this.emitInstr(pass, [0xE000 | (cnt << 9) | (dir << 8) | (sizeCode << 6) | (kind << 3) | dn]);
          } else {
            const cn = parseInt(ops[0].slice(1), 10);
            this.emitInstr(pass, [0xE000 | (cn << 9) | (dir << 8) | (sizeCode << 6) | (1 << 5) | (kind << 3) | dn]);
          }
          return;
        }
        // memory form (word)
        const e = E(ops[ops.length - 1], 2);
        this.emitInstr(pass, [0xE0C0 | (kind << 9) | (dir << 8) | e.bits, ...e.words]);
        return;
      }
      case 'ext': {
        const dn = parseInt(ops[0].slice(1), 10);
        const opc = sizeSuffix === 'l' ? 3 : 2;
        this.emitInstr(pass, [0x4800 | (opc << 6) | dn]);
        return;
      }
      case 'swap': {
        const dn = parseInt(ops[0].slice(1), 10);
        this.emitInstr(pass, [0x4840 | dn]);
        return;
      }
      case 'exg': {
        const a = ops[0], b = ops[1];
        const ra = parseInt(a.slice(1), 10), rb = parseInt(b.slice(1), 10);
        let opmode;
        if (/^d/i.test(a) && /^d/i.test(b)) opmode = 0x08;
        else if (/^a/i.test(a) && /^a/i.test(b)) opmode = 0x09;
        else opmode = 0x11;
        this.emitInstr(pass, [0xC100 | (ra << 9) | (opmode << 3) | rb]);
        return;
      }
      case 'btst': case 'bchg': case 'bclr': case 'bset': {
        const type = { btst: 0, bchg: 1, bclr: 2, bset: 3 }[mnem];
        const e = E(ops[1], 1);
        if (ops[0].startsWith('#')) {
          const bit = parseExpr(ops[0].slice(1), resolve);
          this.emitInstr(pass, [0x0800 | (type << 6) | e.bits, bit & 0xFFFF, ...e.words]);
        } else {
          const dn = parseInt(ops[0].slice(1), 10);
          this.emitInstr(pass, [0x0100 | (dn << 9) | (type << 6) | e.bits, ...e.words]);
        }
        return;
      }
      case 'movem': {
        const sz = sizeSuffix === 'l' ? 4 : 2;
        const isList = (o) => /\//.test(o) || /^[da]\d(-[da]\d)?$/i.test(o) || /^[da]\d$/i.test(o);
        let listOp, eaOp, toMem;
        if (isList(ops[0])) { listOp = ops[0]; eaOp = ops[1]; toMem = true; }
        else { eaOp = ops[0]; listOp = ops[1]; toMem = false; }
        // build register set
        const regs = new Set();
        for (const part of listOp.split('/')) {
          const mm = /^([da])(\d)(?:-([da])(\d))?$/i.exec(part.trim());
          if (!mm) throw new AsmError('bad register list "' + listOp + '"');
          const baseIdx = mm[1].toLowerCase() === 'd' ? 0 : 8;
          const from = baseIdx + parseInt(mm[2], 10);
          const to = mm[4] ? (mm[3].toLowerCase() === 'd' ? 0 : 8) + parseInt(mm[4], 10) : from;
          for (let r = from; r <= to; r++) regs.add(r);
        }
        const e = E(eaOp, sz);
        const mode = (e.bits >> 3) & 7;
        let mask = 0;
        for (const r of regs) {
          if (toMem && mode === 4) mask |= 1 << (15 - r);
          else mask |= 1 << r;
        }
        const opcode = (toMem ? 0x4800 : 0x4C00) | 0x0080 | (sz === 4 ? 0x0040 : 0) | e.bits;
        this.emitInstr(pass, [opcode, mask, ...e.words]);
        return;
      }
      case 'link': {
        const an = ops[0].toLowerCase() === 'sp' ? 7 : parseInt(ops[0].slice(1), 10);
        const disp = parseExpr(ops[1].replace(/^#/, ''), resolve);
        this.emitInstr(pass, [0x4E50 | an, disp & 0xFFFF]);
        return;
      }
      case 'unlk': {
        const an = ops[0].toLowerCase() === 'sp' ? 7 : parseInt(ops[0].slice(1), 10);
        this.emitInstr(pass, [0x4E58 | an]);
        return;
      }
      default:
        throw new AsmError('unsupported mnemonic "' + mnem + '"');
    }
  }
}

function assemble(source) {
  return new Assembler().assemble(source);
}

function assembleWithSymbols(source) {
  const asm = new Assembler();
  const bytes = asm.assemble(source);
  return { bytes, symbols: asm.symbols };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { assemble, assembleWithSymbols, Assembler, AsmError };
}
