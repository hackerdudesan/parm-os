'use strict';
/*
 * ToDo 630: JS版CPUコアとwasm版CPUコアの同等性テスト。
 * 同じ入力（初期レジスタ/メモリ/命令列/トラップ応答）で
 * 両版を1ステップずつ走らせ、レジスタ・PC・SR・halted・
 * error/errorKind・cycles・メモリ全体が一致することを確認する。
 * JS版コアへ修正が入ったら wasm版にも同じ修正を入れ、
 * このテストで突き合わせること（常設）。
 */
const assert = require('assert');
const crypto = require('crypto');
/* 既定（PARM_CPU未指定）では exports.CPU68K がwasm版に
 * 差し替わるため、JS版は CPU68K_JS で取る（両環境で同じ
 * テストが通る）。 */
const { CPU68K_JS: CPU68K } = require('../cpu68k.js');
const { CPU68KWasm, createCPU68K } = require('../cpu68k-wasm.js');

let checks = 0;
function ok(cond, msg) {
  checks++;
  assert(cond, msg);
}
function memHash(cpu) {
  return crypto.createHash('sha256').update(cpu.mem).digest('hex');
}
function snapshot(cpu, withMem = true) {
  const s = {
    d: Array.from(cpu.d), a: Array.from(cpu.a),
    pc: cpu.pc, sr: cpu.sr, halted: cpu.halted,
    error: cpu.error, errorKind: cpu.errorKind,
    cycles: cpu.cycles,
  };
  if (withMem) s.mem = memHash(cpu);
  return s;
}
function assertSame(js, wasm, label) {
  const a = snapshot(js), b = snapshot(wasm);
  checks++;
  assert.deepStrictEqual(b, a,
    label + '\nJS:   ' + JSON.stringify(a) +
    '\nWASM: ' + JSON.stringify(b));
}

/* 決定的なトラップ応答。両版で同じ列になるよう状態は個々に持つ。 */
function makeSyscall(cpu, log) {
  return (id, c) => {
    log.push(id);
    c.d[0] = (id ^ 0x1234) | 0;
    if (id === 0xFFF) c.halted = true; // app-exit sentinel相当
    if (id === 0x042) { // メモリとレジスタを書き換える応答
      c.w32(0x8000, 0xDEADBEEF);
      c.a[0] = 0x8000;
    }
  };
}

function setupPair(words, opts = {}) {
  const pair = [];
  for (const Cls of [CPU68K, CPU68KWasm]) {
    const cpu = new Cls();
    const log = [];
    cpu.syscall = makeSyscall(cpu, log);
    words.forEach((w, i) => cpu.w16(0x1000 + i * 2, w));
    cpu.pc = 0x1000;
    cpu.a[7] = 0xF0000;
    if (opts.setup) opts.setup(cpu);
    pair.push({ cpu, log });
  }
  return pair;
}
function runPair(words, steps, label, opts = {}) {
  const [{ cpu: js, log: logJ }, { cpu: wasm, log: logW }] =
    setupPair(words, opts);
  for (let i = 0; i < steps; i++) {
    js.step(); wasm.step();
    assertSame(js, wasm, label + ' step ' + i);
    if (js.halted && wasm.halted) break;
  }
  assert.deepStrictEqual(logW, logJ, label + ' syscall log');
  checks++;
  return { js, wasm };
}

/* ---- 指向ケース ---- */
// MOVEQ/ADDQ/トラップ/STOP
runPair([0x7005, 0x5680, 0xA123, 0x4E72], 10, 'basic');
// 除算ゼロ fault（文面・種別・PC）
runPair([0x700A, 0x81FC, 0x0000, 0x4E72], 10, 'div0');
// 不正オペコード
runPair([0xF123], 3, 'illegal');
// CHK（コア未対応）
runPair([0x4180], 3, 'chk');
// 即値命令 to An
runPair([0x0648, 0x0001], 3, 'imm-to-an');
// グループ0未対応
runPair([0x08C0, 0x0001], 3, 'group0-unsupported');
// グループ4未対応
runPair([0x4AFC], 3, 'group4-unsupported');
// bad EA（LEA Dn）
runPair([0x41C0], 3, 'bad-control-ea');
// ADDX/SUBX チェーン（Xビット）
runPair([0x70FF, 0x7201, 0xD340, 0xD380, 0x9340, 0x4E72], 10, 'addx');
// シフト/ローテート各種
runPair([0x70FF, 0xE388, 0xE398, 0xE3A8, 0xE3B8, 0xE288, 0x4E72],
  10, 'shifts');
