'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* Re-audit batch ToDos 419-433 + 474/475/476 + Exchange residuals
 * (internal 327), incl. the 326 degrade fix: a lone 0x85 is the
 * 1-byte Palm Latin ellipsis ("..." in the user-edited font) even
 * in Japanese mode (user decision 2026-12-20); only 0x85+trail is
 * an SJIS pair. ClockHack settings have their own test
 * (todo476-clockhack-settings-test.js). */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000;
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  const call = (trap, setup) => {
    cpu.a[7] = SP;
    for (let i = 0; i < 256; i++) cpu.w8(SP + i, 0);
    if (setup) setup();
    palm.traps[trap](palm);
    return cpu.d[0] >>> 0;
  };
  const writeStr = (addr, s) => {
    for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i) & 0xFF);
    cpu.w8(addr + s.length, 0);
    return addr;
  };
  return { cpu, palm, call, writeStr };
}

// ---- 326 degrade: lone 0x85 is 1-byte ellipsis ----
{
  const { palm } = makeOs();
  const f = palm._font ? palm._font(0) : null;
  const font = f || palm.fonts?.[0];
  // _textWidth / _truncToWidth take a font object; get via parmFont
  // equivalent: current font accessor used by traps.
  const cur = palm._curFont ? palm._curFont() : font;
  check('0x85: text width is the narrow ellipsis, not full-width',
    palm._textWidth('\x85', cur) < 12, palm._textWidth('\x85', cur));
  check('0x85: truncation keeps the ellipsis whole',
    palm._truncToWidth('abcdefghij', 30, cur, true).endsWith('\x85'),
    JSON.stringify(palm._truncToWidth('abcdefghij', 30, cur, true)));
  check('0x85: fit consumes a trailing lone 0x85',
    palm._fitWidth('ab\x85', 100, cur, palm._jpSet(cur)).n === 3);
}

// ---- 419/420/421/433: trap identity + names ----
{
  const { palm, call, writeStr, cpu } = makeOs();
  check('419: $A217 is WinFillLine', trapName(0xA217) === 'WinFillLine');
  check('420: $A10B is ClipboardCheckIfItemExist',
    trapName(0xA10B) === 'ClipboardCheckIfItemExist');
  const ks = Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function');
  check('421: trap count matches source definitions, every implemented trap named',
    ks.length === EXPECTED_TRAP_COUNT && ks.every(k => trapName(+k)), ks.length);
  // Clipboard: empty -> false; add -> true; append grows.
  check('420: no item initially', call(0xA10B, () => cpu.w16(SP, 0)) === 0);
  writeStr(0x2D0000, 'hello');
  call(0xA10A, () => { cpu.w16(SP, 0); cpu.w32(SP + 2, 0x2D0000); cpu.w16(SP + 6, 5); });
  check('420: item exists after add', call(0xA10B, () => cpu.w16(SP, 0)) !== 0);
  writeStr(0x2D0100, '!!');
  call(0xA370, () => { cpu.w16(SP, 0); cpu.w32(SP + 2, 0x2D0100); cpu.w16(SP + 6, 2); });
  const lenP = 0x2D0200;
  const ptr = call(0xA10C, () => { cpu.w16(SP, 0); cpu.w32(SP + 2, lenP); });
  check('433: ClipboardAppendItem appends',
    cpu.r16(lenP) === 7 && ptr !== 0, cpu.r16(lenP));
}

