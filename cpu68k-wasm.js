'use strict';
/*
 * cpu68k-wasm.js — WebAssembly版CPUコア（cpu68k.c）のJS側
 * ラッパーと、JS版/wasm版の切り替え (ToDo 630)。
 *
 * CPU68KWasm は cpu68k.js の CPU68K と同じ出入り口を持つ:
 * mem/d/a はリニアメモリへのビュー（JS側の直接アクセスが
 * そのまま効く）、pc/sr/halted 等は状態構造体への
 * getter/setter、syscall/pcHook/suspendPoll/onFault/ioRead は
 * import経由の呼び返し。step/run だけがwasm実行になる。
 *
 * 切り替え: createCPU68K() が選ぶ。優先順は
 *   globalThis.PARMOS_CPU > URL ?cpu= > localStorage
 *   'parmos.cpu' > 既定 'wasm'
 * 既定はwasm版（ユーザー指示 2026-12-29）。JS版は
 * 明示オプション ?cpu=js、または
 * localStorage.setItem('parmos.cpu','js') のときだけ使う。
 * ?cpu=wasm / parmos.cpu='wasm' も従来どおりwasm版になる。
 * wasmが使えない環境（WebAssembly無し、コンパイル不可等）
 * ではログを出してJS版へ落ちる。
 *
 * ブラウザのメインスレッドでは4KB超の同期コンパイルが
 * 禁止されるため、ページ起動時に prepareCPU68KWasm() で
 * 非同期コンパイルしておき、createCPU68K はコンパイル済み
 * モジュールから同期生成する（Node/テストでは同期
 * コンパイルも通る）。
 */

const WASM_MEM_SIZE = 0x1000000;
const WASM_HW_FB_ADDR = 0x1F000000, WASM_HW_FB_SIZE = 0x10000;
const WASM_FB_ADDR = 0xF00000;
/* cpu68k.c の fault種別 enum と対応（CPU_FAULT_KINDの値） */
const WASM_FAULT_KINDS = [null, 'illegal-opcode', 'bad-ea',
  'unsupported-op', 'immediate-op-to-an', 'chk-not-supported',
  'divide-by-zero', 'stack-overflow'];
/* 状態構造体のi32添字（cpu68k.c の _Static_assert と対応） */
const ST_PC = 16, ST_SR = 17, ST_HALTED = 20, ST_SUSPENDED = 21,
  ST_STACK_FLOOR = 22, ST_ERROR_CODE = 23, ST_ERROR_KIND = 24,
  ST_ERROR_PARAM = 25, ST_ERROR_PARAM2 = 26, ST_ERROR_PC = 27,
  ST_FLAGS = 28, ST_IO_COUNT = 29, ST_IO_ADDRS = 30,
  ST_STOP_REQUESTED = 38, ST_STOP_ON_SUSPENDED = 39;
const FL_SYSCALL = 1, FL_PC_HOOK = 2, FL_SUSPEND_POLL = 4,
  FL_ON_FAULT = 8, FL_IO_OVERFLOW = 16;
/* ゲスト16MiB（0x100000から）＋状態/スタック＋境界余白。
 * 固定サイズ（maximum=initial）でビューをdetachさせない。 */
const WASM_MEMORY_PAGES = 274;

let _wasmModule = null;
let _wasmModuleError = null;
let _wasmPreparePromise = null;

