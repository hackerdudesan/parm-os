'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 196: unimplemented traps from the 1,000,000-input monkey
 * test, library dispatch excluded ($A813/$ABA4/$A97C, and $ADF7
 * from the same run, which is also a shared-library dispatch
 * entry in the $A800-$AFFF range):
 *   $A20E WinWindowToDisplayPt  (MegaLauncher)
 *   $A3A3 UIColorInit           (PalmLife; trap 931)
 *   $A3FF ExgRegisterDatatype   (PalmLife; trap 1023, OS 4.0+)
 *   $A20D WinDisplayToWindowPt  (Rotation)
 *   $A116 CtlHitControl         (DateBk5, Qed)
 *   $A1F6 WinCreateWindow       (DiddleBug)
 *   $A205 WinDrawWindowFrame    (DiddleBug)
 *   $A1AA InsPtGetLocation      (Qed)
 *
 * Documented prototypes (Palm OS SDK Reference, Document
 * 3003-002; ExgRegisterDatatype from the Programmer's Companion
 * Exchange Manager chapter):
 *   void WinWindowToDisplayPt(Coord *extentX, Coord *extentY)
 *   void WinDisplayToWindowPt(Coord *extentX, Coord *extentY)
 *   void CtlHitControl(const ControlType *controlP)
 *   WinHandle WinCreateWindow(RectangleType *bounds,
 *     FrameType frame, Boolean modal, Boolean focusable,
 *     UInt16 *error)
 *   void WinDrawWindowFrame(void)
 *   void InsPtGetLocation(Int16 *x, Int16 *y)
 *   Err ExgRegisterDatatype(UInt32 creatorID, UInt16 id,
 *     Char *dataTypesP, Char *descriptionsP, UInt32 flags)
 * UIColorInit (trap 931) initializes the UI color table
 * documented in the SDK Reference's UI Color List chapter.
 *
 * ToDo 197: the same monkey run exhausted the dynamic heap in
 * every shard with 700-889 KB of 'storage'-owned chunks
 * (MegaLauncher's ML4_InternalAppHash alone held ~1,700-2,000
 * records). Database content belongs in the storage arena
 * (the 8 MiB storage heap), as resource copies already did
 * since ToDo 186; this test pins that DmNewHandle / record
 * chunks and their moving resizes stay out of the dynamic heap.
 */
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const TRAPS = [[0xA20E, 'WinWindowToDisplayPt'],
  [0xA20D, 'WinDisplayToWindowPt'], [0xA116, 'CtlHitControl'],
  [0xA1F6, 'WinCreateWindow'], [0xA205, 'WinDrawWindowFrame'],
  [0xA1AA, 'InsPtGetLocation'], [0xA3A3, 'UIColorInit'],
  [0xA3FF, 'ExgRegisterDatatype']];
for (const [n, name] of TRAPS)
  check('trap $' + n.toString(16).toUpperCase() + ' is named ' + name,
    trapName(n) === name, trapName(n));
check('$ADF7 is library dispatch, not an OS trap',
  trapName(0xADF7) === 'LibTrap+0x5F7', trapName(0xADF7));

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
let vnow = 0;
palm.nowFn = () => vnow;
for (const [n] of TRAPS)
  check('trap $' + n.toString(16).toUpperCase() + ' is registered',
    typeof palm.traps[n] === 'function');
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  'count=' + Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