// MOVEM 往復
runPair([0x48E7, 0xFFFE, 0x4CDF, 0x7FFF, 0x4E72], 10, 'movem');
// DIVU/DIVS/MULU/MULS
runPair([0x203C, 0x0001, 0x0000, 0x81FC, 0x0007,
         0x203C, 0xFFFF, 0xFF9C, 0x83FC, 0x0007,
         0x700C, 0xC1FC, 0x000D, 0xC3FC, 0xFFFD, 0x4E72],
  20, 'muldiv');
// TRAP #15 + DC.W $Axxx
runPair([0x4E4F, 0xA042, 0x4E72], 10, 'trap15');
// メモリ境界（0xFFFFFF跨ぎ読み書き）
runPair([0x21FC, 0x1122, 0x3344, 0x00FF, 0xFFFE, 0x4E72], 10,
  'mem-boundary');
// ハードウェアFB窓エイリアス
runPair([0x21FC, 0xAABB, 0xCCDD, 0x1F00, 0x0000, 0x4E72], 10,
  'hw-fb-alias');

/* スタックフロア guard */
{
  const pair = setupPair([0x4E71, 0x4E71], {
    setup(cpu) { cpu.stackFloor = 0xE0000; cpu.a[7] = 0xD0000; },
  });
  pair[0].cpu.step(); pair[1].cpu.step();
  assertSame(pair[0].cpu, pair[1].cpu, 'stack-floor');
  ok(pair[1].cpu.errorKind === 'stack-overflow', 'stack kind');
}

/* suspended + suspendPoll */
{
  const counts = [0, 0];
  const pair = setupPair([0x7001, 0x4E72]);
  pair.forEach(({ cpu }, i) => {
    cpu.suspended = true;
    cpu.suspendPoll = () => {
      counts[i]++;
      if (counts[i] >= 3) cpu.suspended = false;
    };
  });
  for (let i = 0; i < 6; i++) {
    pair[0].cpu.step(); pair[1].cpu.step();
    assertSame(pair[0].cpu, pair[1].cpu, 'suspended step ' + i);
  }
  assert.deepStrictEqual(counts, [3, 3], 'suspendPoll counts');
  checks++;
}

/* pcHook（合成トラップアドレス） */
{
  const pair = setupPair([0x4EF9, 0x1000, 0x0000, 0x4E72]);
  pair.forEach(({ cpu }) => {
    cpu.pcHook = (c) => {
      if ((c.pc >>> 0) >= 0x10000000) {
        c.d[0] = 0x77;
        c.pc = 0x1006;
        return true;
      }
      return false;
    };
  });
  for (let i = 0; i < 6; i++) {
    pair[0].cpu.step(); pair[1].cpu.step();
    assertSame(pair[0].cpu, pair[1].cpu, 'pcHook step ' + i);
  }
}

/* ioRead（アドレス表経由と、表あふれ時の全読みimport） */
for (const extra of [0, 12]) {
  const pair = setupPair(
    [0x1039, 0x00FF, 0xF419, 0x1239, 0x00FF, 0xF419, 0x4E72]);
  pair.forEach(({ cpu }) => {
    let n = 0;
    cpu.ioRead = new Map();
    cpu.ioRead.set(0xFFF419, () => (0x40 + (n++)) & 0xFF);
    for (let i = 0; i < extra; i++)
      cpu.ioRead.set(0xFF0000 + i, () => 0xEE);
  });
  for (let i = 0; i < 8; i++) {
    pair[0].cpu.step(); pair[1].cpu.step();
    assertSame(pair[0].cpu, pair[1].cpu,
      'ioRead extra=' + extra + ' step ' + i);
  }
}

/* call68k相当の再入: トラップ応答の中で内側コードを実行する */
{
  const pair = setupPair([0xA100, 0x7207, 0x4E72]);
  pair.forEach(({ cpu }) => {
    cpu.w16(0x2000, 0x7009); // moveq #9,d0
    cpu.w16(0x2002, 0x4E75); // rts
    cpu.syscall = (id, c) => {
      if (id !== 0x100) return;
      const savedPc = c.pc;
      c.a[7] -= 4; c.w32(c.a[7], 0x3000);
      c.w16(0x3000, 0xAFFE);
      c.pc = 0x2000;
      let guard = 0;
      while (c.pc !== 0x3000 && !c.halted && guard++ < 100) c.step();
      c.pc = savedPc;
      c.halted = false;
    };
  });
  for (let i = 0; i < 6; i++) {
    pair[0].cpu.step(); pair[1].cpu.step();
    assertSame(pair[0].cpu, pair[1].cpu, 'reentry step ' + i);
  }
  ok(pair[1].cpu.d[0] === 9, 'reentry inner result');
}

