'use strict';
/* Internal 329 batch: ToDo 479/481 fonts (source-level), 480
 * underline vs glyph ink priority, residuals 375/377/379/382/
 * 386/387 and deep 381/385. */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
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
const fourcc = (s) => [...s].reduce((a, c) => ((a << 8) | c.charCodeAt(0)) >>> 0, 0);
const root = path.join(__dirname, '..');
const src = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// 480: solid-underline field, descender ink wins over the rule,
// and the rule survives in the gaps (not erased by glyph cells).
{
  const { palm } = makeOs();
  const o = {
    bounds: { x: 10, y: 10, w: 60, h: 11 }, attr: 0x80, // solidUnderline
    font: 0, fieldText: 'g', insPt: 0, selFirst: 0, selLast: 0,
    form: null, scrollPos: 0,
  };
  palm._fldDraw(o);
  const t = palm.drawTarget;
  const val = (x, y) => palm._getVal(t, x, y);
  // underline row = y+10; find a glyph-ink pixel on it by drawing
  // the same text without underline in a second instance.
  const o2 = makeOs();
  const plain = { ...o, attr: 0 };
  o2.palm._fldDraw(plain);
  let inkX = -1;
  for (let x = 10; x < 20; x++) {
    if (o2.palm._getVal(o2.palm.drawTarget, x, 20) !==
        o2.palm._getVal(o2.palm.drawTarget, 60, 20)) { inkX = x; break; }
  }
  check('480: descender ink exists on underline row', inkX >= 0, 'x=' + inkX);
  check('480: glyph ink wins over underline',
    val(inkX, 20) === o2.palm._getVal(o2.palm.drawTarget, inkX, 20),
    val(inkX, 20) + ' vs plain ' + o2.palm._getVal(o2.palm.drawTarget, inkX, 20));
  check('480: underline survives in gaps',
    val(50, 20) !== val(50, 19), val(50, 20) + ' vs bg ' + val(50, 19));
  check('480: table text cells use ink-only draw',
    src('parmos.js').includes('_drawTextInk(b.x, y0 + li * clh'));
}

// 375: MemHandleNew / MemChunkNew movable share _newHandleBlock;
// owner + storage semantics preserved.
{
  const { cpu, palm, call } = makeOs();
  const h = call(0xA01E, () => cpu.w32(SP, 32)); // MemHandleNew
  check('375: MemHandleNew handle resolves',
    h !== 0 && !!palm.heap.blockForCell(h));
  const mc = call(0xA011, () => { // MemChunkNew heap1 movable owner 7
    cpu.w16(SP, 1); cpu.w32(SP + 2, 24); cpu.w16(SP + 6, 7);
  });
  const blk = palm.heap.blockForCell(mc);
  check('375: MemChunkNew movable is a handle', !!blk && blk.cell === mc);
  check('375: MemChunkNew owner/storage kept',
    !!blk && blk.owner === 7 && blk.storage === true,
    blk && (blk.owner + '/' + blk.storage));
  const nm = call(0xA011, () => { // NonMovable owner 0
    cpu.w16(SP, 0); cpu.w32(SP + 2, 24); cpu.w16(SP + 6, 0x0200);
  });
  check('375: MemChunkNew NonMovable is a chunk pointer',
    nm !== 0 && !palm.heap.blockForCell(nm)?.cell);
  check('375: cell creation only in _newHandleBlock/registerExternal',
    (src('parmos.js').match(/\.newCell\(\)/g) || []).length === 2);
}

// 377: no direct eventQueue access outside the helper block.
// The helper block is located by its defining markers, not fixed
// line numbers: additions elsewhere in parmos.js (ToDo 569-592
// etc.) shifted the block past the old hard-coded range and made
// the helpers' own accesses look like violations (Dudes degrade
// rerun 2026-12-25, FAIL 377). Accesses inside the block are the
// helpers themselves; anything outside is a real direct access.
{
  const lines = src('parmos.js').split('\n');
  const helperStart = lines.findIndex(l => /^\s*_queueEvent\(eType, o\)/.test(l));
  const helperEnd = lines.findIndex((l, i) =>
    i > helperStart && /^\s*_writeEvent\(addr, bytes\)/.test(l));
  check('377: helper block markers found',
    helperStart >= 0 && helperEnd > helperStart,
    helperStart + '..' + helperEnd);
  const outside = lines.filter((l, i) =>
    /eventQueue\./.test(l) && (i < helperStart || i >= helperEnd));
  check('377: queue access only via helpers', outside.length === 0,
    outside.join(' | '));
  const { cpu, palm, call } = makeOs();
  // EvtAddUniqueEventToQueue replace-in-place + EvtFlushKeyQueue
  const evP = 0x2D0000;
  cpu.w16(evP, 4); cpu.w16(evP + 8, 65); // keyDown 'A'
  call(0xA2F6, () => { cpu.w32(SP, evP); cpu.w32(SP + 4, 9); cpu.w8(SP + 8, 1); });
  cpu.w16(evP + 8, 66);
  call(0xA2F6, () => { cpu.w32(SP, evP); cpu.w32(SP + 4, 9); cpu.w8(SP + 8, 1); });
  check('377: unique event replaced, not duplicated',
    palm._eventQueueLength() === 1);
  call(0xA12C); // EvtFlushKeyQueue
  check('377: flush key queue', palm._eventQueueLength() === 0);
}