function _wasmB64() {
  if (typeof CPU68K_WASM_B64 !== 'undefined') return CPU68K_WASM_B64;
  if (typeof require === 'function')
    return require('./cpu68k-wasm-bytes.js').CPU68K_WASM_B64;
  return null;
}
function _wasmBytes() {
  const b64 = _wasmB64();
  if (!b64) throw new Error('cpu68k wasm bytes not embedded');
  if (typeof Buffer !== 'undefined')
    return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function _compileWasmSync() {
  if (_wasmModule) return _wasmModule;
  if (_wasmModuleError) return null;
  try {
    if (typeof WebAssembly === 'undefined')
      throw new Error('WebAssembly unavailable');
    _wasmModule = new WebAssembly.Module(_wasmBytes());
  } catch (e) {
    _wasmModuleError = e;
    return null;
  }
  return _wasmModule;
}
/* ページ起動時の非同期コンパイル。解決値は成否。 */
function prepareCPU68KWasm() {
  if (_wasmModule) return Promise.resolve(true);
  if (_wasmPreparePromise) return _wasmPreparePromise;
  if (typeof WebAssembly === 'undefined' ||
      typeof WebAssembly.compile !== 'function')
    return Promise.resolve(false);
  let bytes;
  try { bytes = _wasmBytes(); } catch (e) { return Promise.resolve(false); }
  _wasmPreparePromise = WebAssembly.compile(bytes).then((m) => {
    _wasmModule = m;
    return true;
  }, (e) => {
    _wasmModuleError = e;
    return false;
  });
  return _wasmPreparePromise;
}
function _jsCpuClass() {
  if (typeof CPU68K !== 'undefined') return CPU68K;
  if (typeof require === 'function') {
    const m = require('./cpu68k.js');
    /* Node既定では exports.CPU68K が wasm版に
     * 差し替わっている。その場合はJS版クラスを別名で取る。 */
    return m.CPU68K_JS || m.CPU68K;
  }
  return null;
}
function cpu68kPreference() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.PARMOS_CPU)
      return String(globalThis.PARMOS_CPU);
  } catch (e) { /* fall through */ }
  try {
    if (typeof location !== 'undefined' && location.search) {
      const q = new URLSearchParams(location.search).get('cpu');
      if (q) return q;
    }
  } catch (e) { /* fall through */ }
  try {
    if (typeof localStorage !== 'undefined') {
      const v = localStorage.getItem('parmos.cpu');
      if (v) return v;
    }
  } catch (e) { /* fall through */ }
  return 'wasm';
}
function createCPU68K() {
  const pref = cpu68kPreference();
  if (pref === 'wasm') {
    try {
      return new CPU68KWasm();
    } catch (e) {
      /* wasmが使えない環境ではJS版へ落とし、理由を
       * ログに残す。選ばれた版は cpu.cpuKind で確認できる。 */
      if (typeof console !== 'undefined' && console.warn)
        console.warn('Parm OS: wasm CPU unavailable, falling back ' +
          'to JS core: ' + (e && e.message ? e.message : e));
    }
  }
  const JsCpu = _jsCpuClass();
  const cpu = new JsCpu();
  cpu.cpuKind = 'js';
  return cpu;
}

class CPU68KWasm {
  constructor() {
    const mod = _compileWasmSync();
    if (!mod)
      throw new Error('wasm CPU unavailable: ' +
        (_wasmModuleError && _wasmModuleError.message));
    this.cpuKind = 'wasm';
    this._syscall = null;
    this._pcHook = null;
    this._suspendPoll = null;
    this._onFault = null;
    this._ioRead = null;
    this._ioReadTarget = null;
    this._errorOverride = null;
    const memory = new WebAssembly.Memory({
      initial: WASM_MEMORY_PAGES, maximum: WASM_MEMORY_PAGES,
    });
    this._memory = memory;
    const self = this;
    const env = {
      memory,
      syscall(id) { if (self._syscall) self._syscall(id, self); },
      pc_hook() { return self._pcHook && self._pcHook(self) ? 1 : 0; },
      suspend_poll() { if (self._suspendPoll) self._suspendPoll(); },
      on_fault() { if (self._onFault) self._onFault(self.error); },
      io_read(addr) {
        const f = self._ioReadTarget && self._ioReadTarget.get(addr);
        return f ? (f() & 0xFF) : -1;
      },
    };
    this._instance = new WebAssembly.Instance(mod, { env });
    this._ex = this._instance.exports;
    this._ex.cpu_init();
    const statePtr = this._ex.cpu_state_ptr();
    const guestPtr = this._ex.cpu_guest_ptr();
    this._statePtr = statePtr;
    this._st = new Int32Array(memory.buffer, statePtr, 40);
    this._dv = new DataView(memory.buffer);
    this.mem = new Uint8Array(memory.buffer, guestPtr, WASM_MEM_SIZE);
    this.d = new Int32Array(memory.buffer, statePtr, 8);
    this.a = new Int32Array(memory.buffer, statePtr + 32, 8);
    const st = this._st;
    const flagProp = (name, field, bit) => ({
      get() { return self[field]; },
      set(v) {
        self[field] = v || null;
        if (v) st[ST_FLAGS] |= bit; else st[ST_FLAGS] &= ~bit;
      },
      enumerable: true, configurable: true,
    });
    Object.defineProperties(this, {
      pc: {
        get() { return st[ST_PC]; },
        set(v) { st[ST_PC] = v | 0; },
        enumerable: true, configurable: true,
      },
      sr: {
        get() { return st[ST_SR]; },
        set(v) { st[ST_SR] = v | 0; },
        enumerable: true, configurable: true,
      },
      halted: {
        get() { return st[ST_HALTED] !== 0; },
        set(v) { st[ST_HALTED] = v ? 1 : 0; },
        enumerable: true, configurable: true,
      },
      suspended: {
        get() { return st[ST_SUSPENDED] !== 0; },
        set(v) { st[ST_SUSPENDED] = v ? 1 : 0; },
        enumerable: true, configurable: true,
      },
      stackFloor: {
        get() { return st[ST_STACK_FLOOR]; },
        set(v) { st[ST_STACK_FLOOR] = v | 0; },
        enumerable: true, configurable: true,
      },
      cycles: {
        get() {
          return Number(self._dv.getBigUint64(statePtr + 72, true));
        },
        set(v) {
          self._dv.setBigUint64(statePtr + 72,
            BigInt(Math.max(0, Math.trunc(v) || 0)), true);
        },
        enumerable: true, configurable: true,
      },
      error: {
        get() {
          const code = st[ST_ERROR_CODE];
          if (code) return self._formatError(code);
          return self._errorOverride;
        },
        set(v) {
          self._errorOverride = v == null ? null : v;
          st[ST_ERROR_CODE] = 0;
        },
        enumerable: true, configurable: true,
      },
      errorKind: {
        get() { return WASM_FAULT_KINDS[st[ST_ERROR_KIND]] || null; },
        set(v) {
          const i = WASM_FAULT_KINDS.indexOf(v);
          st[ST_ERROR_KIND] = i > 0 ? i : 0;
        },
        enumerable: true, configurable: true,
      },
      syscall: flagProp('syscall', '_syscall', FL_SYSCALL),
      pcHook: flagProp('pcHook', '_pcHook', FL_PC_HOOK),
      suspendPoll: flagProp('suspendPoll', '_suspendPoll', FL_SUSPEND_POLL),
      onFault: flagProp('onFault', '_onFault', FL_ON_FAULT),
      stopRequested: {
        get() { return st[ST_STOP_REQUESTED] !== 0; },
        set(v) { st[ST_STOP_REQUESTED] = v ? 1 : 0; },
        enumerable: true, configurable: true,
      },
      stopOnSuspended: {
        get() { return st[ST_STOP_ON_SUSPENDED] !== 0; },
        set(v) { st[ST_STOP_ON_SUSPENDED] = v ? 1 : 0; },
        enumerable: true, configurable: true,
      },
      ioRead: {
        get() { return self._ioRead; },
        set(v) { self._setIoRead(v); },
        enumerable: true, configurable: true,
      },
    });
  }

