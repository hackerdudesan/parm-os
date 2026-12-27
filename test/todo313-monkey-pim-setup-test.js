'use strict';
/*
 * ToDo 313: monkey-driver PIM database setup.
 *
 * PIM-replacement apps assume the four basic PIM databases
 * already exist. At the start of every fresh monkey shard the
 * driver must launch Address2, Date2, Todo2 and Memo2, let
 * each reach its main form and exit via HOME/appStop, and
 * verify AddressDB, DatebookDB, ToDoDB and MemoDB exist
 * before the first target-app input. Setup launches must not
 * be counted as target-app visits/transitions.
 *
 * Runs the real driver with --inputs 0: everything in the
 * result is setup, so appVisits/transitions must be empty
 * while setupPim reports all four databases created.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const out = path.join(os.tmpdir(),
  'todo313-monkey-pim-setup-' + process.pid + '.json');
execFileSync(process.execPath, [
  path.join(__dirname, 'monkey-multi-app.js'),
  '--inputs', '0', '--seed', '0x313', '--out', out,
], { stdio: 'pipe', timeout: 180000 });
const d = JSON.parse(fs.readFileSync(out, 'utf8'));
fs.unlinkSync(out);

check('setupPim present', !!d.setupPim, JSON.stringify(d.setupPim));
const expected = [
  ['Address2', 'AddressDB'],
  ['Date2', 'DatebookDB'],
  ['Todo2', 'ToDoDB'],
  ['Memo2', 'MemoDB'],
];
for (const [app, db] of expected) {
  const rec = (d.setupPim.apps || []).find(r => r.app === app);
  check(app + ' setup record exists', !!rec, JSON.stringify(rec));
  if (!rec) continue;
  check(app + ' launched in setup (fresh shard)',
    rec.launched === true && rec.existedBefore === false,
    JSON.stringify(rec));
  check(app + ' reached a main form',
    rec.form !== null && rec.form !== undefined,
    'form=' + rec.form);
  check(app + ' exited cleanly via HOME/appStop',
    rec.exitedCleanly === true, JSON.stringify(rec));
  check(db + ' exists after setup',
    rec.dbExistsAfter === true &&
    d.setupPim.databases[db] === true,
    JSON.stringify(d.setupPim.databases));
  check(app + ' setup had no errors/unimplemented traps',
    rec.errors.length === 0 &&
    rec.unimplementedTraps.length === 0,
    JSON.stringify(rec.errors) + ' ' +
    JSON.stringify(rec.unimplementedTraps));
}
check('setupPim.ok is true', d.setupPim.ok === true);
check('all four PIM databases exist before first input',
  expected.every(([, db]) => d.setup.pimDatabases[db] === true) &&
  d.setup.pimSetupOk === true,
  JSON.stringify(d.setup));
check('setup launches are not counted as target visits',
  Object.keys(d.appVisits).length === 0,
  JSON.stringify(d.appVisits));
check('setup launches are not counted as transitions',
  d.transitions.length === 0,
  'transitions=' + d.transitions.length);
check('no target inputs ran', d.inputsCompleted === 0);

console.log(fails === 0 ? 'ALL PASS' : ('FAILURES: ' + fails));
process.exit(fails ? 1 : 0);
