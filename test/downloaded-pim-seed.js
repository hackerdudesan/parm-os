'use strict';
/* ToDo 604: the four PIM apps are initial-download apps, not
 * embedded in the page. Page tests that drive them through the
 * PIM buttons / Launcher grid seed them as already downloaded
 * (parmos.apps.v1 user apps), exactly as a completed initial
 * download leaves them. Bytes come from bundleApp/ test fixtures;
 * nothing here changes the shipped bundle. */
const fs = require('fs');
const path = require('path');
const PIM = [
  ['Datebook', 'date', 'Datebook.prc'],
  ['MemoPad', 'memo', 'MemoPad.prc'],
  ['ToDoList', 'todo', 'ToDo.prc'],
  ['Address', 'addr', 'AddressBook.prc'],
];
function seedDownloadedPim(storage, only) {
  let existing = [];
  try {
    const raw = storage.getItem('parmos.apps.v1');
    if (raw) existing = JSON.parse(raw).apps || [];
  } catch (e) { existing = []; }
  const have = new Set(existing.map(a => a.creator));
  const add = PIM
    .filter(([, creator]) => !only || only.includes(creator))
    .filter(([, creator]) => !have.has(creator))
    .map(([name, creator, file]) => ({
      name, creator,
      b64: fs.readFileSync(path.join(__dirname, '..', 'bundleApp', file)).toString('base64'),
    }));
  storage.setItem('parmos.apps.v1', JSON.stringify({ v: 1, apps: [...existing, ...add] }));
}
module.exports = { seedDownloadedPim };