  _formatError(code) {
    const st = this._st;
    const param = st[ST_ERROR_PARAM];
    const pcHex = (st[ST_ERROR_PC] >>> 0).toString(16);
    switch (code) {
      case 1: return 'bad EA mode ' + param + ' @PC=0x' + pcHex;
      case 2: return 'bad control EA @PC=0x' + pcHex;
      case 3: return 'illegal opcode 0x' + param.toString(16) + ' @PC=0x' + pcHex;
      case 4: return 'unsupported group0 op 0x' + param.toString(16) + ' @PC=0x' + pcHex;
      case 5: return 'immediate op to An @PC=0x' + pcHex;
      case 6: return 'unsupported group0 kind ' + param + ' @PC=0x' + pcHex;
      case 7: return 'unsupported group4 op 0x' + param.toString(16) + ' @PC=0x' + pcHex;
      case 8: return 'CHK not supported @PC=0x' + pcHex;
      case 9: return 'divide by zero @PC=0x' + pcHex;
      case 10:
        return 'stack overflow (SP=0x' + (param >>> 0).toString(16) +
          ' below floor 0x' + (st[ST_ERROR_PARAM2] >>> 0).toString(16) +
          ') @PC=0x' + pcHex;
      default: return 'cpu fault ' + code + ' @PC=0x' + pcHex;
    }
  }

  _syncIoAddrs() {
    const st = this._st;
    const keys = this._ioReadTarget
      ? Array.from(this._ioReadTarget.keys()) : [];
    if (keys.length <= 8) {
      st[ST_IO_COUNT] = keys.length;
      keys.forEach((k, i) => { st[ST_IO_ADDRS + i] = k | 0; });
      st[ST_FLAGS] &= ~FL_IO_OVERFLOW;
    } else {
      st[ST_IO_COUNT] = 0;
      st[ST_FLAGS] |= FL_IO_OVERFLOW;
    }
  }
  _setIoRead(v) {
    if (!v) {
      this._ioRead = null;
      this._ioReadTarget = null;
      this._syncIoAddrs();
      return;
    }
    /* PalmOSは代入後に cpu.ioRead.set(...) で登録するので、
     * Mapの変更をProxyで拾ってwasm側のアドレス表へ同期する。
     * 表に無いアドレスの読みはimportを呼ばない（速度）。 */
    this._ioReadTarget = v;
    const self = this;
    this._ioRead = new Proxy(v, {
      get(target, prop) {
        const val = target[prop];
        if (typeof val !== 'function') return val;
        if (prop === 'set' || prop === 'delete' || prop === 'clear') {
          return function (...args) {
            const r = val.apply(target, args);
            self._syncIoAddrs();
            return r;
          };
        }
        return val.bind(target);
      },
    });
    this._syncIoAddrs();
  }

