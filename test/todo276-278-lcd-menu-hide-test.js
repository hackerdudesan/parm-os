'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDos 276-278 (internal 290 pre-test):
 *  276 $A34B SysLCDContrast   (Metronome, 57,504 calls in the
 *      internal 288 focus-30 1,000,000-input monkey run)
 *  277 $A37D SysLCDBrightness (Metronome, 57,504 calls)
 *  278 $A3D6 MenuHideItem     (TopHitori, 392 calls)
 *      同種横展開: $A3D5 MenuShowItem (the pair; hiding without
 *      a way back would surface as unimplemented next)
 *
 * Documented prototypes (verified before implementing, per the
 * user's API-doc rule):
 *   UInt8 SysLCDContrast(Boolean set, UInt8 newContrastLevel)
 *   UInt8 SysLCDBrightness(Boolean set, UInt8 newBrightnessLevel)
 *     -- SDK 3.5/5r4 SystemMgr.h; CoreTraps.h sysTrapSysLCDContrast
 *        0xA34B, sysTrapSysLCDBrightness 0xA37D. Byte arguments live
 *        in the high byte of their word slots. With set false the
 *        call only reads the level; with set true it programs the
 *        new level. Parm has no LCD contrast/brightness hardware
 *        to program (the host page renders at its own levels), so
 *        the levels are resident hardware state that round-trips:
 *        kept across app switches like the register they program,
 *        cleared on reset. The return is the level before any
 *        adjustment, which supports save/restore callers
 *        (old = SysLCDContrast(true, mine); ... restore old) as
 *        well as plain readers (set false).
 *   Boolean MenuHideItem(UInt16 id)
 *   Boolean MenuShowItem(UInt16 id)
 *     -- Menu.h (the 3.5/5r4 header trees shipped here carry only
 *        the CoreTraps.h numbers 0xA3D6/0xA3D5; the prototype is
 *        as declared in Menu.h and used by the menuOpenEvent
 *        documentation: applications respond to menuOpenEvent by
 *        adding, hiding, or unhiding menu items). The item is
 *        looked up by id in the currently active menu; the return
 *        is true when the item exists (and is now hidden/shown),
 *        false when there is no active menu or no such item.
 *        A hidden item is not drawn, takes no row in the
 *        pull-down, cannot be tapped, and its command shortcut
 *        does not fire.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
for (const [trap, name] of [
  [0xA34B, 'SysLCDContrast'], [0xA37D, 'SysLCDBrightness'],
  [0xA3D6, 'MenuHideItem'], [0xA3D5, 'MenuShowItem'],
]) {
  check(name + ' trap is implemented and named',
    typeof palm.traps[trap] === 'function' && trapName(trap) === name,
    trapName(trap));
}
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

const SP = 0x80000;
function callTrap(num, setup) {
  cpu.a[7] = SP;
  for (let i = 0; i < 32; i++) cpu.w8(SP + i, 0);
  setup(SP);
  palm.traps[num](palm);
  return cpu.d[0] >>> 0;
}
// Byte args: high byte of each word slot (set at +0, level at +2).
const lcd = (trap, set, level) => callTrap(trap, (sp) => {
  cpu.w8(sp, set ? 1 : 0); cpu.w8(sp + 2, level & 0xFF);
}) & 0xFF;

// ---------- 276/277: LCD contrast / brightness ----------
check('contrast default reads back', lcd(0xA34B, false, 0) === 128,
  lcd(0xA34B, false, 0));
check('brightness default reads back', lcd(0xA37D, false, 0) === 128,
  lcd(0xA37D, false, 0));
check('set contrast returns previous level', lcd(0xA34B, true, 200) === 128);
check('contrast now reads 200', lcd(0xA34B, false, 0) === 200);
check('read ignores the level argument', lcd(0xA34B, false, 55) === 200 &&
  lcd(0xA34B, false, 0) === 200);
check('set brightness returns previous level', lcd(0xA37D, true, 30) === 128);
check('brightness now reads 30, contrast untouched',
  lcd(0xA37D, false, 0) === 30 && lcd(0xA34B, false, 0) === 200);
check('levels wrap as UInt8', lcd(0xA34B, true, 0x1FF) === 200 &&
  lcd(0xA34B, false, 0) === 0xFF);
// Resident: export/import round-trips both levels.
{
  const state = palm.exportSystemResidentState();
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2);
  palm2.importSystemResidentState(state);
  check('LCD levels carry in resident state',
    palm2.lcdContrast === 0xFF && palm2.lcdBrightness === 30,
    palm2.lcdContrast + '/' + palm2.lcdBrightness);
}

// ---------- 278: MenuHideItem / MenuShowItem ----------
check('hide with no active menu returns false',
  callTrap(0xA3D6, (sp) => cpu.w16(sp, 1000)) === 0);
check('show with no active menu returns false',
  callTrap(0xA3D5, (sp) => cpu.w16(sp, 1000)) === 0);

const MEMO = fs.readFileSync(__dirname + '/../bundleApp/MemoPad.prc');
const SYS = fs.readFileSync(__dirname + '/../bundleApp/System.prc');
launchApp(cpu, palm, MEMO, { systemBytes: SYS, installedApps: [MEMO] });
for (let i = 0; i < 8000000 && !cpu.halted && !palm.appExited; i++) cpu.step();
check('Memo Pad boots', !!palm.activeForm && !cpu.error, String(cpu.error || ''));

const cm = palm._currentMenu();
check('active menu exists', !!cm && !!cm.bar);
const pd = cm.bar.pulldowns.find(p => p.items.filter(it => !it.sep).length >= 2);
const target = pd.items.find(it => !it.sep && it.cmd);
check('found a shortcut item to hide', !!target,
  target && (target.id + ' ' + target.text));
const rowsBefore = palm._menuPullRect(cm.bar, palm._menuLayout(cm.bar),
  cm.bar.pulldowns.indexOf(pd)).h;

check('MenuHideItem returns true for an existing item',
  callTrap(0xA3D6, (sp) => cpu.w16(sp, target.id)) === 1);
check('item is marked hidden', target.hidden === true);
check('hiding again still returns true (item exists)',
  callTrap(0xA3D6, (sp) => cpu.w16(sp, target.id)) === 1);
const rowsHidden = palm._menuPullRect(cm.bar, palm._menuLayout(cm.bar),
  cm.bar.pulldowns.indexOf(pd)).h;
check('pull-down loses one row', rowsHidden === rowsBefore - 11,
  rowsBefore + ' -> ' + rowsHidden);
check('hidden item shortcut does not resolve',
  palm._cmdBarShortcut(target.cmd) !== target);
check('MenuHideItem returns false for an unknown id',
  callTrap(0xA3D6, (sp) => cpu.w16(sp, 65000)) === 0);

check('MenuShowItem returns true', callTrap(0xA3D5, (sp) => cpu.w16(sp, target.id)) === 1);
check('item is visible again', !target.hidden);
check('pull-down height restored',
  palm._menuPullRect(cm.bar, palm._menuLayout(cm.bar),
    cm.bar.pulldowns.indexOf(pd)).h === rowsBefore);
check('shortcut resolves again', palm._cmdBarShortcut(target.cmd) === target);
check('MenuShowItem returns false for an unknown id',
  callTrap(0xA3D5, (sp) => cpu.w16(sp, 65000)) === 0);

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
