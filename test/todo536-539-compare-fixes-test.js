'use strict';
/* ToDos 536-539: 2026-12-24 comparison-test fixes (internal 363).
 * 536 WinPaintRectangle/Frame ink source, not pattern (ChemTable)
 * 537 FrmDrawForm redraws; CtlDrawControl re-shows erased (Moon Phase)
 * 538 app draw colors not polluted by OS object colors; field/table
 *     grounds are the window background; table custom draw proc gets
 *     app colors (PocketDoan)
 * 539 FrmHelp full-width bold field, 11 lines, scroll arrows (SysInfo) */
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
const SP = 0x2F0000, RECT = 0x2D0000;
function rectTrap(cpu, palm, trap, x, y, w, h, diam = 0) {
  cpu.w16(RECT, x); cpu.w16(RECT + 2, y);
  cpu.w16(RECT + 4, w); cpu.w16(RECT + 6, h);
  cpu.a[7] = SP; cpu.w32(SP, RECT); cpu.w16(SP + 4, diam);
  palm.traps[trap](palm);
}

{ // 536: WinPaintRectangle paints fore with the default
  // blackPattern type (patternData stays all zero, ToDo 557)
  const { cpu, palm } = makeOs();
  palm.foreColor = 84; palm.backColor = 0; palm.drawMode = 0;
  check('536 default patternType black, patternData zero',
    palm.patternType === 0 && [...palm.pattern].every(b => b === 0));
  rectTrap(cpu, palm, 0xA389, 10, 10, 16, 12);
  check('536 paint rect is fore color', px(cpu, 12, 12) === 84, px(cpu, 12, 12));
  check('536 paint rect corner is fore color', px(cpu, 10, 10) === 84);
  // WinFillRectangle still uses the pattern (back color here).
  rectTrap(cpu, palm, 0xA229, 40, 10, 16, 12);
  check('536 fill rect keeps pattern semantics', px(cpu, 42, 12) === 0, px(cpu, 42, 12));
  // winErase mode paints back.
  palm.drawMode = 1;
  rectTrap(cpu, palm, 0xA389, 10, 30, 16, 12);
  check('536 paint rect winErase is back', px(cpu, 12, 32) === 0);
  palm.drawMode = 2; // winMask: untouched
  rectTrap(cpu, palm, 0xA389, 10, 10, 16, 12);
  check('536 paint rect winMask untouched', px(cpu, 12, 12) === 84);
  // Frame: ink source too.
  palm.drawMode = 0; palm.foreColor = 255;
  cpu.w16(RECT, 60); cpu.w16(RECT + 2, 60);
  cpu.w16(RECT + 4, 20); cpu.w16(RECT + 6, 20);
  cpu.a[7] = SP; cpu.w16(SP, 1); cpu.w32(SP + 2, RECT);
  palm.traps[0xA38A](palm);
  check('536 paint frame is fore color', px(cpu, 59, 59) !== 0, px(cpu, 59, 59));
}
{ // 537: FrmDrawForm redraws an already-drawn form; CtlDrawControl
  // re-shows an erased (usable) control but not a hidden one.
  const { cpu, palm } = makeOs();
  let draws = 0;
  const form = { ptr: 0x1234, drawn: true, modal: false,
    bounds: { x: 0, y: 0, w: 160, h: 160 }, objects: [] };
  palm.formsByPtr.set(form.ptr, form);
  palm._drawForm = () => { draws++; };
  cpu.a[7] = SP; cpu.w32(SP, form.ptr);
  palm.traps[0xA171](palm);
  check('537 FrmDrawForm redraws drawn form', draws === 1, draws);

  const ctl = { type: 1, id: 1009, attr: 0xC900, hidden: true,
    bounds: { x: 46, y: 17, w: 45, h: 12 }, text: '12/24/26', style: 4 };
  const hitForm = { drawn: true, modal: false, objects: [ctl] };
  ctl.form = hitForm;
  palm._objByPtr = () => ({ object: ctl, form: hitForm });
  let ctlDraws = 0;
  palm._drawControl = () => { ctlDraws++; };
  cpu.a[7] = SP; cpu.w32(SP, 0x9999);
  palm.traps[0xA10D](palm);
  check('537 CtlDrawControl unhides erased control', ctl.hidden === false);
  check('537 CtlDrawControl draws it', ctlDraws === 1);
  ctl.attr &= ~0x8000; ctl.hidden = true; // CtlHideControl state
  palm.traps[0xA10D](palm);
  check('537 CtlDrawControl does not resurrect hidden', ctl.hidden === true && ctlDraws === 1);
}
{ // 538: OS object colors never become the app draw colors.
  const { palm } = makeOs();
  palm.uiColorTable[10] = [255, 153, 153]; // themed UIFieldBackground pink
  palm.foreColor = 255; palm.backColor = 0; palm.textColor = 255;
  palm._appDrawColors = { fore: 255, back: 0, text: 255 };
  palm._withObjColors(11, 10, () => {
    palm._withUIColors(21, 22, () => {});
  });
  check('538 app back stays white', palm._appDrawColors.back === 0,
    palm._appDrawColors.back);
  check('538 colors restored', palm.backColor === 0 && palm.foreColor === 255);
}
{ // 539: FrmHelp geometry.
  const { palm } = makeOs();
  palm._saveScreenCopy = () => null;
  palm._restoreScreenCopy = () => {};
  palm._osDlgShell = (box, opts, fn) => fn();
  const text = 'This is a trial version of SysInfo.\n' +
    'The limitations of the trial version are :\n' +
    '- Nag screen to remind you to buy the full version\n' +
    '- Limited to 10 uses\n- Some functionalities are ' +
    'not activated or limited (save to memo, change ' +
    'processor frequency, remove nag screen)\n' +
    'Extra paragraph one.\nExtra paragraph two.\n' +
    'Extra paragraph three.\nExtra paragraph four.';
  palm._showHelp(1, text, false);
  const d = palm.helpDlg;
  check('539 help opened', !!d);
  if (d) {
    check('539 visLines 11', d.visLines === 11, d.visLines);
    check('539 first line full width',
      d.lines[0] === 'This is a trial version of', d.lines[0]);
    check('539 Nag line not rewrapped',
      d.lines.some(l => l === '- Nag screen to remind you to'),
      d.lines.join('|'));
    check('539 scroll arrows recorded', !!d.upArrow && !!d.downArrow);
  }
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
