'use strict';
/* bundle-apps.js -- collect the bundled apps for build.js.
 *
 * User instructions 2026-12-21: the bundled files live in
 * bundleApp/ (not scattered under testapp/), and EVERY file in
 * bundleApp/ is accounted for at build time by scanning the
 * directory, never by an individually enumerated list. Dropping
 * a new .prc or .pdb into bundleApp/ is therefore enough to ship
 * it (the .pdb is installed on the device at boot, like a
 * user-installed data file); conversely any other file there is
 * a build error, so nothing in the directory can be silently
 * left out. The one exception is the initial-app download set:
 * ToDo 495 (user instruction 2026-12-21 15:24 JST) moved
 * Amida de Go, J-DOC and Snakey out of the HTML, and ToDo 604
 * (user instruction 2026-12-26) moved the four PIM apps
 * (Date2, Memo2, ToDo2 and Address2) to that same download
 * set. DA Launcher was in that set until the user decision of
 * 2026-12-24 to preinstall it again, internal 369. Their
 * files stay in bundleApp/ as the upload source, the scan
 * routes them to the remote-apps catalog (name/size/type/
 * creator only), and the page offers them for download from
 * https://tatsushi.com/parmos/apps/ (user placement,
 * 2026-12-26) at startup and from the reinstall menu item.
 *
 * ToDo 97-2 (user decision 2026-12-26): the initial
 * apps' real files are NOT included in the public GitHub
 * repository, so the remote catalog cannot be derived from
 * bundleApp/ alone. The catalog metadata (label/sourceFile/
 * file/kind/size/displayName/type/creator -- metadata only,
 * no app bytes) lives in tools/remote-apps.json, generated
 * from the real files by tools/update-remote-apps-manifest.js.
 * collectBundleApps() builds the remote catalog from that
 * manifest; when a real file IS present in bundleApp/ (the
 * internal repository) it is cross-checked against the
 * manifest and any mismatch is a build error telling the
 * developer to re-run the update script and re-place the
 * file. When the file is absent (the public repository) the
 * manifest alone produces the identical catalog. Every file
 * present in bundleApp/ is still accounted for by the scan.
 *
 * Registration order (user decision 2026-12-21, the "both" plan
 * 「両立案」; the app-name sort of internal 338 was withdrawn as a
 * mistaken instruction): the eleven apps bundled up to internal
 * 336 keep their historical registration order (LEGACY_ORDER
 * below -- the order build.js enumerated before the directory
 * scan), so the Launcher grid does not move. Files added to
 * bundleApp/ later (.prc and .pdb alike) are appended after
 * them in file-name order. The page registers the payload in
 * this order and the Launcher enumerates databases in
 * registration order.
 *
 * System.prc is the one special case: it is the OS resource
 * database (type 'rsrc', creator 'psys'), not a launchable app,
 * so it is routed to the system-resources embedding instead of
 * the embedded-apps payload. It is still discovered by the same
 * directory scan and still included in every build.
 */
const fs = require('fs');
const path = require('path');

// The pre-scan registration order (internal <=336), by file name.
// Only the ORDER is pinned here; inclusion still comes from the
// directory scan, and a legacy file that is removed from
// bundleApp/ simply drops out.
const LEGACY_ORDER = [
  'Launcher.prc', 'Datebook.prc', 'MemoPad.prc', 'ToDo.prc',
  'AddressBook.prc', 'Snakey.prc', 'Preferences.prc',
  'AmidaDeGoColor.prc', 'JDocReaderJ.prc', 'DALauncher.prc',
  'AcWordCount.prc',
];

// ToDo 495/604/648: initial apps fetched over the network instead
// of being embedded. The startup dialog offers the undecided
// ones, and the ⋯ menu's 初期アプリの再インストール item offers
// the whole set again after startup. Listed in legacy
// registration order, which is also the order the selection
// dialog shows them in.
const REMOTE_FILES = [
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc',
  'Snakey.prc', 'AmidaDeGoColor.prc', 'JDocReaderJ.prc',
  // ToDo 648 (user correction 2026-12-29): ClockHack joins the
  // download set like Amida de Go, not the embedded set.
  'ClockHack.prc',
];

