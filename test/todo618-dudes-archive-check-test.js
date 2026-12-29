'use strict';
/*
 * ToDo 618: Dudes handover-archive completeness checker.
 * The internal 392 archive omitted README.md and
 * tools/i18n-prefs.js, failing todo97-4 and todo599-27 at
 * Dudes while both passed locally. Pin the checker logic:
 * tracked files must be present under palm-emu/, intentional
 * exclusions (test/shots, .github, local notes) may be absent,
 * and a ROM in the archive is forbidden.
 */
const { checkEntries } = require('../tools/dudes-archive-check.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
};

const tracked = [
  'README.md', 'LICENSE', 'tools/i18n-prefs.js',
  'tools/i18n-stage-enus.js', 'parmos.js',
  'test/shots/1-launcher.png', '.github/ISSUE_TEMPLATE/x.md',
  '.gitignore', 'RESIDENT-STATE-PLAN-C.md', 'bc', 'st',
];
const complete = [
  'README-DUDES.md',
  'palm-emu/README.md', 'palm-emu/LICENSE',
  'palm-emu/tools/i18n-prefs.js',
  'palm-emu/tools/i18n-stage-enus.js', 'palm-emu/parmos.js',
];
{
  const r = checkEntries(complete, tracked);
  check('complete archive passes (exclusions may be absent)',
    r.missing.length === 0 && r.forbidden.length === 0,
    JSON.stringify(r));
}
{
  // The actual internal 392 omission.
  const r = checkEntries(
    complete.filter(e => e !== 'palm-emu/README.md' &&
      e !== 'palm-emu/tools/i18n-prefs.js'), tracked);
  check('392-style omission is detected',
    JSON.stringify(r.missing.sort()) ===
      JSON.stringify(['README.md', 'tools/i18n-prefs.js']),
    JSON.stringify(r.missing));
}
{
  const r = checkEntries(
    complete.concat(['palm-emu/rom.bin', 'palm-emu/x.rom']),
    tracked);
  check('ROM in archive is forbidden',
    r.forbidden.length === 2, JSON.stringify(r.forbidden));
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
