'use strict';
/*
 * fixture-guard.js — shared SKIP helper for tests that need third-party
 * app fixtures (.prc/.pdb) which are NOT distributed with the public
 * repository (ToDo 97, user decision 2026-12-06): when a required
 * fixture is absent, the test ends as SKIP instead of FAIL. The user
 * supplies the apps locally under testapp/ (gitignored there); with
 * the fixture present the test runs exactly as before.
 *
 * Usage (top of the test, before any fixture is read):
 *   require('./fixture-guard').need('testapp/Lemmings.prc');
 *   require('./fixture-guard').need('testapp/real/BigClock.prc', ...);
 * Paths are repo-root-relative, or absolute (for the few fixtures that
 * live outside the repo, e.g. under ~/workspace/user/files/).
 *
 * Exit code 77 is the SKIP signal; test/run-regression.sh turns it
 * into a SKIP progress line (not counted as a failure).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SKIP_EXIT = 77;

function need(...rels) {
  const missing = rels.filter(r => !fs.existsSync(path.isAbsolute(r) ? r : path.join(ROOT, r)));
  if (missing.length) {
    console.log('SKIP: missing third-party fixture(s): ' + missing.join(', ') +
      ' — supply the app(s) locally to run this test');
    process.exit(SKIP_EXIT);
  }
}

module.exports = { need, SKIP_EXIT };