// ---- 422: File Stream write/seek/tell/truncate/control/close/delete ----
{
  const { cpu, call, writeStr } = makeOs();
  writeStr(0x2D0000, 'BatchStream');
  const errP = 0x2D0300;
  const hand = call(0xA332, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, 0x2D0000);
    cpu.w32(SP + 14, 0x40000000); cpu.w32(SP + 18, errP); // readWrite
  });
  check('422: FileOpen creates stream', hand !== 0 && cpu.r16(errP) === 0, hand);
  writeStr(0x2D0100, '0123456789');
  const wrote = call(0xA336, () => {
    cpu.w32(SP, hand); cpu.w32(SP + 4, 0x2D0100);
    cpu.w32(SP + 8, 1); cpu.w32(SP + 12, 10); cpu.w32(SP + 16, errP);
  });
  check('422: FileWrite writes 10 objects', wrote === 10 && cpu.r16(errP) === 0, wrote);
  const sizeP = 0x2D0310;
  let pos = call(0xA338, () => { cpu.w32(SP, hand); cpu.w32(SP + 4, sizeP); cpu.w32(SP + 8, errP); });
  check('422: FileTell pos/size', pos === 10 && cpu.r32(sizeP) === 10, pos + '/' + cpu.r32(sizeP));
  check('422: FileSeek to start', call(0xA337, () => {
    cpu.w32(SP, hand); cpu.w32(SP + 4, 0); cpu.w16(SP + 8, 1);
  }) === 0);
  check('422: FileTruncate to 4', call(0xA339, () => {
    cpu.w32(SP, hand); cpu.w32(SP + 4, 4);
  }) === 0);
  pos = call(0xA338, () => { cpu.w32(SP, hand); cpu.w32(SP + 4, sizeP); cpu.w32(SP + 8, errP); });
  check('422: size after truncate', cpu.r32(sizeP) === 4, cpu.r32(sizeP));
  const valP = 0x2D0320;
  check('422: FileControl GetCreated', call(0xA33A, () => {
    cpu.w16(SP, 6); cpu.w32(SP + 2, hand); cpu.w32(SP + 6, valP); cpu.w32(SP + 10, 0);
  }) === 0 && cpu.r8(valP) === 1);
  check('422: FileClose', call(0xA333, () => cpu.w32(SP, hand)) === 0);
  check('422: FileDelete', call(0xA334, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, 0x2D0000);
  }) === 0);
  check('422: FileDelete missing -> fileErrNotFound',
    call(0xA334, () => { cpu.w16(SP, 0); cpu.w32(SP + 2, 0x2D0000); }) !== 0);
}

// ---- 423: hard-button creator / beamReceive persist via prefs ----
{
  const { cpu, palm, call } = makeOs();
  const get = (choice) => call(0xA2D1, () => cpu.w8(SP, choice)) | 0;
  const set = (choice, v) => call(0xA2D2, () => { cpu.w8(SP, choice); cpu.w32(SP + 2, v >>> 0); });
  check('423: hard1 default creator is date', get(20) === 0x64617465, get(20).toString(16));
  set(20, 0x6D656D6F); // 'memo'
  check('423: hard1 creator round-trips', get(20) === 0x6D656D6F);
  set(33, 0); // beamReceive off
  check('423: beamReceive round-trips', get(33) === 0);
  const img = palm.getSysPrefsBytes ? palm.getSysPrefsBytes() : null;
  if (img) {
    const o2 = makeOs();
    o2.palm.setSysPrefsBytes(img);
    const g2 = o2.call(0xA2D1, () => o2.cpu.w8(SP, 20)) | 0;
    check('423: creator survives sysPrefs image round-trip', g2 === 0x6D656D6F, g2.toString(16));
  }
}

// ---- 424: volume sync, clamp 0..64 ----
{
  const { cpu, call } = makeOs();
  // SndSetDefaultVolume(alarmAmpP, sysAmpP, masterAmpP) pointers
  const vp = 0x2D0600;
  cpu.w16(vp, 200);
  call(0xA231, () => { cpu.w32(SP, vp); cpu.w32(SP + 4, 0); cpu.w32(SP + 8, 0); });
  cpu.w16(vp, 0);
  call(0xA232, () => { cpu.w32(SP, vp); cpu.w32(SP + 4, 0); cpu.w32(SP + 8, 0); });
  check('424: volume clamps to 64', cpu.r16(vp) === 64, cpu.r16(vp));
  cpu.w16(vp, 30);
  call(0xA231, () => { cpu.w32(SP, vp); cpu.w32(SP + 4, 0); cpu.w32(SP + 8, 0); });
  cpu.w16(vp, 0);
  call(0xA232, () => { cpu.w32(SP, vp); cpu.w32(SP + 4, 0); cpu.w32(SP + 8, 0); });
  check('424: volume round-trips', cpu.r16(vp) === 30, cpu.r16(vp));
}

// ---- 425: TimSetSeconds session delta ----
{
  const { cpu, palm, call } = makeOs();
  const before = palm._palmNowSecs();
  call(0xA0F6, () => cpu.w32(SP, (before + 3600) >>> 0));
  const after = palm._palmNowSecs();
  check('425: TimSetSeconds shifts device clock ~+1h',
    Math.abs(after - before - 3600) <= 2, after - before);
  palm.resetAppSession();
  check('425: delta cleared on session reset',
    Math.abs(palm._palmNowSecs() - before) <= 2);
}

