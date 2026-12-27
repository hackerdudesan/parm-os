'use strict';
/*
 * DatebookDB entry-limit completion rule for PIM monkey drivers
 * (user instruction 2026-12-15). Pins the boundary measured in the
 * internal-263 Date2 1,000,000-input run: total entries (live +
 * deleted) 32,767 keeps running, 32,768 completes the run.
 */
const fs = require('fs');
const {
  DATEBOOK_DB_ENTRY_LIMIT,
  datebookDbEntryCount,
  checkDatebookDbLimit,
  monkeyRunCompleted,
} = require('./monkey-datebook-limit.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

function palmWithEntries(n, deleted) {
  const records = [];
  for (let i = 0; i < n; i++)
    records.push({ attr: i < (deleted || 0) ? 0x80 : 0x40 });
  return { databases: [{ name: 'DatebookDB', records }] };
}
function freshResult() {
  return {
    inputsPlanned: 1000000, inputsCompleted: 660445,
    completed: false, completionReason: null,
    datebookDbEntries: null, datebookDbLimitReached: false,
    datebookDbLimitReachedAtInput: null, stoppedReason: null,
  };
}

check('limit is 32768', DATEBOOK_DB_ENTRY_LIMIT === 32768);
check('no DatebookDB -> null count',
  datebookDbEntryCount({ databases: [] }) === null &&
  datebookDbEntryCount(null) === null);
check('resource DB named DatebookDB is ignored',
  datebookDbEntryCount({ databases: [
    { name: 'DatebookDB', resourceDb: true, records: [{}] }] }) === null);
check('count includes deleted entries',
  datebookDbEntryCount(palmWithEntries(10, 4)) === 10);

const below = freshResult();
check('32767 entries does not complete',
  checkDatebookDbLimit(below, palmWithEntries(32767, 25928), 660443) === false &&
  below.completed === false && below.datebookDbEntries === 32767 &&
  monkeyRunCompleted(below, below.inputsPlanned) === false);

const at = freshResult();
check('32768 entries completes the run',
  checkDatebookDbLimit(at, palmWithEntries(32768, 25928), 660444) === true &&
  at.completed === true &&
  at.completionReason === 'datebookdb-entry-limit' &&
  at.datebookDbLimitReachedAtInput === 660444 &&
  at.datebookDbEntries === 32768 &&
  /32768/.test(at.stoppedReason) &&
  monkeyRunCompleted(at, at.inputsPlanned) === true);

const above = freshResult();
check('above the limit also completes (boot/import state)',
  checkDatebookDbLimit(above, palmWithEntries(40000), 'boot') === true &&
  above.datebookDbLimitReachedAtInput === 'boot');

const full = freshResult();
full.inputsCompleted = full.inputsPlanned;
check('planned inputs still complete without the limit',
  monkeyRunCompleted(full, full.inputsPlanned) === true);

// Driver integration: reaching the limit after an input stops the
// per-app run there and reports it complete (planned 10 inputs).
const { runApp, BUNDLED } = require('./monkey-pim-10000.js');
const installed = BUNDLED.map(([, f]) => new Uint8Array(fs.readFileSync(f)));
const dateIdx = BUNDLED.findIndex(([n]) => n === 'Date2');
const res = runApp('Date2', dateIdx, installed[dateIdx], installed, 10, {
  afterInput(i, palm) {
    if (i !== 0) return;
    const db = palm.databases.find(d => d.name === 'DatebookDB');
    while (db.records.length < DATEBOOK_DB_ENTRY_LIMIT)
      db.records.push({ attr: 0x80 }); // deleted entries count too
  },
});
check('driver stops at the limit input and completes',
  res.inputsCompleted === 1 && res.completed === true &&
  res.completionReason === 'datebookdb-entry-limit' &&
  res.datebookDbEntries === DATEBOOK_DB_ENTRY_LIMIT &&
  res.datebookDbLimitReachedAtInput === 0 && res.clean === true,
  JSON.stringify({ inputsCompleted: res.inputsCompleted,
    completionReason: res.completionReason, clean: res.clean }));

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
