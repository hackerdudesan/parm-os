'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* ToDo 498: SelectDayV10 ($A25A), detected unimplemented while
 * checking Abroad! (2026-12-21). Palm OS SDK Reference,
 * Compatibility appendix: in Palm OS 2.0 "SelectDay (old function
 * renamed SelectDayV10)" -- the 1.0 function kept its trap and
 * signature, and the new SelectDay ($A2D0) gained a leading
 * SelectDayType selectDayBy argument. So:
 *   Boolean SelectDayV10(Int16 *monthP, Int16 *dayP, Int16 *yearP,
 *                        const Char *titleP)   $A25A
 *   Boolean SelectDay(SelectDayType selectDayBy, Int16 *monthP,
 *                     Int16 *dayP, Int16 *yearP,
 *                     const Char *titleP)      $A2D0
 * CoreTraps.h (SDK 3.5) defines sysTrapSelectDayV10 0xA25A and
 * sysTrapSelectDay 0xA2D0. Abroad!'s call site pushes title,
 * yearP, dayP, monthP (in that order) before TRAP $A25A -- four
 * pointer arguments, no selectDayBy byte. V10 therefore behaves
 * as selectDayByDay (0): tapping a day confirms (true, writes
 * month/day/year back), Cancel returns false and writes nothing. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000, PEN = 0xFF0000;
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  return { cpu, palm };
}
function callV10(cpu, palm, monthP, dayP, yearP, titleP) {
  cpu.a[7] = SP;
  cpu.w32(SP, monthP); cpu.w32(SP + 4, dayP);
  cpu.w32(SP + 8, yearP); cpu.w32(SP + 12, titleP);
  if (typeof palm.traps[0xA25A] !== 'function') return null;
  palm.traps[0xA25A](palm);
  return cpu.d[0] >>> 0;
}
function pen(cpu, palm, down, x, y) {
  cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  palm._pollSelectDay();
}
function setup(cpu, y, m, d) {
  const monthP = 0x2D0000, dayP = 0x2D0010, yearP = 0x2D0020, titleP = 0x2D0030;
  cpu.w16(monthP, m); cpu.w16(dayP, d); cpu.w16(yearP, y);
  const title = 'Select Date';
  for (let i = 0; i < title.length; i++) cpu.w8(titleP + i, title.charCodeAt(i));
  cpu.w8(titleP + title.length, 0);
  return { monthP, dayP, yearP, titleP };
}

// Trap is implemented and the count pin moves 725 -> 726.
{
  const { palm } = makeOs();
  check('SelectDayV10 trap handler exists',
    typeof palm.traps[0xA25A] === 'function');
  check('implemented trap count matches source definitions',
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
    Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);
}

// Opens the day dialog on the preset date with the given title;
// tapping a day returns true and writes month/day/year back.
{
  const { cpu, palm } = makeOs();
  const a = setup(cpu, 2026, 12, 21);
  callV10(cpu, palm, a.monthP, a.dayP, a.yearP, a.titleP);
  check('SelectDayV10 opens the dialog', !!palm.selDay);
  check('dialog is selectDayByDay with the caller title',
    !!palm.selDay && palm.selDay.by === 0 && palm.selDay.title === 'Select Date',
    palm.selDay && (palm.selDay.by + '/' + palm.selDay.title));
  check('dialog shows the preset month/year',
    !!palm.selDay && palm.selDay.dispYear === 2026 && palm.selDay.dispMonth === 12,
    palm.selDay && (palm.selDay.dispYear + '-' + palm.selDay.dispMonth));
  if (palm.selDay) {
    const cell = palm._selDayLayout().days.find(r => r.day === 15);
    pen(cpu, palm, true, cell.x + 10, cell.y + 5);
    pen(cpu, palm, false, cell.x + 10, cell.y + 5);
    const ret = callV10(cpu, palm, a.monthP, a.dayP, a.yearP, a.titleP);
    check('tapping a day returns true', ret === 1, 'ret=' + ret);
    check('chosen date written back (2026-12-15)',
      cpu.r16(a.yearP) === 2026 && cpu.r16(a.monthP) === 12 && cpu.r16(a.dayP) === 15,
      cpu.r16(a.yearP) + '-' + cpu.r16(a.monthP) + '-' + cpu.r16(a.dayP));
    check('dialog closed after selection', !palm.selDay);
  }
}

// Cancel returns false and leaves month/day/year untouched.
{
  const { cpu, palm } = makeOs();
  const a = setup(cpu, 2025, 6, 9);
  callV10(cpu, palm, a.monthP, a.dayP, a.yearP, a.titleP);
  check('SelectDayV10 reopens for cancel case', !!palm.selDay);
  if (palm.selDay) {
    const r = palm._selDayLayout().cancel;
    pen(cpu, palm, true, r.x + (r.w >> 1), r.y + (r.h >> 1));
    pen(cpu, palm, false, r.x + (r.w >> 1), r.y + (r.h >> 1));
    const ret = callV10(cpu, palm, a.monthP, a.dayP, a.yearP, a.titleP);
    check('Cancel returns false', ret === 0, 'ret=' + ret);
    check('preset date untouched after Cancel',
      cpu.r16(a.yearP) === 2025 && cpu.r16(a.monthP) === 6 && cpu.r16(a.dayP) === 9,
      cpu.r16(a.yearP) + '-' + cpu.r16(a.monthP) + '-' + cpu.r16(a.dayP));
    check('dialog closed after Cancel', !palm.selDay);
  }
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
