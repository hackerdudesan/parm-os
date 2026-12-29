'use strict';
/*
 * ToDo 618: completeness check for the Dudes test-handover
 * archive (ParmOS-*-internalNNN.tar.gz).
 *
 * The internal 392 archive omitted README.md and
 * tools/i18n-prefs.js (and tools/i18n-stage-enus.js), so
 * todo97-4-public-tree and todo599-27-localized-prefs failed
 * at Dudes while passing locally. The archive is assembled by
 * hand from the previous archive's file list, which silently
 * drops files added since. This checker compares the archive
 * against the git-tracked tree and fails on any tracked file
 * that is missing without an explicit exclusion below.
 *
 * Usage: node tools/dudes-archive-check.js <archive.tar.gz>
 * Exit 0 = complete, 1 = missing files (listed), 2 = usage.
 *
 * Intentional exclusions (never handed over):
 *   test/shots/   screenshots (large, not needed to run tests)
 *   .github/      issue templates
 *   .gitignore    repo-local
 *   RESIDENT-STATE-PLAN-C.md, bc, st   local notes / stray files
 * ROM files are untracked and must never be in the archive;
 * their presence is also a failure.
 */
const { execFileSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EXCLUDED_PREFIXES = ['test/shots/', '.github/'];
const EXCLUDED_FILES = new Set([
  '.gitignore', 'RESIDENT-STATE-PLAN-C.md', 'bc', 'st',
]);

function archiveEntries(archive) {
  const out = execFileSync('tar', ['tzf', archive],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\n').filter(Boolean)
    .map(e => e.replace(/^\.\//, ''))
    .filter(e => !e.endsWith('/'));
}

function trackedFiles() {
  const out = execFileSync('git', ['ls-files'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\n').filter(Boolean);
}

// Pure core, exported for the regression test: given the
// archive entry list (paths as stored, e.g.
// "palm-emu/tools/i18n-prefs.js" plus "README-DUDES.md") and
// the tracked file list, return { missing, forbidden }.
function checkEntries(entries, tracked) {
  const inArchive = new Set();
  const forbidden = [];
  for (const e of entries) {
    if (/\.(rom)$/i.test(e) || /(^|\/)rom\.bin$/i.test(e))
      forbidden.push(e);
    const m = e.match(/^palm-emu\/(.*)$/);
    if (m) inArchive.add(m[1]);
  }
  const missing = tracked.filter(f =>
    !EXCLUDED_FILES.has(f) &&
    !EXCLUDED_PREFIXES.some(p => f.startsWith(p)) &&
    !inArchive.has(f));
  return { missing, forbidden };
}

if (require.main === module) {
  const archive = process.argv[2];
  if (!archive) {
    console.error('usage: node tools/dudes-archive-check.js <archive.tar.gz>');
    process.exit(2);
  }
  const { missing, forbidden } =
    checkEntries(archiveEntries(archive), trackedFiles());
  for (const f of forbidden)
    console.log('FORBIDDEN (ROM) in archive: ' + f);
  for (const f of missing)
    console.log('MISSING from archive: ' + f);
  if (missing.length || forbidden.length) {
    console.log('archive check FAILED: ' + missing.length +
      ' missing, ' + forbidden.length + ' forbidden');
    process.exit(1);
  }
  console.log('archive check OK: all tracked files present ' +
    '(except intentional exclusions), no ROM');
}

module.exports = { checkEntries, EXCLUDED_PREFIXES, EXCLUDED_FILES };
