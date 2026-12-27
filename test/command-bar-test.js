'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * PARM OS 3.5 - Palm OS command bar tests (§4-204, ToDo 135).
 *
 * Official basis: Palm OS SDK Reference, Document 3003-002
 * (March 2000): menuCmdBarOpenEvent/menuOpenEvent, MenuHandleEvent,
 * MenuCmdBarAddButton/GetButtonData/Display, FrmHandleEvent
 * Table 10.1, and FldHandleEvent. Parm has no Graffiti recognizer;
 * pressCommandButton() is the page CMD button's substitute for the
 * command stroke and queues vchrCommand (0x0106).
 *
 * Driven on the genuine Memo Pad binary, whose form handler adds a
 * Security command-bar button on the left (bitmap 10035,
 * menuCmdBarResultMenuItem, item 202), plus direct trap-stack
 * drives for ordering/limits and the deferred-notification result.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, EV } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

const PEN = 0xFF0000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  launchApp(cpu, palm, fs.readFileSync(__dirname + '/../bundleApp/MemoPad.prc'), {
    systemBytes: fs.readFileSync(__dirname + '/../bundleApp/System.prc'),
  });
  const s = {
    cpu, palm,
    get vnow() { return vrun.now(); },
    set vnow(v) { vrun.advance(v - vrun.now()); },
    run: vrun,
    tap(x, y) {
      cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
      this.run(300000);
      cpu.mem[PEN] = 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
      this.run(300000);
    },
    key(chr) { palm.queueKey(chr); this.run(600000); },
    unpark: () => vrun.unpark(),
  };
  s.run(12000000);
  return s;
}