/* run() の予算付き/なし */
{
  const pair = setupPair([0x60FE]); // bra self
  const nJ = pair[0].cpu.run(100000);
  const nW = pair[1].cpu.run(100000);
  ok(nJ === nW && nW === 100000, 'run count');
  assertSame(pair[0].cpu, pair[1].cpu, 'run state');
  const pair2 = setupPair([0x60FE]);
  const mJ = pair2[0].cpu.run(10000000, 5);
  const mW = pair2[1].cpu.run(10000000, 5);
  ok(mJ > 0 && mW > 0, 'budget run progresses');
}

/* stopRequested / stopOnSuspended（チャンク実行の停止条件） */
{
  const pair = setupPair([0xA100, 0x7001, 0x7002, 0x4E72]);
  pair.forEach(({ cpu }) => {
    cpu.syscall = (id, c) => { c.stopRequested = true; };
  });
  const nJ = pair[0].cpu.run(100);
  const nW = pair[1].cpu.run(100);
  ok(nJ === 1 && nW === 1, 'stopRequested breaks run');
  assertSame(pair[0].cpu, pair[1].cpu, 'stopRequested state');
  /* 停止要求はrunが消費し、次のrunは通常どおり進む */
  pair.forEach(({ cpu }) => { cpu.syscall = () => {}; });
  ok(pair[0].cpu.run(100) === 3 && pair[1].cpu.run(100) === 3,
    'stopRequested consumed by run');
  assertSame(pair[0].cpu, pair[1].cpu, 'after stopRequested state');

  const pair2 = setupPair([0x7001, 0x7002, 0x4E72]);
  pair2.forEach(({ cpu }) => {
    cpu.syscall = () => {};
    cpu.w16(0x1000, 0xA100);
    const orig = cpu.syscall;
    cpu.syscall = (id, c) => { orig(id, c); c.suspended = true; };
    cpu.stopOnSuspended = true;
  });
  const mJ = pair2[0].cpu.run(100);
  const mW = pair2[1].cpu.run(100);
  ok(mJ === 1 && mW === 1, 'stopOnSuspended breaks run');
  assertSame(pair2[0].cpu, pair2[1].cpu, 'stopOnSuspended state');
}

/* createCPU68K の選択（既定=wasm、js明示指定のみjs） */
{
  const def = createCPU68K();
  ok(def.cpuKind === 'wasm' && def instanceof CPU68KWasm,
    'default selects wasm');
  globalThis.PARMOS_CPU = 'wasm';
  try {
    const wasm = createCPU68K();
    ok(wasm.cpuKind === 'wasm', 'wasm when explicitly requested');
  } finally {
    delete globalThis.PARMOS_CPU;
  }
  globalThis.PARMOS_CPU = 'js';
  try {
    const js = createCPU68K();
    ok(js.cpuKind === 'js' && js instanceof CPU68K, 'js forced');
  } finally {
    delete globalThis.PARMOS_CPU;
  }
}

/* ---- ランダム命令ファズ ---- */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 0x100000000;
  };
}
for (let trial = 0; trial < 60; trial++) {
  const rand = rng(0x630000 + trial);
  const words = [];
  for (let i = 0; i < 512; i++)
    words.push(Math.floor(rand() * 0x10000));
  const regs = [];
  for (let i = 0; i < 16; i++)
    regs.push(Math.floor(rand() * 0x100000000) | 0);
  const memSeed = [];
  for (let i = 0; i < 4096; i++)
    memSeed.push(Math.floor(rand() * 256));
  const pair = setupPair(words, {
    setup(cpu) {
      for (let i = 0; i < 8; i++) {
        cpu.d[i] = regs[i];
        if (i < 7) cpu.a[i] = regs[8 + i] & 0xFFFFF;
      }
      cpu.mem.set(memSeed, 0x8000);
      cpu.sr = 0x2700 | Math.floor(rand() * 32);
    },
  });
  /* setup内のrand消費は両版で同じ列になるよう、srは固定し直す */
  pair[0].cpu.sr = pair[1].cpu.sr = 0x2700 | (trial & 31);
  for (let i = 0; i < 300; i++) {
    pair[0].cpu.step(); pair[1].cpu.step();
    /* レジスタ等は毎ステップ、16MiBメモリ全体のハッシュは
     * 50ステップごと＋終了時に突き合わせる（時間短縮）。 */
    if (i % 50 === 49 || pair[0].cpu.halted) {
      assertSame(pair[0].cpu, pair[1].cpu,
        'fuzz trial ' + trial + ' step ' + i);
    } else {
      const a = snapshot(pair[0].cpu, false);
      const b = snapshot(pair[1].cpu, false);
      checks++;
      assert.deepStrictEqual(b, a,
        'fuzz trial ' + trial + ' step ' + i);
    }
    if (pair[0].cpu.halted) break;
  }
  assert.deepStrictEqual(pair[1].log, pair[0].log,
    'fuzz syscall log trial ' + trial);
  checks++;
}

console.log('todo630-wasm-cpu: ALL PASS (' + checks + ' checks)');