// ---- 426: SysBatteryInfo set/get + V20 ----
{
  const { cpu, call } = makeOs();
  // SysBatteryInfo(set, warnP, critP, maxTicksP, kindP, pluggedInP, percentP)
  const w = 0x2D0400;
  cpu.w16(w, 340); cpu.w16(w + 4, 320); cpu.w16(w + 8, 100); cpu.w16(w + 12, 2);
  call(0xA324, () => {
    cpu.w8(SP, 1); cpu.w32(SP + 2, w); cpu.w32(SP + 6, w + 4);
    cpu.w32(SP + 10, w + 8); cpu.w32(SP + 14, w + 12);
    cpu.w32(SP + 18, 0); cpu.w32(SP + 22, 0);
  });
  cpu.w16(w, 0); cpu.w16(w + 4, 0);
  call(0xA324, () => {
    cpu.w8(SP, 0); cpu.w32(SP + 2, w); cpu.w32(SP + 6, w + 4);
    cpu.w32(SP + 10, w + 8); cpu.w32(SP + 14, w + 12);
    cpu.w32(SP + 18, w + 16); cpu.w32(SP + 22, w + 20);
  });
  check('426: battery warn/crit round-trip',
    cpu.r16(w) === 340 && cpu.r16(w + 4) === 320,
    cpu.r16(w) + '/' + cpu.r16(w + 4));
  check('426: SysBatteryInfoV20 implemented', trapName(0xA0B6) === 'SysBatteryInfoV20');
}

// ---- 427: Notify priority / duplicate / not-found ----
{
  const { cpu, call } = makeOs();
  const reg = (prio, cb) => call(0xA353, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, 0x1234); cpu.w32(SP + 6, 0x6E6F7466);
    cpu.w32(SP + 10, cb); cpu.w8(SP + 14, prio); cpu.w32(SP + 16, 0);
  }) & 0xFFFF;
  check('427: register ok', reg(0, 0x1000) === 0);
  check('427: idempotent re-register ok', reg(0, 0x1000) === 0);
  check('427: duplicate with other callback -> 0x0511', reg(0, 0x2000) === 0x0511);
  check('427: other priority registers separately', reg(1, 0x2000) === 0);
  const unreg = (prio) => call(0xA354, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, 0x1234); cpu.w32(SP + 6, 0x6E6F7466);
    cpu.w8(SP + 10, prio);
  }) & 0xFFFF;
  check('427: unregister wrong priority -> 0x0510', unreg(5) === 0x0510);
  check('427: unregister matching priority ok', unreg(0) === 0);
}

// ---- 430: no retErr(0x..) literals left in parmos.js ----
{
  const src = fs.readFileSync(path.join(__dirname, '../parmos.js'), 'utf8');
  check('430: no retErr(0x..) literals', !/retErr\(0x/.test(src));
}

// ---- Exchange residuals: validation, flags UInt16, normalization ----
{
  const { cpu, palm, call, writeStr } = makeOs();
  writeStr(0x2D0000, '.TXT');
  const bad = call(0xA30F, () => {
    cpu.w32(SP, 0); cpu.w16(SP + 4, 0xFFFD); cpu.w32(SP + 6, 0x2D0000);
  }) & 0xFFFF;
  check('Exg: creator 0 -> exgErrBadParam', bad !== 0, bad.toString(16));
  const ok = call(0xA3FF, () => {
    cpu.w32(SP, 0x74657374); cpu.w16(SP + 4, 0xFFFD);
    cpu.w32(SP + 6, 0x2D0000); cpu.w32(SP + 10, 0);
    cpu.w16(SP + 14, 0x0001); cpu.w16(SP + 16, 0xFFFF); // flags UInt16; garbage after
  }) & 0xFFFF;
  check('Exg: register .TXT ok', ok === 0, ok.toString(16));
  const apps = palm._exgRegisteredApps ? palm._exgRegisteredApps(0xFFFD, 'txt') : [];
  check('Exg: .TXT normalized, found as txt',
    apps.some(a => a.creatorID === 0x74657374), JSON.stringify(apps));
}

// ---- 474: LocalStorage 4 MiB model ----
{
  const { cpu, palm, call } = makeOs();
  palm.hostStorageFreeBytes = 1000000;
  const size = call(0xA00C, () => cpu.w16(SP, 1));
  check('474: MemHeapSize(1) = 4 MiB', size === 0x400000, size.toString(16));
  const fp = 0x2D0500, mp = 0x2D0504;
  call(0xA00B, () => { cpu.w16(SP, 1); cpu.w32(SP + 2, fp); cpu.w32(SP + 6, mp); });
  check('474: MemHeapFreeBytes = host residual',
    cpu.r32(fp) === 1000000 && cpu.r32(mp) === 1000000, cpu.r32(fp));
  palm.hostStorageFreeBytes = null;
  call(0xA00B, () => { cpu.w16(SP, 1); cpu.w32(SP + 2, fp); cpu.w32(SP + 6, mp); });
  check('474: unseeded residual = full capacity', cpu.r32(fp) === 0x400000);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
