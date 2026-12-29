'use strict';
/* ToDo 608: bundle / initial-download composition impact scan.
 * Pins that every test referencing an initial-download app
 * (or driving PIM buttons / the Launcher grid) is classified
 * seed / absent / fixture / catalog / mention, with zero
 * unclassified -- the classification whose absence let five
 * page tests keep an embedded-PIM premise through ToDo 604.
 * The five internal-382 FAIL tests must stay classified. */
const { scan } = require('../tools/bundle-impact-scan.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const { remote, rows } = scan();
check('catalog is the eight initial-download apps',
  JSON.stringify(remote) === JSON.stringify(
    ['Date2', 'Memo2', 'ToDo2', 'Address2', 'Snakey',
     'AmidaDeGo', 'J-DOC', 'ClockHack']), remote.join(','));
const byFile = Object.fromEntries(rows.map(r => [r.file, r.class]));
const un = rows.filter(r => r.class === 'unclassified');
check('no unclassified tests', un.length === 0,
  un.map(r => r.file).join(',') || rows.length + ' classified');
// The internal-382 FAIL five (ToDo 604 premise miss).
check('launcher-flow is seed-classified',
  byFile['test/launcher-flow-test.js'] === 'seed');
check('memo2 suites are classified (restore suite seeds PIM)',
  byFile['test/memo-restore-page.suite.js'] === 'seed' &&
  byFile['test/memo2-test.js'] === undefined,
  'memo2-test=' + byFile['test/memo2-test.js']);
check('depth-setting-page is seed-classified',
  byFile['test/depth-setting-page-test.js'] === 'seed');
check('ime-input-page is seed-classified',
  byFile['test/ime-input-page-test.js'] === 'seed');
check('keyboard-page is seed-classified',
  byFile['test/keyboard-page-test.js'] === 'seed');
check('todo607 pins the absent state',
  byFile['test/todo607-pim-absent-test.js'] === 'absent');
check('todo495 pins the download catalog flow',
  byFile['test/todo495-remote-apps-test.js'] === 'catalog');
// ToDo 610/386 lesson: todo494 pinned the PIM catalog by the
// old source names (Datebook.prc etc.) after remote.file became
// the download name (Date2.prc); the scan only saw it via
// Snakey/Amida/J-DOC, so the stale expectation shipped and
// failed in Dudes' internal-386 degrade run. The scan must
// surface source-name references for all eight apps.
const todo494 = rows.find(r => r.file ===
  'test/todo494-bundleapp-scan-test.js');
check('todo494 catalog references surface all eight apps',
  !!todo494 && todo494.class === 'catalog' &&
  JSON.stringify(todo494.apps) === JSON.stringify(
    ['Date2', 'Memo2', 'ToDo2', 'Address2', 'Snakey',
     'AmidaDeGo', 'J-DOC', 'ClockHack']),
  todo494 ? todo494.class + ' [' + todo494.apps.join(',') + ']' :
    'not in scan');
console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
