'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
// ToDo 200 (§4-280): ChromaGames reported Main.c:1295 on every exit
// (218 app errors in the 1M monkey test). Its AppStop calls
// FrmCloseAllForms, frees its own allocations, then compares
// MemHeapFreeBytes with the baseline recorded at startup.
// SDK Reference (Document 3003-002): FrmCloseAllForms is
// "void FrmCloseAllForms(void)", "Send a frmCloseEvent to all open
// forms" (p.255); an unintercepted frmCloseEvent makes
// FrmHandleEvent erase the form and release its memory (p.114).
// The send is synchronous dispatch: the AppStop caller never
// returns to its event loop, so queued frmCloseEvents (Parm's old
// behaviour) left every form chunk allocated at the leak check.
// The display-window struct also counted: Parm materialised it
// lazily in the dynamic heap (68 bytes) after the baseline was
// recorded, where hardware has it from boot. It and the
// close/save event buffers now live in the storage arena.
// Reference check: CloudpilotEmu + OS 3.5 ROM exits ChromaGames
// to Date Book with no error alert.
require('./fixture-guard').need('testapp/ChromaGames.prc', 'bundleApp/System.prc');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { CPU68K } = require(path.join(ROOT, 'cpu68k.js'));
const { PalmOS } = require(path.join(ROOT, 'parmos.js'));
const { launchApp } = require(path.join(ROOT, 'prcloader.js'));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SYS = new Uint8Array(
  fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc')));
const bytes = new Uint8Array(
  fs.readFileSync(path.join(ROOT, 'testapp/ChromaGames.prc')));
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, bytes, [SYS]);
const run = (n) => {
  for (let i = 0; i < n && !cpu.error && !palm.appExited; i++) cpu.step();
};
run(2000000);
check('ChromaGames reaches its first form',
  !!palm.activeForm && palm.activeForm.id === 2000,
  palm.activeForm && palm.activeForm.id);
check('no app error before exit', palm.errorLog.length === 0,
  JSON.stringify(palm.errorLog));
cpu.mem[0xFF0006] = 1; // HOME
run(2000000);
cpu.mem[0xFF0006] = 0;
check('app exits cleanly', palm.appExited && palm.exitCode === 0 &&
  !cpu.error, 'exited=' + palm.appExited + ' code=' + palm.exitCode);
check('no Main.c:1295 leak-check error',
  !palm.errorLog.some(e => /Main\.c:1295/.test(e.detail)),
  JSON.stringify(palm.errorLog.map(e => e.detail)));
check('FrmCloseAllForms released every form before returning',
  palm.forms.size === 0, [...palm.forms.keys()].join(','));
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function')
    .length === EXPECTED_TRAP_COUNT);
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