// 379: no sysPrefs mirror object; image canonical.
{
  const { palm } = makeOs();
  palm.sysPrefsBytes();
  check('379: mirror object gone', palm.sysPrefs === undefined);
  check('379: no this.sysPrefs reads in source',
    !/this\.sysPrefs[^B]/.test(src('parmos.js')));
}

// 382: 'Parm' host features read-only for guests, not enumerated,
// not carried in exportFeatures.
{
  const { cpu, palm, call } = makeOs();
  palm.setFeatureValue(fourcc('Parm'), 1, 1234);
  const vP = 0x2D0000;
  const gerr = call(0xA27B, () => {
    cpu.w32(SP, fourcc('Parm')); cpu.w16(SP + 4, 1); cpu.w32(SP + 6, vP);
  });
  check('382: guest can read Parm feature',
    gerr === 0 && cpu.r32(vP) === 1234);
  const serr = call(0xA27C, () => { // FtrSet Parm/1
    cpu.w32(SP, fourcc('Parm')); cpu.w16(SP + 4, 1); cpu.w32(SP + 6, 999);
  });
  check('382: guest FtrSet on Parm refused', serr === 0x0C01,
    serr.toString(16));
  check('382: value unchanged', palm.getFeatureValue(fourcc('Parm'), 1) === 1234);
  const uerr = call(0xA27A, () => {
    cpu.w32(SP, fourcc('Parm')); cpu.w16(SP + 4, 1);
  });
  check('382: guest FtrUnregister on Parm refused', uerr === 0x0C01);
  palm.setFeatureValue(fourcc('test'), 5, 77);
  let seenParm = false, seenTest = false;
  for (let i = 0; ; i++) { // FtrGetByIndex RAM table
    const cP = 0x2D0100, nP = 0x2D0104, valP = 0x2D0108;
    const e = call(0xA27D, () => {
      cpu.w16(SP, i); cpu.w8(SP + 2, 0);
      cpu.w32(SP + 4, cP); cpu.w32(SP + 8, nP); cpu.w32(SP + 12, valP);
    });
    if (e !== 0) break;
    if (cpu.r32(cP) === fourcc('Parm')) seenParm = true;
    if (cpu.r32(cP) === fourcc('test')) seenTest = true;
  }
  check('382: RAM enumeration excludes Parm, keeps apps',
    !seenParm && seenTest);
  const exp = palm.exportFeatures();
  check('382: exportFeatures drops Parm host values',
    !exp.values.some(v => v.key.startsWith(fourcc('Parm') + '/')));
}

// 381 deep: FtrPtrFree does not revive a shadowed built-in;
// importFeatures failure drops stale pointer.
{
  const { cpu, palm, call } = makeOs();
  const outP = 0x2D0000, vP = 0x2D0100;
  const e1 = call(0xA35A, () => { // FtrPtrNew psys/1 (built-in ROM version)
    cpu.w32(SP, fourcc('psys')); cpu.w16(SP + 4, 1);
    cpu.w32(SP + 6, 16); cpu.w32(SP + 10, outP);
  });
  check('381: FtrPtrNew over built-in ok', e1 === 0);
  const e2 = call(0xA35B, () => { // FtrPtrFree psys/1
    cpu.w32(SP, fourcc('psys')); cpu.w16(SP + 4, 1);
  });
  const gerr = call(0xA27B, () => {
    cpu.w32(SP, fourcc('psys')); cpu.w16(SP + 4, 1); cpu.w32(SP + 6, vP);
  });
  check('381: built-in does not revive after FtrPtrFree',
    e2 === 0 && gerr === 0x0C02, gerr.toString(16));
  const o2 = makeOs();
  o2.palm.importFeatures({
    values: [{ key: fourcc('test') + '/9', value: 0x12345678 }],
    deleted: [],
    ptrs: [{ key: fourcc('test') + '/9', size: 0x10000000, bytes: [] }],
  });
  check('381: import alloc failure drops stale pointer',
    o2.palm.getFeatureValue(fourcc('test'), 9) === undefined);
}

