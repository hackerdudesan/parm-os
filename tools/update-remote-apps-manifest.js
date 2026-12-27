'use strict';
/* update-remote-apps-manifest.js -- regenerate
 * tools/remote-apps.json from the initial apps' real files in
 * bundleApp/.
 *
 * ToDo 97-2 (user decision 2026-12-26): the seven initial
 * apps (the four PIM apps, Snakey, Amida de Go, J-DOC) are
 * not included in the public GitHub repository; they are
 * downloaded at startup from
 * https://tatsushi.com/parmos/apps/. The build therefore
 * takes their catalog (label/sourceFile/file/kind/size/
 * displayName/type/creator -- metadata only) from
 * tools/remote-apps.json instead of scanning real files.
 *
 * Run this after replacing any initial app in bundleApp/,
 * then re-place the download file under its catalog `file`
 * name (case-sensitive) and verify the exact URL returns 200
 * with a Content-Length equal to the catalog size.
 *
 * Usage: node tools/update-remote-apps-manifest.js
 * (run from anywhere; paths resolve from this file)
 */
const fs = require('fs');
const path = require('path');
const {
  remoteCatalogEntry, REMOTE_FILES, REMOTE_MANIFEST_PATH,
} = require('./bundle-apps.js');

const bundleDir = path.join(__dirname, '..', 'bundleApp');
const apps = REMOTE_FILES.map((sourceFile) => {
  const filePath = path.join(bundleDir, sourceFile);
  if (!fs.existsSync(filePath)) {
    throw new Error('bundleApp/' + sourceFile +
      ' is missing: the manifest can only be regenerated ' +
      'where the initial apps\' real files are present ' +
      '(the internal repository)');
  }
  return remoteCatalogEntry(sourceFile, fs.readFileSync(filePath));
});

const manifest = {
  comment: 'Initial-app download catalog metadata (ToDo 97-2). ' +
    'The seven apps\' real files are not in the public ' +
    'repository; they are downloaded from ' +
    'https://tatsushi.com/parmos/apps/ under each entry\'s ' +
    '`file` name (case-sensitive). Regenerate with ' +
    'node tools/update-remote-apps-manifest.js after ' +
    'replacing an initial app in bundleApp/.',
  apps,
};
fs.writeFileSync(REMOTE_MANIFEST_PATH,
  JSON.stringify(manifest, null, 2) + '\n');
for (const a of apps) {
  console.log(a.displayName + ': bundleApp/' + a.sourceFile +
    ' -> ' + a.file + ' (' + a.size + ' bytes, ' +
    a.type + '/' + a.creator + ')');
}
console.log('wrote ' + REMOTE_MANIFEST_PATH);
