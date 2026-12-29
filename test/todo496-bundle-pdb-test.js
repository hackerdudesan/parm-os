'use strict';
/* ToDo 496 (user instructions 2026-12-21 12:23 JST): a .pdb in
 * bundleApp/ is included at build time and installed on the
 * device at boot, like a user-installed data file. Pinned here:
 *   - collectBundleApps collects the .pdb (kind 'pdb') appended
 *     after the legacy eleven (both plan), and build.js puts it
 *     in the embedded payload with its kind, template.html
 *     registering only .prc bytes as launchable
 *   - registering the bundled .pdb as builtin materializes its
 *     records as a real data database (not a grid app)
 *   - a bundled .pdb has no writable host file, so it is
 *     snapshot-persisted (fileBacked false): edits survive a
 *     reload (export -> import -> re-register identical image
 *     is a no-op), while a changed bundled image in a later
 *     build overwrites
 *   - a user-installed .pdb keeps the old file-backed behaviour
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { parseDbImage } = require('../prcloader.js');
const { collectBundleApps } = require('../tools/bundle-apps.js');

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const bytes = (s) => Uint8Array.from([...s].map(c => c.charCodeAt(0)));

function makePdb(name, type, creator, records) {
  const header = 78, entry = 8;
  const dataOff = header + entry * records.length;
  let total = dataOff;
  for (const r of records) total += r.length;
  const b = new Uint8Array(total);
  for (let i = 0; i < name.length && i < 31; i++) b[i] = name.charCodeAt(i);
  b[0x23] = 1;
  const put32 = (off, v) => {
    b[off] = (v >>> 24) & 0xFF; b[off + 1] = (v >>> 16) & 0xFF;
    b[off + 2] = (v >>> 8) & 0xFF; b[off + 3] = v & 0xFF;
  };
  const put4 = (off, s) => { for (let i = 0; i < 4; i++) b[off + i] = s.charCodeAt(i); };
  put4(0x3C, type); put4(0x40, creator);
  b[0x4D] = records.length & 0xFF;
  let off = dataOff;
  records.forEach((r, i) => {
    const e = header + i * entry;
    put32(e, off); b[e + 4] = 0x40; b[e + 7] = i + 1;
    b.set(r, off); off += r.length;
  });
  return b;
}
function recText(palm, db, i) {
  const rec = db.records[i];
  if (!rec || !rec.cell) return null;
  const blk = palm.heap.blockForCell(rec.cell);
  if (!blk) return null;
  let s = '';
  for (let j = 0; j < palm.heap.logicalSize(blk); j++)
    s += String.fromCharCode(palm.cpu.r8(blk.addr + j));
  return s;
}

// ---- collection: .pdb appended after the legacy eleven ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bundlepdb-'));
try {
  const real = path.join(__dirname, '..', 'bundleApp');
  for (const f of fs.readdirSync(real))
    fs.copyFileSync(path.join(real, f), path.join(tmp, f));
  const pdbBytes = makePdb('BundleData', 'DATA', 'bndl',
    [bytes('first'), bytes('second')]);
  fs.writeFileSync(path.join(tmp, 'BundleData.pdb'), pdbBytes);
  fs.writeFileSync(path.join(tmp, 'AaaNew.prc'), Buffer.from([1, 2, 3]));
  const bundle = collectBundleApps(tmp);
  check('bundled .pdb collected with kind pdb',
    bundle.pdbs.length === 1 && bundle.pdbs[0].file === 'BundleData.pdb');
  // ToDo 495/604: eight initial-download apps (ToDo 648 ClockHack added)
  // download apps now (DA Launcher preinstalled again
  // 2026-12-24), so the embedded legacy set is four; additions
  // still append after.
  check('embedded legacy apps first, additions appended in file-name order',
    JSON.stringify(bundle.entries.slice(4).map(a => a.file)) ===
      JSON.stringify(['AaaNew.prc', 'BundleData.pdb']) &&
    bundle.entries[0].file === 'Launcher.prc' &&
    bundle.entries[3].file === 'AcWordCount.prc' &&
    bundle.remote.length === 8,
    bundle.entries.map(a => a.file).join(','));

  // ---- build/template wiring carries the kind ----
  const buildSrc = fs.readFileSync(path.join(__dirname, '..', 'build.js'), 'utf8');
  check('build.js payload meta carries the bundle kind',
    buildSrc.includes('[a.label, a.bytes.length, a.kind]'));
  const tpl = fs.readFileSync(path.join(__dirname, '..', 'template.html'), 'utf8');
  check('template registers only .prc bytes as launchable',
    tpl.includes("if (app[2] !== 'pdb') registerAppBytes(bytes);"));

  // ---- builtin registration materializes records ----
  const palm = new PalmOS(new CPU68K());
  const db = palm.registerInstalledDb(parseDbImage(pdbBytes), true);
  check('bundled .pdb registers as a data database with records',
    !!db && db.name === 'BundleData' && !db.prc &&
    db.records.length === 2 && recText(palm, db, 0) === 'first' &&
    recText(palm, db, 1) === 'second');
  check('bundled .pdb is builtin and snapshot-persisted',
    db.builtin === true && db.fileBacked === false);

  // Edit a record in-device, then reload: export -> fresh
  // instance -> import -> re-register the identical bundled
  // image must keep the edit.
  const blk = palm.heap.blockForCell(db.records[0].cell);
  palm.cpu.w8(blk.addr, 'F'.charCodeAt(0));
  const snap = palm.exportDataDbs();
  check('snapshot carries the bundled .pdb with its imageKey',
    snap.dbs.some(d => d.name === 'BundleData' && d.imageKey));
  const palm2 = new PalmOS(new CPU68K());
  palm2.importDataDbs(JSON.parse(JSON.stringify(snap)));
  const db2 = palm2.registerInstalledDb(parseDbImage(pdbBytes), true);
  check('edit survives reload + identical bundled re-register',
    recText(palm2, db2, 0) === 'First', recText(palm2, db2, 0));

  // A changed bundled image (later build) overwrites.
  const pdbV2 = makePdb('BundleData', 'DATA', 'bndl',
    [bytes('v2-one'), bytes('v2-two'), bytes('v2-three')]);
  const db3 = palm2.registerInstalledDb(parseDbImage(pdbV2), true);
  check('changed bundled .pdb overwrites the snapshot copy',
    db3.records.length === 3 && recText(palm2, db3, 0) === 'v2-one' &&
    db3.fileBacked === false);

  // User-installed .pdb stays file-backed.
  const palm3 = new PalmOS(new CPU68K());
  const userDb = palm3.registerInstalledDb(parseDbImage(pdbBytes), false);
  check('user-installed .pdb stays file-backed',
    userDb.fileBacked === true && !userDb.builtin &&
    !palm3.exportDataDbs().dbs.some(d => d.name === 'BundleData'));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? 'FAILURES: ' + failures : 'ALL PASS');
process.exit(failures ? 1 : 0);