// 385 deep: destructive read consumes; temporary stream handling.
{
  const { cpu, palm, call, writeStr } = makeOs();
  const nameP = writeStr(0x2D0000, 'DestrDB');
  const errP = 0x2D0100;
  const hand = call(0xA332, () => { // FileOpen readWrite
    cpu.w16(SP, 0); cpu.w32(SP + 2, nameP);
    cpu.w32(SP + 6, 0); cpu.w32(SP + 10, 0);
    cpu.w32(SP + 14, 0x40000000); cpu.w32(SP + 18, errP);
  });
  const dataP = writeStr(0x2D0200, 'ABCDEFGHIJ');
  call(0xA336, () => { // FileWrite 10 bytes
    cpu.w32(SP, hand); cpu.w32(SP + 4, dataP);
    cpu.w32(SP + 8, 1); cpu.w32(SP + 12, 10); cpu.w32(SP + 16, errP);
  });
  call(0xA337, () => { // FileSeek start
    cpu.w32(SP, hand); cpu.w32(SP + 4, 0); cpu.w16(SP + 8, 1);
  });
  call(0xA33A, () => { // FileControl destructiveReadMode
    cpu.w16(SP, 1); cpu.w32(SP + 2, hand);
    cpu.w32(SP + 6, 0); cpu.w32(SP + 10, 0);
  });
  const bufP = 0x2D0300;
  const n1 = call(0xA335, () => { // FileReadLow 4 bytes
    cpu.w32(SP, hand); cpu.w32(SP + 4, bufP); cpu.w32(SP + 8, 0);
    cpu.w8(SP + 12, 0); cpu.w32(SP + 14, 1); cpu.w32(SP + 18, 4);
    cpu.w32(SP + 22, errP);
  });
  const s1 = String.fromCharCode(...cpu.mem.slice(bufP, bufP + 4));
  const sizeP = 0x2D0400;
  const pos = call(0xA338, () => { // FileTell
    cpu.w32(SP, hand); cpu.w32(SP + 4, sizeP); cpu.w32(SP + 8, errP);
  });
  check('385: destructive read returns head, shrinks stream, pos stays',
    n1 === 4 && s1 === 'ABCD' && cpu.r32(sizeP) === 6 && pos === 0,
    s1 + ' size=' + cpu.r32(sizeP) + ' pos=' + pos);
  const n2 = call(0xA335, () => {
    cpu.w32(SP, hand); cpu.w32(SP + 4, bufP); cpu.w32(SP + 8, 0);
    cpu.w8(SP + 12, 0); cpu.w32(SP + 14, 1); cpu.w32(SP + 18, 6);
    cpu.w32(SP + 22, errP);
  });
  const s2 = String.fromCharCode(...cpu.mem.slice(bufP, bufP + 6));
  check('385: next destructive read continues', n2 === 6 && s2 === 'EFGHIJ', s2);
  call(0xA333, () => cpu.w32(SP, hand)); // FileClose

  // temporary + leaveOpen still dies at session end; snapshot
  // import does not resurrect a 'temp' database.
  const tnameP = writeStr(0x2D0500, 'TempDB');
  const thand = call(0xA332, () => {
    cpu.w16(SP, 0); cpu.w32(SP + 2, tnameP);
    cpu.w32(SP + 6, 0); cpu.w32(SP + 10, 0);
    cpu.w32(SP + 14, 0x40000000 | 0x08000000 | 0x01000000); // RW|leaveOpen|temporary
    cpu.w32(SP + 18, errP);
  });
  check('385: temporary leaveOpen stream opens', thand !== 0);
  palm._closeFileStreamsForReset();
  check('385: temporary stream deleted at session end despite leaveOpen',
    !palm.databases.some(d => d.name === 'TempDB'));
  const o3 = makeOs();
  o3.palm.importDataDbs({ v: 1, dbs: [{
    name: 'TempDB', type: 'temp', creator: 'test', resourceDb: false,
    records: [{ attr: 0, uniqueID: 1, data: Buffer.from('xy').toString('base64') }],
  }], prefs: {} });
  check('385: snapshot import does not resurrect temp stream DB',
    !o3.palm.databases.some(d => d.name === 'TempDB'));
}

// 386/387 source-level pins (registry lives in the page IIFE).
{
  const tpl = src('template.html');
  check('386: launch registry is a stack per type+creator',
    tpl.includes('bytesByTypeCreator[key]') && tpl.includes('stack.pop()'));
  check('386: panl never falls back to appl',
    tpl.includes("a 'panl' request must NEVER fall back"));
  check('387: page base64 duplicates removed',
    !/function bytesToB64/.test(tpl) && !/function b64ToBytes/.test(tpl));
  check('387: prcloader segment size constant',
    src('prcloader.js').includes('APP_SEG_SIZE'));
  check('387: build placeholder table',
    src('build.js').includes('PLACEHOLDERS'));
  check('387: widget.html old copy removed',
    !fs.existsSync(path.join(root, 'widget.html')));
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
