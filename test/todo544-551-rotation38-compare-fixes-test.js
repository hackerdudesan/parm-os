'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDos 544-551: 2026-12-24 rotation38 comparison-test fixes.
 * 544 EvtEnqueuePenPoint, 545 EvtDequeuePenStrokeInfo (+ companion
 * EvtDequeuePenPoint), 546 GrfProcessStroke (AnimateMe!),
 * 547 FntDefineFont owTLoc relative to its own field (Scrabble,
 * SC-123PU), 548 WinPaintBitmap WinDrawOperation bitwise combine
 * (ChessGenius), 549 list resource currentItem/topItem initial
 * selection (Better Find), 550 scroll-bar resource value/min/max/
 * pageSize (Hex Mine), 551 FntWordWrap exact-fit word before an
 * overflowing break space stays on the line (Hex Mine). SDK prototypes checked in ~/workspace/
 * sdk-ref (SysEvtMgr.h, Graffiti.h, Font.h, Window.h). */
const { CPU68K, FB_ADDR } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  return { cpu, palm };
}
const px = (cpu, x, y) => cpu.mem[FB_ADDR + y * 160 + x];
const SP = 0x2F0000;
function call(cpu, palm, trap, args) {
  cpu.a[7] = SP;
  args.forEach((v, i) => cpu.w32(SP + 4 * i, v >>> 0));
  palm.traps[trap](palm);
  return cpu.d[0] & 0xFFFF;
}

{ // 544-546 pen queue + Graffiti stroke
  const { cpu, palm } = makeOs();
  const PT = 0x2D0000, ST = 0x2D0010, EN = 0x2D0020, RP = 0x2D0030;
  const pt = (x, y) => { cpu.w16(PT, x & 0xFFFF); cpu.w16(PT + 2, y & 0xFFFF); };
  check('545 empty stroke info is evtErrQueueEmpty',
    call(cpu, palm, 0xA127, [ST, EN]) === 0x0703);
  check('544 null point is evtErrParamErr',
    call(cpu, palm, 0xA126, [0]) === 0x0701);
  pt(10, 20); check('544 enqueue start', call(cpu, palm, 0xA126, [PT]) === 0);
  pt(30, 40); call(cpu, palm, 0xA126, [PT]);
  pt(-1, -1); call(cpu, palm, 0xA126, [PT]);
  pt(1, 2); call(cpu, palm, 0xA126, [PT]);
  check('545 stroke info ok', call(cpu, palm, 0xA127, [ST, EN]) === 0);
  check('545 start point', cpu.r16(ST) === 10 && cpu.r16(ST + 2) === 20);
  check('545 end point is last before pen-up',
    cpu.r16(EN) === 30 && cpu.r16(EN + 2) === 40);
  check('545 info does not consume', palm._penPoints.length === 4);
  check('545 dequeue point', call(cpu, palm, 0xA128, [RP]) === 0 &&
    cpu.r16(RP) === 10 && palm._penPoints.length === 3);
  check('546 GrfProcessStroke no glyph table',
    call(cpu, palm, 0xA292, [ST, EN, 0]) === 0x1003);
  check('546 stroke consumed, next stroke kept',
    palm._penPoints.length === 1 && palm._penPoints[0].x === 1);
  check('546 null is grfErrBadParam',
    call(cpu, palm, 0xA292, [0, EN, 0]) === 0x1001);
  call(cpu, palm, 0xA125, []); // EvtFlushPenQueue
  check('544 flush clears point queue', palm._penPoints.length === 0);
  pt(5, 5); call(cpu, palm, 0xA126, [PT]);
  pt(-1, -1); call(cpu, palm, 0xA126, [PT]);
  pt(6, 6); call(cpu, palm, 0xA126, [PT]);
  call(cpu, palm, 0xA129, []); // EvtFlushNextPenStroke
  check('544 flush-next drops one stroke',
    palm._penPoints.length === 1 && palm._penPoints[0].x === 6);
  for (let i = 0; i < 200; i++) { pt(i, i); call(cpu, palm, 0xA126, [PT]); }
  check('544 queue full at 128 points', palm._penPoints.length === 128 &&
    call(cpu, palm, 0xA126, [PT]) === 0x0702);
}

{ // 547 FntDefineFont with real (relative) owTLoc
  const { cpu, palm } = makeOs();
  const A = 0x2D1000, W = (o, v) => cpu.w16(A + o, v & 0xFFFF);
  W(0, 0x9000); W(2, 65); W(4, 67); W(6, 8); W(8, 0); W(10, 0);
  W(12, 8); W(14, 5); W(16, 28 - 8); W(18, 5); W(20, 0); W(22, 0);
  W(24, 2);
  cpu.w16(A + 26, 0xF800);
  [0, 5, 10, 15, 19].forEach((v, i) => cpu.w16(A + 46 + 2 * i, v));
  [6, 7, 8, 5, -1].forEach((v, i) => {
    cpu.w8(A + 56 + 2 * i, 0); cpu.w8(A + 56 + 2 * i + 1, v & 0xFF);
  });
  cpu.a[7] = SP; cpu.w16(SP, 0x8000); cpu.w32(SP + 2, A);
  palm.traps[0xA321](palm);
  check('547 relative owTLoc font accepted', (cpu.d[0] & 0xFFFF) === 0,
    (cpu.d[0] & 0xFFFF).toString(16));
  check('547 widths read from tiled table',
    palm.customFonts.get(0x80).widths[0] === 6 &&
    palm.customFonts.get(0x80).widths[2] === 8);
  W(16, 99);
  cpu.a[7] = SP; cpu.w16(SP, 0x8100); cpu.w32(SP + 2, A);
  palm.traps[0xA321](palm);
  check('547 bogus owTLoc still rejected', (cpu.d[0] & 0xFFFF) !== 0);
}