// Download file names at https://tatsushi.com/parmos/apps/
// (user placement 2026-12-26): the four PIM apps are placed
// under their display names; the local bundleApp/ source files
// keep their historical names. The server is case-sensitive:
// internal 383/384 shipped lowercase names (date2.prc etc.) and
// every PIM download 404'd (user report 2026-12-26, ToDo 610).
// These names must match the placed files byte for byte,
// including case; test/todo610-remote-download-names-test.js
// pins them, and the placed URLs must be re-verified with an
// exact-URL HEAD/GET (status + Content-Length) whenever this
// table, the manifest (tools/remote-apps.json, ToDo 97-2) or
// the placement changes.
const REMOTE_DOWNLOAD_NAMES = {
  'Datebook.prc': 'Date2.prc',
  'MemoPad.prc': 'Memo2.prc',
  'ToDo.prc': 'ToDo2.prc',
  'AddressBook.prc': 'Address2.prc',
};

// ToDo 97-2: the remote catalog manifest (metadata only). It
// sits next to this file so a tree without the eight real
// files (the public repository) still builds the identical
// catalog.
const REMOTE_MANIFEST_PATH = path.join(__dirname, 'remote-apps.json');
const REMOTE_ENTRY_FIELDS = [
  'label', 'sourceFile', 'file', 'kind', 'size', 'displayName',
  'type', 'creator',
];

// The name the Launcher shows for a .prc: 'tAIN' 1000 if present
// and non-empty, else the database name from the 78-byte header.
// Returns null when the bytes are not a readable resource
// database (the caller falls back to the file-name label, which
// keeps the directory-scan behaviour total: every .prc in
// bundleApp/ is still included).
function prcDisplayName(bytes) {
  if (!bytes || bytes.length < 78) return null;
  const be16 = (o) => ((bytes[o] << 8) | bytes[o + 1]) >>> 0;
  const be32 = (o) =>
    (((bytes[o] << 24) | (bytes[o + 1] << 16) |
      (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0);
  const cstr = (off, max) => {
    let s = '';
    for (let i = 0; i < max && off + i < bytes.length && bytes[off + i] !== 0; i++)
      s += String.fromCharCode(bytes[off + i]);
    return s;
  };
  const dbName = cstr(0, 32);
  // Resource entries (10 bytes each) only exist when the header's
  // resource flag (dmHdrAttrResDB) is set; a record database has
  // no tAIN to look up.
  if ((be16(0x20) & 0x0001) !== 0) {
    const count = be16(0x4C);
    for (let i = 0; i < count; i++) {
      const o = 78 + i * 10;
      if (o + 10 > bytes.length) break;
      const type = cstr(o, 4);
      if (type === 'tAIN' && be16(o + 4) === 1000) {
        const off = be32(o + 6);
        if (off < bytes.length) {
          const tain = cstr(off, 32);
          if (tain) return tain;
        }
        break;
      }
    }
  }
  return dbName || null;
}

// The catalog entry for one initial app, derived from its
// real bytes. Used by the manifest update script to generate
// tools/remote-apps.json and by collectBundleApps() to
// cross-check a present real file against the manifest.
function remoteCatalogEntry(sourceFile, bytes) {
  const label = sourceFile.replace(/\.(prc|pdb)$/i, '');
  const kind = /\.(prc|pdb)$/i.exec(sourceFile)[1].toLowerCase();
  const hdr4 = (off) => bytes.length >= off + 4
    ? String.fromCharCode(bytes[off], bytes[off + 1],
        bytes[off + 2], bytes[off + 3]) : '';
  return {
    label,
    sourceFile,
    file: REMOTE_DOWNLOAD_NAMES[sourceFile] || sourceFile,
    kind,
    size: bytes.length,
    displayName: prcDisplayName(bytes) || label,
    type: hdr4(0x3C),
    creator: hdr4(0x40),
  };
}

// Load and validate the remote catalog manifest. It must list
// exactly REMOTE_FILES, in dialog order, with every catalog
// field present; anything else means the manifest was edited
// by hand or generated from a different initial-app set.
function loadRemoteManifest(manifestPath) {
  const where = manifestPath || REMOTE_MANIFEST_PATH;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(where, 'utf8'));
  } catch (e) {
    throw new Error('remote-apps manifest is missing or unreadable: ' +
      where + ' (' + e.message + '); regenerate it with ' +
      'node tools/update-remote-apps-manifest.js');
  }
  const entries = manifest && manifest.apps;
  if (!Array.isArray(entries) ||
      JSON.stringify(entries.map(a => a && a.sourceFile)) !==
        JSON.stringify(REMOTE_FILES)) {
    throw new Error('remote-apps manifest ' + where +
      ' must list exactly the initial apps in order (' +
      REMOTE_FILES.join(', ') + '); regenerate it with ' +
      'node tools/update-remote-apps-manifest.js');
  }
  for (const a of entries) {
    for (const f of REMOTE_ENTRY_FIELDS) {
      if (a[f] === undefined || a[f] === null || a[f] === '') {
        throw new Error('remote-apps manifest entry ' +
          a.sourceFile + ' is missing field ' + f +
          '; regenerate it with ' +
          'node tools/update-remote-apps-manifest.js');
      }
    }
  }
  // Return plain catalog entries in manifest (dialog) order.
  return entries.map(a => Object.fromEntries(
    REMOTE_ENTRY_FIELDS.map(f => [f, a[f]])));
}