const SP = 0x30000;
function call(trap, slots) { // 32-bit stack slots; returns D0 unsigned
  cpu.a[7] = SP;
  slots.forEach((v, i) => cpu.w32(SP + i * 4, v >>> 0));
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
const s16 = (a) => { const v = cpu.r16(a); return v >= 0x8000 ? v - 0x10000 : v; };

// ---------- WinCreateWindow / WinDrawWindowFrame / point conversion ----------
const BOUNDS = 0x6000, ERRP = 0x6010, XP = 0x6020, YP = 0x6022;
cpu.w16(BOUNDS, 20); cpu.w16(BOUNDS + 2, 30);
cpu.w16(BOUNDS + 4, 80); cpu.w16(BOUNDS + 6, 60);
// boundsP@0, frame@4 (rectangleFrame=1), modal@6, focusable@8, errorP@10
cpu.a[7] = SP;
cpu.w32(SP, BOUNDS); cpu.w16(SP + 4, 1);
cpu.w16(SP + 6, 0x0100); cpu.w16(SP + 8, 0x0100); // Boolean high byte
cpu.w32(SP + 10, ERRP);
palm.traps[0xA1F6](palm);
const win = cpu.d[0] >>> 0;
check('WinCreateWindow returns a handle', win !== 0, 'win=0x' + win.toString(16));
check('WinCreateWindow error is errNone', cpu.r16(ERRP) === 0);
check('window bounds recorded display-relative',
  cpu.r16(win + 10) === 20 && cpu.r16(win + 12) === 30 &&
  cpu.r16(win + 14) === 80 && cpu.r16(win + 16) === 60);
check('window flags modal+focusable, not enabled/visible',
  cpu.r16(win + 8) === 0x3000, 'flags=0x' + cpu.r16(win + 8).toString(16));
check('WinModal sees the modal window', call(0xA227, [win]) === 1);

// Draw into it: coordinates are window-relative.
call(0xA1FD, [win]); // WinSetDrawWindow
cpu.w16(XP, 5); cpu.w16(YP, 7);
call(0xA20E, [XP, YP]); // WinWindowToDisplayPt
check('WinWindowToDisplayPt adds window origin',
  s16(XP) === 25 && s16(YP) === 37, s16(XP) + ',' + s16(YP));
call(0xA20D, [XP, YP]); // WinDisplayToWindowPt
check('WinDisplayToWindowPt subtracts window origin',
  s16(XP) === 5 && s16(YP) === 7, s16(XP) + ',' + s16(YP));

// WinDrawWindowFrame strokes the 1px frame outset from bounds.
const fbVal = (x, y) => {
  const t = palm._screenTarget();
  return palm._getVal(t, x, y);
};
call(0xA205, []);
check('WinDrawWindowFrame strokes frame outset',
  fbVal(19, 29) !== 0 && fbVal(100, 90) !== 0,
  fbVal(19, 29) + '/' + fbVal(100, 90));
check('frame interior untouched', fbVal(50, 50) === 0);

// WinEraseWindow erases only the window bounds.
cpu.a[7] = SP; cpu.w16(SP, 10); cpu.w16(SP + 2, 10);
palm.traps[0xA383](palm); // WinDrawPixel(10,10) window-relative
check('drawing lands at window origin offset', fbVal(30, 40) !== 0);
call(0xA206, []); // WinEraseWindow
check('WinEraseWindow erases window bounds only',
  fbVal(30, 40) === 0 && fbVal(19, 29) !== 0);
call(0xA1F8, [win, 0]); // WinDeleteWindow
check('WinDeleteWindow drops the window', !palm.windows.has(win));

// NULL bounds: NULL handle + sysErrNoFreeResource.
cpu.a[7] = SP;
cpu.w32(SP, 0); cpu.w16(SP + 4, 0); cpu.w16(SP + 6, 0);
cpu.w16(SP + 8, 0); cpu.w32(SP + 10, ERRP);
palm.traps[0xA1F6](palm);
check('WinCreateWindow NULL bounds fails with sysErrNoFreeResource',
  (cpu.d[0] >>> 0) === 0 && cpu.r16(ERRP) === 0x0108);

// Point conversion on a form draw window uses the form origin.
const FORM = 0x50000, CTL = 0x50100;
const form = {
  ptr: FORM, bounds: { x: 10, y: 20, w: 100, h: 80 },
  modal: false, dialog: false, frameType: 0, drawn: true,
  objects: [{ ptr: CTL, type: 1, id: 1001, style: 2, group: 0,
    attr: 0xC000, value: 0, bounds: { x: 30, y: 40, w: 40, h: 12 } }],
};
palm.forms.set(palm._formKey(form.ownerDb, 999), form);
palm.formsByPtr.set(FORM, form);
palm.drawWinPtr = FORM;
cpu.w16(XP, 1); cpu.w16(YP, 2);
call(0xA20E, [XP, YP]);
check('WinWindowToDisplayPt on form window adds form origin',
  s16(XP) === 11 && s16(YP) === 22, s16(XP) + ',' + s16(YP));

// ---------- CtlHitControl ----------
palm.eventQueue = [];
call(0xA116, [CTL]);
check('CtlHitControl queues one ctlSelectEvent',
  palm.eventQueue.length === 1 &&
  ((palm.eventQueue[0][0] << 8) | palm.eventQueue[0][1]) === 9);
const ev = palm.eventQueue[0];
const ev16 = (o) => (ev[o] << 8) | ev[o + 1];
check('ctlSelect carries control ID and center',
  ev16(8) === 1001 && ev16(4) === 50 && ev16(6) === 46,
  ev16(8) + '@' + ev16(4) + ',' + ev16(6));
check('CtlHitControl does not flip the checkbox',
  form.objects[0].value === 0 && ev[14] === 0);
call(0xA116, [0x12345]);
check('CtlHitControl unknown pointer is a no-op',
  palm.eventQueue.length === 1);

// ---------- InsPtGetLocation ----------
palm.insPtLoc = { x: 33, y: 44 };
call(0xA1AA, [XP, YP]);
check('InsPtGetLocation returns caret top-left',
  s16(XP) === 33 && s16(YP) === 44, s16(XP) + ',' + s16(YP));
check('InsPtGetLocation tolerates NULL pointers',
  call(0xA1AA, [0, 0]) !== undefined);

// ---------- UIColorInit ----------
palm.uiColorTable[3] = [1, 2, 3];
palm.uiColorTableStack.push(palm.uiColorTable.map(c => c.slice()));
call(0xA3A3, []);
check('UIColorInit restores default table',
  palm.uiColorTable[3].join() === '51,0,153', palm.uiColorTable[3].join());
check('UIColorInit drops pushed tables',
  palm.uiColorTableStack.length === 0);

// ---------- ExgRegisterDatatype ----------
const TYPES = 0x6100, DESC = 0x6120;
palm.writeStr(TYPES, 'mailto');
palm.writeStr(DESC, 'Email URL');
// creatorID@0, id@4, dataTypesP@6, descriptionsP@10, flags@14
cpu.a[7] = SP;
cpu.w32(SP, 0x4D41494C); cpu.w16(SP + 4, 0xFFFC); // 'MAIL', exgRegSchemeID
cpu.w32(SP + 6, TYPES); cpu.w32(SP + 10, DESC); cpu.w32(SP + 14, 0);
palm.traps[0xA3FF](palm);
check('ExgRegisterDatatype returns errNone', (cpu.d[0] & 0xFFFF) === 0);
check('registration recorded',
  palm.exgRegistrations.length === 1 &&
  palm.exgRegistrations[0].dataTypes === 'mailto' &&
  palm.exgRegistrations[0].descriptions === 'Email URL');
palm.traps[0xA3FF](palm); // same registration again
check('re-registration replaces, not duplicates',
  palm.exgRegistrations.length === 1);

// ---------- ToDo 197: storage chunks stay out of the dynamic heap ----------
const dynFree = () => palm.heap.blocks
  .filter(b => !b.used).reduce((a, b) => a + b.size, 0);
const before = dynFree();
const handles = [];
for (let i = 0; i < 200; i++)
  handles.push(call(0xA059, [0, 512])); // DmNewHandle(0, 512)
check('DmNewHandle chunks live in the storage arena',
  handles.every(h => {
    const b = palm.heap.blockForCell(h);
    return b && b.addr >= 0x400000 && b.storage;
  }));
check('dynamic heap free unchanged by storage allocations',
  dynFree() === before, before + ' -> ' + dynFree());
// Moving resize of a storage chunk stays in the storage arena:
// fill the neighbourhood so in-place growth fails, then resize.
const h0 = handles[0];
const p0 = call(0xA021, [h0]); // MemHandleLock
cpu.w8(p0, 0xAB);
cpu.a[7] = SP; cpu.w32(SP, h0); cpu.w32(SP + 4, 4096);
palm.traps[0xA033](palm); // MemHandleResize
const b0 = palm.heap.blockForCell(h0);
check('MemHandleResize moving growth stays in storage arena',
  b0 && b0.addr >= 0x400000 && b0.storage &&
  palm.heap.logicalSize(b0) === 4096 && cpu.r8(b0.addr) === 0xAB,
  b0 && ('addr=0x' + b0.addr.toString(16)));
check('dynamic heap free still unchanged', dynFree() === before);

console.log(fails ? 'NG ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