{ // 548 WinPaintBitmap mask+overlay (ChessGenius piece composite)
  const { cpu, palm } = makeOs();
  const B = 0x2D2000;
  cpu.w16(B, 2); cpu.w16(B + 2, 1); cpu.w16(B + 4, 2); cpu.w16(B + 6, 0);
  cpu.w8(B + 8, 1); cpu.w8(B + 9, 1);
  cpu.w8(B + 16, 0x80); // ink, paper
  for (let x = 0; x < 4; x++) cpu.mem[FB_ADDR + 10 * 160 + x] = 84;
  palm.foreColor = 255; palm.backColor = 0;
  palm.drawMode = 2; // winMask: D & ~S (S=255 ink, 0 paper)
  cpu.a[7] = SP; cpu.w32(SP, B); cpu.w16(SP + 4, 0); cpu.w16(SP + 6, 10);
  palm.traps[0xA380](palm);
  check('548 winMask clears ink, keeps paper ground',
    px(cpu, 0, 10) === 0 && px(cpu, 1, 10) === 84,
    px(cpu, 0, 10) + ',' + px(cpu, 1, 10));
  palm.drawMode = 4; // winOverlay: D | S
  cpu.a[7] = SP; cpu.w32(SP, B); cpu.w16(SP + 4, 0); cpu.w16(SP + 6, 10);
  palm.traps[0xA380](palm);
  check('548 winOverlay paints ink, keeps paper ground',
    px(cpu, 0, 10) === 255 && px(cpu, 1, 10) === 84);
  palm.drawMode = 2; // WinDrawBitmap ignores draw mode (opaque)
  cpu.a[7] = SP; cpu.w32(SP, B); cpu.w16(SP + 4, 2); cpu.w16(SP + 6, 10);
  palm.traps[0xA226](palm);
  check('548 WinDrawBitmap stays opaque under winMask',
    px(cpu, 2, 10) === 255 && px(cpu, 3, 10) === 0);
}

{ // 549/550 form-resource initial list selection + scrollbar values
  const { palm } = makeOs();
  const d = new Uint8Array(160);
  const w16 = (o, v) => { d[o] = (v >> 8) & 0xFF; d[o + 1] = v & 0xFF; };
  const w32 = (o, v) => { w16(o, v >>> 16); w16(o + 2, v & 0xFFFF); };
  w16(10, 0); w16(12, 0); w16(14, 160); w16(16, 160);
  w16(40, 1000); w16(62, 2);
  d[68] = 2; w32(70, 80);          // list at 80
  d[74] = 13; w32(76, 120);        // scroll bar at 120
  const L = 80;
  w16(L, 1002); w16(L + 2, 2); w16(L + 4, 32); w16(L + 6, 156);
  w16(L + 8, 110); w16(L + 10, 0xC000); w16(L + 16, 1);
  w16(L + 18, 0); w16(L + 20, 0); w16(L + 22, 0);
  d[L + 36] = 0x78; d[L + 37] = 0; // item "x"
  const S2 = 120;
  w16(S2, 153); w16(S2 + 2, 14); w16(S2 + 4, 7); w16(S2 + 6, 130);
  w16(S2 + 8, 2001); w16(S2 + 10, 0x8000); w16(S2 + 12, 0);
  w16(S2 + 14, 0); w16(S2 + 16, 50); w16(S2 + 18, 11);
  const form = palm._parseFormReal(d);
  const list = form.objects.find(o => o.type === 2);
  const bar = form.objects.find(o => o.type === 13);
  check('549 list selection/top from resource',
    list.selection === 0 && list.topItem === 0,
    list.selection + '/' + list.topItem);
  check('550 scrollbar values from resource',
    bar.sclValue === 0 && bar.sclMin === 0 && bar.sclMax === 50 &&
    bar.sclPage === 11 && bar.attr === 0x8000,
    [bar.sclValue, bar.sclMin, bar.sclMax, bar.sclPage].join('/'));
  check('550 scrollbar thumb exists', !!palm._sclThumb(bar));
}

{ // 551 exact-fit word + overflowing space
  const { palm } = makeOs();
  const f = palm._fontById(0);
  const s = 'WARRANTIES AS TO PERFORMANCE OR MERCHANTABILITY';
  check('551 exact-fit OR kept on line',
    palm._fntWordWrap(s, 152, f) === 'WARRANTIES AS TO PERFORMANCE OR '.length,
    palm._fntWordWrap(s, 152, f));
}
{ // trap census
  const { palm } = makeOs();
  check('implemented trap count matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
}
console.log(fails ? fails + ' FAILURES' : 'ALL PASS');
process.exit(fails ? 1 : 0);