function collectBundleApps(bundleDir, opts) {
  const remote = loadRemoteManifest(opts && opts.manifestPath);
  const remoteBySource = new Map(remote.map(a => [a.sourceFile, a]));
  const dirEntries = fs.readdirSync(bundleDir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const found = [];
  let system = null;
  const files = [];
  for (const e of dirEntries) {
    const m = e.isFile() && /\.(prc|pdb)$/i.exec(e.name);
    if (!m) {
      throw new Error('bundleApp/ must contain only .prc/.pdb files ' +
        '(every file there is included at build time): ' + e.name);
    }
    const kind = m[1].toLowerCase();
    const bytes = fs.readFileSync(path.join(bundleDir, e.name));
    // The extension must agree with the header's resource flag
    // (dmHdrAttrResDB): the page installs a .pdb as a record
    // database and a .prc as a resource database, so a misnamed
    // file would silently register as the wrong kind. Files too
    // short to carry a header are left to the runtime's own
    // registration-failure logging, as before.
    if (bytes.length >= 78) {
      const isResDb = (((bytes[0x20] << 8) | bytes[0x21]) & 0x0001) !== 0;
      if (kind === 'pdb' && isResDb) {
        throw new Error('bundleApp/' + e.name +
          ' is a resource database but named .pdb; rename it .prc');
      }
      if (kind === 'prc' && !isResDb) {
        throw new Error('bundleApp/' + e.name +
          ' is a record database but named .prc; rename it .pdb');
      }
    }
    files.push(e.name);
    if (e.name === 'System.prc') {
      system = { label: 'System', file: e.name, kind, bytes };
    } else if (REMOTE_FILES.includes(e.name)) {
      // ToDo 495/604: catalog entry only -- the bytes are NOT
      // embedded; the page downloads this file from the
      // placed initial-app directory when the user selects it.
      // ToDo 97-2: the catalog comes from the manifest; a real
      // file present here (internal repository) must match it
      // exactly, so replacing an initial app without updating
      // the manifest (and re-placing the download) fails the
      // build instead of shipping a stale catalog.
      const actual = remoteCatalogEntry(e.name, bytes);
      const listed = remoteBySource.get(e.name);
      for (const f of REMOTE_ENTRY_FIELDS) {
        if (actual[f] !== listed[f]) {
          throw new Error('bundleApp/' + e.name +
            ' does not match tools/remote-apps.json (' + f +
            ': file=' + JSON.stringify(actual[f]) +
            ' manifest=' + JSON.stringify(listed[f]) +
            '); if the initial app was replaced, run ' +
            'node tools/update-remote-apps-manifest.js and ' +
            're-place the download file');
        }
      }
    } else {
      const label = e.name.replace(/\.(prc|pdb)$/i, '');
      found.push({
        label,
        file: e.name,
        kind,
        bytes,
        displayName: kind === 'prc'
          ? (prcDisplayName(bytes) || label) : label,
      });
    }
  }
  if (!files.length) throw new Error('bundleApp/ is empty: no bundled apps to embed');
  if (!system) throw new Error('bundleApp/System.prc is missing: system resources cannot be embedded');
  // Both-plan order: legacy eleven in their historical order,
  // everything added later appended in file-name order (found is
  // already file-name sorted).
  const legacyRank = new Map(LEGACY_ORDER.map((f, i) => [f, i]));
  const entries = [
    ...found.filter(a => legacyRank.has(a.file))
      .sort((a, b) => legacyRank.get(a.file) - legacyRank.get(b.file)),
    ...found.filter(a => !legacyRank.has(a.file)),
  ];
  // remote is already in dialog order: loadRemoteManifest
  // pins the manifest order to REMOTE_FILES.
  return {
    entries,
    apps: entries.filter(a => a.kind === 'prc'),
    pdbs: entries.filter(a => a.kind === 'pdb'),
    remote,
    system,
    files,
  };
}

module.exports = {
  collectBundleApps, prcDisplayName, remoteCatalogEntry,
  loadRemoteManifest, LEGACY_ORDER, REMOTE_FILES,
  REMOTE_DOWNLOAD_NAMES, REMOTE_MANIFEST_PATH,
};
