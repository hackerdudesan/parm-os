'use strict';
/*
 * local-specimen.js — locate LOCAL-ONLY investigation material
 * (ToDo 97-8): the user's real storage Export files and the
 * replacement-PIM working copies. These live OUTSIDE the repo and
 * are never distributed with the public tree, so no absolute path
 * or personal file name may be baked into test code.
 *
 * Resolution order per item:
 *   1. environment variable (explicit local override):
 *        PARMOS_SPECIMEN_EXPORT   poisoned-storage specimen Export
 *        PARMOS_USER_EXPORT       user storage Export (ToDo 74)
 *        PARMOS_REPLACEMENT_PIM   replacement-PIM working dir
 *   2. a repo-relative sibling location in the internal workspace
 *      layout (../goals/... , ../user/files/...), discovered by
 *      shape, not by a baked-in personal file name.
 *   3. null — the caller SKIPs (exit 77, test/fixture-guard.js
 *      convention) instead of failing.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SIBLING = path.join(ROOT, '..');

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) { return null; }
}

// The ToDo 76 specimen: a storage Export whose parmos.apps.v1 holds
// a PNG screenshot saved as an "app" (entry 0) plus a real app
// (entry 1). Identified by that shape so no dated file name is
// pinned in code.
function isSpecimenExport(p) {
  const exp = readJson(p);
  const raw = exp && exp.localStorage && exp.localStorage['parmos.apps.v1'];
  if (!raw) return false;
  try {
    const apps = JSON.parse(raw).apps;
    if (!apps || apps.length < 2) return false;
    const head = Buffer.from(apps[0].b64, 'base64');
    return head.length > 8 && head[0] === 0x89 && head[1] === 0x50 &&
      head[2] === 0x4E && head[3] === 0x47; // PNG signature
  } catch (e) { return false; }
}

function specimenExport() {
  if (process.env.PARMOS_SPECIMEN_EXPORT)
    return fs.existsSync(process.env.PARMOS_SPECIMEN_EXPORT)
      ? process.env.PARMOS_SPECIMEN_EXPORT : null;
  const hidden = path.join(SIBLING,
    'goals/neiro-os-3-5-palm-emulator/hidden_files');
  let dirs = [];
  try {
    dirs = fs.readdirSync(hidden)
      .filter((n) => n.startsWith('export-')).sort();
  } catch (e) { return null; }
  for (const d of dirs) {
    const dir = path.join(hidden, d);
    let names = [];
    try { names = fs.readdirSync(dir).sort(); } catch (e) { continue; }
    for (const n of names) {
      if (!n.endsWith('-local.json')) continue;
      const p = path.join(dir, n);
      if (isSpecimenExport(p)) return p;
    }
  }
  return null;
}

// The ToDo 74 user Export: any storage Export JSON under the
// sibling user/files drop. Identified by shape (localStorage with
// parmos.dbs.v1), newest name last so the choice is deterministic.
function userExport() {
  if (process.env.PARMOS_USER_EXPORT)
    return fs.existsSync(process.env.PARMOS_USER_EXPORT)
      ? process.env.PARMOS_USER_EXPORT : null;
  const dir = path.join(SIBLING, 'user/files');
  let names = [];
  try {
    names = fs.readdirSync(dir)
      .filter((n) => n.startsWith('parmos-storage-export-') &&
        n.endsWith('.json')).sort();
  } catch (e) { return null; }
  for (const n of names) {
    const p = path.join(dir, n);
    const exp = readJson(p);
    if (exp && exp.localStorage && exp.localStorage['parmos.dbs.v1'])
      return p;
  }
  return null;
}

function replacementPimDir() {
  const dir = process.env.PARMOS_REPLACEMENT_PIM || path.join(SIBLING,
    'goals/neiro-os-3-5-palm-emulator/files/replacement-pim-prc');
  return fs.existsSync(path.join(dir, 'replacement')) ? dir + '/' : null;
}

// SKIP (exit 77) with a reason when local-only material is absent,
// matching test/fixture-guard.js. Returns the resolved value.
function needLocal(label, value, envName) {
  if (!value) {
    console.log('SKIP: local-only material not present: ' + label +
      ' (set ' + envName + ' to run this test)');
    process.exit(77);
  }
  return value;
}

module.exports = {
  specimenExport, userExport, replacementPimDir, needLocal,
};