// ---- Event payloads and trap count ----
{
  const s = boot();
  const open = s.palm._makeEvent(EV.menuCmdBarOpen, { preventFieldButtons: true });
  check('menuCmdBarOpenEvent is 0x0800 with preventFieldButtons at +8',
    EV.menuCmdBarOpen === 0x0800 && open[0] === 0x08 && open[1] === 0x00 && open[8] === 1);
  const menuOpen = s.palm._makeEvent(EV.menuOpen, { menuRscID: 1000, cause: 1 });
  check('menuOpenEvent is 0x0801 with menuRscID/cause at +8/+10',
    EV.menuOpen === 0x0801 && menuOpen[8] === 0x03 && menuOpen[9] === 0xE8 &&
    menuOpen[10] === 0 && menuOpen[11] === 1);
  check('implemented trap count matches source definitions',
    Object.keys(s.palm.traps).filter(k => typeof s.palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);
}

// ---- Real app: CMD opens the bar; Memo Pad adds Security on the left ----
{
  const s = boot();
  check('memo pad boots to the list form',
    !!s.palm.activeForm && s.palm.activeForm.id === 1000);
  s.palm.pressCommandButton();
  s.run(1000000);
  const bar = s.palm.cmdBar;
  check('CMD displays the command bar', !!bar && bar.displayed === true);
  check('Memo Pad adds Security at the leftmost slot (index 7)',
    !!bar && !!bar.buttons[7] && bar.buttons[7].name.replace(/\x85$/,'') === 'Security' &&
    bar.buttons[7].bitmapId === 10035 && bar.buttons[7].resultType === 2 &&
    bar.buttons[7].result === 202,
    bar && JSON.stringify(bar.buttons.map(b => b && b.name)));
  s.tap(10, 152);
  check('tapping Security shows feedback and holds its menuEvent (ToDo 223)',
    !!s.palm.cmdBar && s.palm.cmdBar.feedback.replace(/\x85$/,'') === 'Security' &&
    !!s.palm.cmdBar.pendingAction &&
    s.palm.cmdBar.pendingAction.kind === 'menu' &&
    s.palm.cmdBar.pendingAction.itemId === 202 &&
    s.palm.activeForm.id === 1000,
    s.palm.cmdBar && s.palm.cmdBar.feedback);
  s.vnow += 2000;
  s.run(1000000);
  check('feedback expires, strip restores, then Security executes',
    s.palm.cmdBar === null);
  check('no errors logged', s.palm.errorLog.length === 0,
    JSON.stringify(s.palm.errorLog));
}

// ---- Shortcut character completes the command stroke ----
{
  const s = boot();
  s.palm.pressCommandButton();
  s.run(1000000);
  s.key('f'.charCodeAt(0)); // Options > Font (shortcut F)
  check('shortcut F after CMD shows Font feedback before executing (ToDo 223)',
    !!s.palm.cmdBar && s.palm.cmdBar.feedback.replace(/\x85$/,'') === 'Font' &&
    !!s.palm.cmdBar.pendingAction && !s.palm.selFont,
    s.palm.cmdBar && s.palm.cmdBar.feedback);
  s.vnow += 2000;
  s.run(1000000);
  check('shortcut feedback expires and Font Select opens after restore',
    s.palm.cmdBar === null && !!s.palm.selFont);
}

// ---- vchrMenu toggles the pull-down menu ----
{
  const s = boot();
  s.key(0x0105);
  check('vchrMenu opens the menu', !!s.palm.menuUI);
  s.key(0x0105);
  check('second vchrMenu closes the menu', !s.palm.menuUI);
}

// ---- Field buttons, preventFieldButtons, and handler suppression ----
{
  const s = boot();
  s.tap(14, 153); // New -> edit form
  check('edit form opens', !!s.palm.activeForm && s.palm.activeForm.id === 1100);
  for (const ch of 'hello') s.key(ch.charCodeAt(0));
  const form = s.palm.activeForm;
  const field = form.focusObj;
  check('editable field has focus', !!field && field.type === 0);
  field.selFirst = 0; field.selLast = 5;
  field.fieldUndoText = 'hell'; field.fieldUndoIns = 4;
  s.palm.clipboard = new Map([[0, [104, 105]]]);
  s.palm.pressCommandButton();
  s.run(1000000);
  const names = s.palm.cmdBar ? s.palm.cmdBar.buttons.map(b => b && b.name) : [];
  // Memo Pad's handler adds the standard buttons on the left in
  // Paste/Copy/Cut/Undo order (and sets preventFieldButtons), so
  // they occupy indices 7..4, reading Undo/Cut/Copy/Paste
  // left-to-right on screen.
  check('field buttons Paste/Copy/Cut/Undo appear left-grouped',
    names[7] === 'Paste' && names[6] === 'Copy' &&
    names[5] === 'Cut' && names[4] === 'Undo',
    JSON.stringify(names));
  s.tap(30, 152); // Copy slot (index 6)
  check('Copy button shows feedback before copying (ToDo 223)',
    Buffer.from(s.palm.clipboard.get(0) || []).toString() === 'hi' &&
    !!s.palm.cmdBar && s.palm.cmdBar.feedback === 'Copy' &&
    !!s.palm.cmdBar.pendingAction,
    JSON.stringify(s.palm.clipboard.get(0)));
  s.vnow += 2000;
  s.run(1000000);
  check('Copy executes after the feedback strip restores',
    Buffer.from(s.palm.clipboard.get(0) || []).toString() === 'hello' &&
    s.palm.cmdBar === null,
    JSON.stringify(s.palm.clipboard.get(0)));

  // preventFieldButtons=true: FrmHandleEvent must not add field buttons.
  s.palm._cmdBarClose(true);
  s.palm._cmdBarAlloc();
  const evAddr = s.palm._scratchEvent();
  s.palm._writeEvent(evAddr, s.palm._makeEvent(EV.menuCmdBarOpen,
    { preventFieldButtons: true }));
  check('FrmHandleEvent honors preventFieldButtons',
    s.palm._frmHandleEvent(form, evAddr) === true &&
    s.palm.cmdBar.buttons.every(b => !b || b.name.replace(/\x85$/,'') === 'Security'),
    JSON.stringify(s.palm.cmdBar.buttons.map(b => b && b.name)));
  s.palm._cmdBarClose(true);

  // A form handler returning true suppresses the toolbar entirely.
  const codeAddr = 0x80000;
  [0x70, 0x01, 0x4E, 0x75].forEach((b, i) => s.cpu.w8(codeAddr + i, b)); // moveq #1,d0; rts
  const oldHandler = form.handler;
  form.handler = codeAddr;
  s.unpark();
  s.palm._cmdBarAlloc();
  s.palm._writeEvent(evAddr, s.palm._makeEvent(EV.menuCmdBarOpen,
    { preventFieldButtons: false }));
  s.palm._frmDispatchEvent(evAddr);
  check('handler returning true suppresses the command bar',
    s.palm.cmdBar === null);
  form.handler = oldHandler;
  check('no errors logged in field section', s.palm.errorLog.length === 0,
    JSON.stringify(s.palm.errorLog));
}

// ---- Paste survives the feedback expiring (§4-213, ToDo 143) ----
// The bar's save/restore covers only its bottom strip. Restoring a
// whole saved screen on feedback expiry painted the pre-bar screen
// back over the just-pasted text above the bar.
{
  const s = boot();
  s.tap(14, 153); // New -> edit form
  for (const ch of 'hello') s.key(ch.charCodeAt(0));
  const form = s.palm.activeForm;
  const field = form.focusObj;
  s.palm.clipboard = new Map([[0, [...'PASTED'].map(c => c.charCodeAt(0))]]);
  const fb = () => Buffer.from(
    s.cpu.mem.slice(0xF00000, 0xF00000 + s.palm._fbSize()));
  const rowBytes = s.palm._fbSize() / 160;
  const stripStart = 145 * rowBytes;
  const preBar = fb();
  const activeWin = s.palm.activeWinPtr;
  s.palm.pressCommandButton();
  s.run(1000000);
  const pasteIdx = s.palm.cmdBar.buttons.findIndex(b => b && b.name === 'Paste');
  check('Paste button is present', pasteIdx >= 0,
    JSON.stringify(s.palm.cmdBar.buttons.map(b => b && b.name)));
  s.tap(160 - pasteIdx * 20 - 10, 152);
  check('Paste shows feedback before inserting (ToDo 223)',
    s.palm._fldText(field) === 'hello' &&
    !!s.palm.cmdBar && s.palm.cmdBar.feedback === 'Paste' &&
    !!s.palm.cmdBar.pendingAction,
    s.palm._fldText(field));
  s.vnow += 2000;
  s.run(1000000);
  const after = fb();
  check('Paste inserts after restore and keeps the pasted text on screen',
    s.palm.cmdBar === null && s.palm._fldText(field) === 'helloPASTED',
    s.palm._fldText(field));
  check('feedback expiry restores only the bottom strip',
    preBar.subarray(stripStart).equals(after.subarray(stripStart)));
  check('active form/window/field are untouched by the bar',
    s.palm.activeForm === form && s.palm.activeWinPtr === activeWin &&
    form.focusObj === field);
  check('no errors logged in paste section', s.palm.errorLog.length === 0,
    JSON.stringify(s.palm.errorLog));
}

// ---- Feedback does not survive a dialog it opened (§4-221, ToDo 151) ----
// Delete Memo opens a confirmation dialog whose buttons overlap
// the bottom strip. Since ToDo 223 the selected command executes
// only after the feedback strip is restored, so the dialog's
// save-behind bits never capture the feedback text; Cancel must
// leave no residue.
{
  const s = boot();
  s.tap(14, 153); // New -> edit form
  for (const ch of 'hello') s.key(ch.charCodeAt(0));
  const strip = () => Buffer.from(s.cpu.mem.slice(
    0xF00000 + 145 * (s.palm._fbSize() / 160), 0xF00000 + s.palm._fbSize()));
  const preBar = strip();
  s.palm.pressCommandButton();
  s.run(1000000);
  const delIdx = s.palm.cmdBar.buttons.findIndex(b => b && b.name.replace(/\x85$/,'') === 'Delete Memo');
  check('Delete Memo button is present', delIdx >= 0,
    JSON.stringify(s.palm.cmdBar.buttons.map(b => b && b.name)));
  s.tap(160 - delIdx * 20 - 10, 152);
  check('Delete Memo feedback shows before the dialog opens (ToDo 223)',
    !!s.palm.cmdBar && s.palm.cmdBar.feedback.replace(/\x85$/,'') === 'Delete Memo' &&
    !!s.palm.cmdBar.pendingAction &&
    !!s.palm.activeForm && s.palm.activeForm.id === 1100,
    (s.palm.cmdBar && s.palm.cmdBar.feedback) + '/' +
    (s.palm.activeForm && s.palm.activeForm.id));
  s.vnow += 3000; // feedback expires, strip restores, command executes
  s.run(1000000);
  check('confirmation dialog opens cleanly after restore',
    s.palm.cmdBar === null &&
    !!s.palm.activeForm && s.palm.activeForm.id === 1600);
  s.tap(68, 147); // Cancel
  check('no feedback residue after Cancel',
    !!s.palm.activeForm && s.palm.activeForm.id === 1100 &&
    strip().equals(preBar));
  check('no errors logged in delete section', s.palm.errorLog.length === 0,
    JSON.stringify(s.palm.errorLog));
}

// ---- Direct trap drives: ordering, GetButtonData, limit, notify ----
{
  const s = boot();
  const { cpu, palm } = s;
  const savedA7 = cpu.a[7];
  const stack = 0x81000;
  const nameAddr = 0x82000;
  palm.writeStr(nameAddr, 'Right');
  const callAdd = (where, bitmapId, resultType, result, nameP) => {
    cpu.a[7] = stack;
    cpu.w16(stack, where << 8);
    cpu.w16(stack + 2, bitmapId);
    cpu.w16(stack + 4, resultType << 8);
    cpu.w32(stack + 6, result >>> 0);
    cpu.w32(stack + 10, nameP || 0);
    palm.traps[0xA3C7](palm);
    return cpu.d[0] & 0xFFFF;
  };
  check('MenuCmdBarAddButton onRight succeeds',
    callAdd(0, 10035, 2, 202, nameAddr) === 0);
  palm.writeStr(nameAddr, 'Left');
  check('MenuCmdBarAddButton onLeft succeeds',
    callAdd(255, 0, 1, 'm'.charCodeAt(0), nameAddr) === 0);
  palm.writeStr(nameAddr, 'Third');
  check('MenuCmdBarAddButton exact position 3 succeeds',
    callAdd(3, 0, 0, 0, nameAddr) === 0);
  check('button order is right-to-left with left group at index 7',
    palm.cmdBar.buttons[0].name === 'Right' &&
    palm.cmdBar.buttons[2].name === 'Third' &&
    palm.cmdBar.buttons[7].name === 'Left',
    JSON.stringify(palm.cmdBar.buttons.map(b => b && b.name)));

  const out = 0x83000;
  cpu.a[7] = stack;
  cpu.w16(stack, 0);
  cpu.w32(stack + 2, out);
  cpu.w32(stack + 6, out + 4);
  cpu.w32(stack + 10, out + 8);
  cpu.w32(stack + 14, out + 16);
  palm.traps[0xA3C8](palm);
  check('MenuCmdBarGetButtonData(0) returns the rightmost button',
    (cpu.d[0] & 0xFFFF) === 1 && cpu.r16(out) === 10035 &&
    cpu.r8(out + 4) === 2 && cpu.r32(out + 8) === 202 &&
    palm.readStr(out + 16) === 'Right');
  cpu.a[7] = stack;
  cpu.w16(stack, 1);
  cpu.w32(stack + 2, 0); cpu.w32(stack + 6, 0);
  cpu.w32(stack + 10, 0); cpu.w32(stack + 14, 0);
  palm.traps[0xA3C8](palm);
  check('MenuCmdBarGetButtonData accepts NULL outputs and reports gaps',
    (cpu.d[0] & 0xFFFF) === 0);

  // Fill to eight, then the ninth is refused.
  let err = 0;
  for (let i = palm._cmdBarCount(); i < 8; i++) {
    palm.writeStr(nameAddr, 'B' + i);
    err = callAdd(0, 0, 0, 0, nameAddr);
    if (err) break;
  }
  check('eight buttons fit', err === 0 && palm._cmdBarCount() === 8);
  check('ninth button is refused with an error',
    callAdd(0, 0, 0, 0, nameAddr) !== 0 && palm._cmdBarCount() === 8);
  palm.traps[0xA1C1](palm); // MenuEraseStatus
  check('MenuEraseStatus deallocates the command bar', palm.cmdBar === null);

  // ResultNotify + SysNotifyBroadcastDeferred delivery at EvtGetEvent.
  const cbAddr = 0x84000;
  const countAddr = 0x85000;
  cpu.w8(countAddr, 0);
  // addq.b #1,countAddr.l; rts
  [0x52, 0x39, 0x00, 0x08, 0x50, 0x00, 0x4E, 0x75]
    .forEach((b, i) => cpu.w8(cbAddr + i, b));
  palm.notifyRegs = [{
    cardNo: 0, dbID: 0, type: 0x12345678, cb: cbAddr, prio: 0, userData: 0,
  }];
  palm.writeStr(nameAddr, 'Notify');
  check('ResultNotify button can be added',
    callAdd(0, 0, 3, 0x12345678, nameAddr) === 0);
  palm._cmdBarDisplay();
  cpu.a[7] = savedA7;
  s.tap(150, 152);
  check('ResultNotify shows feedback before broadcasting (ToDo 223)',
    cpu.r8(countAddr) === 0 && !!palm.cmdBar &&
    !!palm.cmdBar.pendingAction, 'count=' + cpu.r8(countAddr));
  s.vnow += 2000;
  s.run(1000000);
  check('ResultNotify is broadcast deferred after restore',
    cpu.r8(countAddr) === 1, 'count=' + cpu.r8(countAddr));

  const np = 0x86000;
  for (let i = 0; i < 18; i++) cpu.w8(np + i, 0);
  cpu.w32(np, 0x12345678);
  cpu.a[7] = stack;
  cpu.w32(stack, np);
  cpu.w16(stack + 4, 18);
  palm.traps[0xA356](palm);
  check('SysNotifyBroadcastDeferred queues without immediate delivery',
    (cpu.d[0] & 0xFFFF) === 0 && cpu.r8(countAddr) === 1);
  cpu.a[7] = savedA7;
  s.run(1000000);
  check('deferred notification is delivered at EvtGetEvent',
    cpu.r8(countAddr) === 2, 'count=' + cpu.r8(countAddr));
  check('no unimplemented traps in direct section',
    palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
}

// ---- Keyboard button is inert (ToDo 509) ----
// User decision 2026-12-22: keep the command-bar keyboard icon
// visible, but tapping it must do nothing -- no keyboard dialog,
// no error, and no menu item 10005 delivered to the app (Parm's
// always-visible page keyboard replaces the OS keyboard dialog).
// The button is identified by the system keyboard bitmap 10005
// and/or the system edit-menu Keyboard item 10005.
{
  const s = boot();
  s.tap(14, 153); // New -> edit form
  for (const ch of 'hello') s.key(ch.charCodeAt(0));
  s.palm.pressCommandButton();
  s.run(1000000);
  s.palm._cmdBarAddButton(255, 10005, 2, 10005, 'Keyboard');
  s.palm._cmdBarDraw();
  const kIdx = s.palm.cmdBar.buttons.findIndex(b => b && b.bitmapId === 10005);
  check('keyboard button is added and shown', kIdx >= 0,
    JSON.stringify(s.palm.cmdBar.buttons.map(b => b && b.name)));
  const kx = 160 - (kIdx + 1) * 20 + 10;
  const errs = s.palm.errorLog.length;
  s.tap(kx, 152);
  check('tapping Keyboard shows no feedback and queues no action',
    !!s.palm.cmdBar && !s.palm.cmdBar.feedback && !s.palm.cmdBar.pendingAction,
    s.palm.cmdBar && (s.palm.cmdBar.feedback + '/' +
      JSON.stringify(s.palm.cmdBar.pendingAction)));
  check('tapping Keyboard opens no dialog and logs no error',
    s.palm.activeForm.id === 1100 && !s.palm.lastSysDialog &&
    s.palm.errorLog.length === errs);
  // A neighbouring ordinary button still works after the inert tap.
  const uIdx = s.palm.cmdBar.buttons.findIndex(b => b && b.name === 'Undo');
  s.tap(160 - (uIdx + 1) * 20 + 10, 152);
  check('ordinary buttons still activate after an inert Keyboard tap',
    !!s.palm.cmdBar && s.palm.cmdBar.feedback === 'Undo' &&
    !!s.palm.cmdBar.pendingAction &&
    s.palm.cmdBar.pendingAction.itemId === 10000,
    s.palm.cmdBar && s.palm.cmdBar.feedback);
  // Identification by menu item alone (custom bitmap) is inert too.
  s.palm._cmdBarClose(true);
  s.palm._cmdBarAlloc();
  s.palm.cmdBar.buttons[0] = { name: 'Keyboard', bitmapId: 1710, resultType: 2, result: 10005 };
  s.palm._cmdBarDisplay();
  s.tap(150, 152);
  check('menu-item-10005 button is inert even with a custom bitmap',
    !!s.palm.cmdBar && !s.palm.cmdBar.feedback && !s.palm.cmdBar.pendingAction);
  // Identification by bitmap alone (other result) is inert too.
  s.palm.cmdBar.buttons[0] = { name: '', bitmapId: 10005, resultType: 1, result: 0x6D };
  s.palm._cmdBarDraw();
  s.tap(150, 152);
  check('bitmap-10005 button is inert even with a char result',
    !!s.palm.cmdBar && !s.palm.cmdBar.feedback && !s.palm.cmdBar.pendingAction);
}

// ---- Icon pixels (§4-205, ToDo 136): app-added icons must paint ----
// The user reported on the phone that icons for app-added
// command-bar functions did not show. Pin the actual framebuffer
// pixels: every PIM's Security icon, adverse application draw
// state (clip excluding the bar, fore == back, non-paint mode),
// an oversized custom bitmap, a bitmap that only exists in an
// opened resource database, and the Beam/Delete ID mapping
// measured from the PIMs' own calls (10034 Beam, 10036 Delete).
{
  const { parsePrc } = require('../prcloader.js');
  const slotInk = (palm, idx) => {
    const x0 = 160 - (idx + 1) * 20;
    let n = 0;
    for (let y = 146; y < 160; y++)
      for (let x = x0; x < x0 + 20; x++)
        if (palm._getVal(palm._screenTarget(), x, y) === 255) n++;
    return n;
  };
  const bootFile = (file) => {
    const cpu = new CPU68K();
    const palm = new PalmOS(cpu);
    launchApp(cpu, palm, fs.readFileSync(__dirname + '/../bundleApp/' + file), {
      systemBytes: fs.readFileSync(__dirname + '/../bundleApp/System.prc'),
    });
    const run = virtualRun(cpu, palm, { base: 0 });
    run(12000000);
    return { cpu, palm, run };
  };
  for (const file of ['AddressBook.prc', 'Datebook.prc', 'ToDo.prc', 'MemoPad.prc']) {
    const s = bootFile(file);
    s.palm.pressCommandButton();
    s.run(1000000);
    const btn = s.palm.cmdBar && s.palm.cmdBar.buttons[7];
    check(file + ' Security icon paints pixels in the leftmost slot',
      !!btn && btn.bitmapId === 10035 && slotInk(s.palm, 7) >= 20,
      'ink=' + slotInk(s.palm, 7));
  }
  {
    const s = boot();
    s.palm.foreColor = 0; s.palm.backColor = 0; s.palm.textColor = 0;
    s.palm.clipRect = { x: 0, y: 0, w: 160, h: 100 };
    s.palm.drawMode = 1;
    s.palm.pressCommandButton();
    s.run(1000000);
    check('icon paints despite app clip/fore==back/drawMode state',
      slotInk(s.palm, 7) >= 20, 'ink=' + slotInk(s.palm, 7));
    check('application draw state is restored after the bar draw',
      s.palm.foreColor === 0 && s.palm.backColor === 0 &&
      s.palm.drawMode === 1 && !!s.palm.clipRect && s.palm.clipRect.h === 100);
  }
  {
    const s = boot();
    const palm = s.palm;
    palm._cmdBarAlloc();
    // Tbmp 10005 (System) is 16x16: taller than the 13px icon
    // area. It must be clipped into the slot, not dropped.
    palm.cmdBar.buttons[0] = {
      name: '', bitmapId: 10005, resultType: 1, result: 0x6D,
    };
    // Tbmp 1710 exists only in the opened resource database below.
    palm.cmdBar.buttons[1] = {
      name: '', bitmapId: 1710, resultType: 1, result: 0x6E,
    };
    const iconDb = {
      name: 'IconDB', cardNo: 0, localID: 0x136000,
      type: palm._fourcc('rsrc'), creator: palm._fourcc('TEST'),
      resourceDb: true, openCount: 1,
      prc: parsePrc(fs.readFileSync(__dirname + '/../bundleApp/AddressBook.prc')),
    };
    palm.databases.push(iconDb);
    palm.openDbs.set(0x136000, iconDb);
    palm._cmdBarDisplay();
    check('oversized custom bitmap is clipped into its slot, not dropped',
      slotInk(palm, 0) > 0, 'ink=' + slotInk(palm, 0));
    check('custom bitmap is found in an opened resource database',
      slotInk(palm, 1) > 0, 'ink=' + slotInk(palm, 1));
    palm._cmdBarClose(true);
    palm._cmdBarAlloc();
    palm.cmdBar.buttons[0] = { name: 'Beam', bitmapId: 10034, resultType: 2, result: 1 };
    palm.cmdBar.buttons[1] = { name: 'Delete', bitmapId: 10036, resultType: 2, result: 2 };
    palm._cmdBarDisplay();
    const px = (x, y) => palm._getVal(palm._screenTarget(), x, y) === 255;
    // Slot 0 x=140..159 (Beam), slot 1 x=120..139 (Delete);
    // glyph origin is slot x+2, y=146.
    check('10034 draws the Beam glyph and 10036 the Delete glyph',
      slotInk(palm, 0) > 0 && slotInk(palm, 1) > 0 &&
      px(142 + 9, 146 + 4) && !px(122 + 9, 146 + 4) &&
      px(122 + 6, 146 + 1) && !px(142 + 6, 146 + 1),
      'beamInk=' + slotInk(palm, 0) + ' deleteInk=' + slotInk(palm, 1));
  }
  // ---- Standard glyphs (§4-218, ToDo 148): all eight redrawn ----
  // Each standard Bar*Bitmap ID must paint a bold, distinct
  // 16x13 glyph, and the pressed (inverted) rendering must keep
  // the glyph readable as light pixels on the dark slot.
  {
    const s = boot();
    const palm = s.palm;
    palm._cmdBarAlloc();
    const ids = [10030, 10031, 10032, 10033, 10034, 10035, 10036, 10037];
    ids.forEach((id, i) => {
      palm.cmdBar.buttons[i] = { name: '', bitmapId: id, resultType: 2, result: i + 1 };
    });
    palm._cmdBarDisplay();
    const patterns = ids.map((id, idx) => {
      const x0 = 160 - (idx + 1) * 20;
      let pat = '';
      for (let y = 146; y < 159; y++)
        for (let x = x0 + 2; x < x0 + 18; x++)
          pat += palm._getVal(palm._screenTarget(), x, y) === 255 ? '#' : '.';
      return pat;
    });
    check('all eight standard glyphs paint bold ink',
      ids.every((id, idx) => slotInk(palm, idx) >= 30),
      'ink=' + ids.map((id, idx) => slotInk(palm, idx)).join(','));
    check('all eight standard glyphs are distinct',
      new Set(patterns).size === 8);
    palm.cmdBar.pressed = 0;
    palm._cmdBarDraw();
    let light = 0;
    for (let y = 146; y < 159; y++)
      for (let x = 142; x < 158; x++)
        if (palm._getVal(palm._screenTarget(), x, y) !== 255) light++;
    check('pressed glyph stays readable inverted', light >= 30,
      'light=' + light);
  }
}

console.log(failures ? ('FAILURES: ' + failures) : 'ALL PASS');
process.exit(failures ? 1 : 0);
