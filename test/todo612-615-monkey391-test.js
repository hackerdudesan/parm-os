'use strict';
/* ToDo 612-615 (internal 391 Dudes monkey): CodeDiver empty-list
 * selection, MemMove/MemSet wrap containment, generic pruned
 * alert missing-log suppression, monkey harness classification. */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const cpu = new CPU68K();
const palm = new PalmOS(cpu);

// 612 list selection invariant
const empty = { items: [], _choicesSet: true, selection: 0, topItem: 5 };
check('612 empty list selection is noListSelection', palm._listSelection(empty) === -1 && empty.topItem === 0);
const shrink = { items: ['a'], _choicesSet: true, selection: 2, topItem: 2 };
check('612 shrink clamps selection/topItem', palm._listSelection(shrink) === 0 && shrink.topItem === 0);
const none = { items: ['a', 'b'], _choicesSet: true, selection: -1, topItem: 0 };
check('612 no-selection stays -1 after choices added', palm._listSelection(none) === -1);
const custom = { items: [], selection: 3, topItem: 0 };
check('612 custom-draw list without choices keeps raw selection', palm._listSelection(custom) === 3);

// 612 MemMove/MemSet containment (args on stack at 0x90000)
function callTrap(word, args) {
  cpu.a[7] = 0x90000;
  args.forEach((v, i) => cpu.w32(0x90000 + i * 4, v >>> 0));
  palm.traps[word](palm);
  return cpu.d[0] & 0xFFFF;
}
cpu.w8(0x2008, 0xAA);
let err = callTrap(0xA026, [0x20F97A, 0x20FAF0, 0x01760002]);
check('612 wrapping MemMove refused with memErrInvalidParam', err === 0x0103, err.toString(16));
check('612 sentinel byte untouched by refused MemMove', cpu.r8(0x2008) === 0xAA);
cpu.w8(0x30000, 0x5A);
err = callTrap(0xA026, [0x30010, 0x30000, 1]);
check('612 ordinary MemMove still works', err === 0 && cpu.r8(0x30010) === 0x5A);
err = callTrap(0xA027, [0xFFFFF0, 0x100, 0xAB000000]);
check('612 wrapping MemSet refused', err === 0x0103, err.toString(16));

// 613 missing-log suppression only for generic subst alerts
palm.removedSysRes = JSON.parse(fs.readFileSync(
  path.join(__dirname, '../testapp/real/NotIncludedResources.json'), 'utf8'));
const before = palm.errorLog.length;
palm._suppressGenericAlertMissing = true;
palm._noteRemovedRes('Talt', 10024);
check('613 generic subst alert not logged missing', palm.errorLog.length === before);
palm._suppressGenericAlertMissing = false;
palm._noteRemovedRes('Talt', 10024);
check('613 direct/no-subst fetch still logged missing', palm.errorLog.length === before + 1);

// 614/615 harness wiring
const monkey = fs.readFileSync(path.join(__dirname, 'monkey-multi-app.js'), 'utf8');
check('614 monkey detail template not collapsed', /detailText/.test(monkey) && !/e\.kind \+ '\|' \+ e\.detail/.test(monkey));
check('614 SysReset halt classified normal', /resetRequested\) \{\s*\/\/ ToDo 614/.test(monkey));
check('614 halt reason recorded', /reason: palm\.fatalStop \? 'fatal-alert'/.test(monkey));
check('615 modal alert answered before switch', /alertDismissed/.test(monkey));

console.log(fails === 0 ? 'TODO612-615 ALL PASS' : ('TODO612-615 FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