  /* ---- メモリ（JS版と同一の境界挙動） ---- */
  mapAddr(addr) {
    const a = addr >>> 0;
    if (a >= WASM_HW_FB_ADDR && a < WASM_HW_FB_ADDR + WASM_HW_FB_SIZE)
      return WASM_FB_ADDR + (a - WASM_HW_FB_ADDR);
    return a & 0xFFFFFF;
  }
  r8(addr) {
    const m = this.mapAddr(addr);
    if (this._ioReadTarget) {
      const f = this._ioReadTarget.get(m);
      if (f) return f() & 0xFF;
    }
    return this.mem[m];
  }
  r16(addr) {
    if (this._ioReadTarget || (addr >>> 0) >= WASM_HW_FB_ADDR)
      return (this.r8(addr) << 8) | this.r8(addr + 1);
    addr &= 0xFFFFFF;
    return (this.mem[addr] << 8) | this.mem[addr + 1];
  }
  r32(addr) {
    if (this._ioReadTarget || (addr >>> 0) >= WASM_HW_FB_ADDR)
      return (this.r8(addr) << 24) | (this.r8(addr + 1) << 16) |
        (this.r8(addr + 2) << 8) | this.r8(addr + 3);
    addr &= 0xFFFFFF;
    return (this.mem[addr] << 24) | (this.mem[addr + 1] << 16) |
      (this.mem[addr + 2] << 8) | this.mem[addr + 3];
  }
  w8(addr, v) { this.mem[this.mapAddr(addr)] = v & 0xFF; }
  w16(addr, v) {
    if ((addr >>> 0) >= WASM_HW_FB_ADDR) {
      this.w8(addr, v >> 8); this.w8(addr + 1, v); return;
    }
    addr &= 0xFFFFFF;
    this.mem[addr] = (v >> 8) & 0xFF;
    this.mem[addr + 1] = v & 0xFF;
  }
  w32(addr, v) {
    if ((addr >>> 0) >= WASM_HW_FB_ADDR) {
      this.w8(addr, v >>> 24); this.w8(addr + 1, v >> 16);
      this.w8(addr + 2, v >> 8); this.w8(addr + 3, v);
      return;
    }
    addr &= 0xFFFFFF;
    this.mem[addr] = (v >>> 24) & 0xFF;
    this.mem[addr + 1] = (v >> 16) & 0xFF;
    this.mem[addr + 2] = (v >> 8) & 0xFF;
    this.mem[addr + 3] = v & 0xFF;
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
  fetch16() { const v = this.r16(this.pc); this.pc += 2; return v; }
  fetch32() { const v = this.r32(this.pc); this.pc += 4; return v; }
  push32(v) { this.a[7] -= 4; this.w32(this.a[7], v); }
  pop32() { const v = this.r32(this.a[7]); this.a[7] += 4; return v; }
  push16(v) { this.a[7] -= 2; this.w16(this.a[7], v); }

  step() { this._ex.cpu_step(); }

  run(maxSteps, budgetMs) {
    /* JS版と同じ予算の意味: 512ステップ刻みで時計を見て、
     * 予算超過で止める。少なくとも1刻みは実行する。 */
    const nowFn = (budgetMs && typeof performance !== 'undefined' &&
      performance && typeof performance.now === 'function')
      ? () => performance.now() : null;
    if (!nowFn) return this._ex.cpu_run(maxSteps);
    const t0 = nowFn();
    let n = 0;
    while (!this.halted && n < maxSteps) {
      const block = Math.min(512, maxSteps - n);
      const ran = this._ex.cpu_run(block);
      n += ran;
      /* ブロックが途中で止まったら停止要求かモーダル待ち。
       * 停止要求はwasm側runが消費済みなので、ここで抜けないと
       * 次ブロックが再開してしまう。 */
      if (ran < block) break;
      if (nowFn() - t0 >= budgetMs) break;
    }
    return n;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CPU68KWasm, createCPU68K, prepareCPU68KWasm,
    cpu68kPreference };
}
