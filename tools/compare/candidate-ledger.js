'use strict';
/*
 * Candidate ledger for user-uploaded zip collections
 * (2026-12-25, prioritized over PalmDB candidates).
 *
 * Scans an extraction directory (one subdir per source zip),
 * parses each Palm database header (name / type / creator),
 * hashes every file, and writes a ledger (JSON + Markdown)
 * classifying each entry:
 *   - appl candidates (Type=appl), with same-Creator non-appl
 *     files linked as required data to install together
 *     (user instruction 2026-12-25);
 *   - DAs (Type=DAcc), to be launched via DA Launcher;
 *   - data/other types, non-database files, parse errors;
 *   - duplicates (identical SHA-256; first occurrence in zip
 *     order is canonical, later ones are duplicate-excluded);
 *   - already-present files (identical hash, or same
 *     name+creator, in testapp/ testapp/real/ testapp/da/
 *     bundleApp/) -- i.e. already in the tested pool.
 * Untested appl candidates get a priority rank (head app of
 * each zip first, then zip order / file name) for the
 * 300-input probe queue. Third-party binaries stay in the
 * gitignored extraction dir; the ledger is metadata only.
 *
 *   node tools/compare/candidate-ledger.js \
 *     [--dir testapp/uploaded-20261225] \
 *     [--ledger testapp/uploaded-candidates-20261225]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..', '..');

function parseHeader(buf) {
  if (buf.length < 78) return null;
  const name = buf.toString('latin1', 0, 32).split('\0')[0];
  const type = buf.toString('latin1', 60, 64);
  const creator = buf.toString('latin1', 64, 68);
  const printable = s => [...s].every(c => {
    const n = c.charCodeAt(0);
    return n >= 0x20 && n < 0x7f;
  });
  if (!printable(type) || !printable(creator)) return null;
  return { name, type, creator };
}

function scanFile(abs, rel, sourceZip) {
  const buf = fs.readFileSync(abs);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const isDb = /\.(prc|pdb)$/i.test(rel);
  const hdr = isDb ? parseHeader(buf) : null;
  return {
    file: path.basename(rel), path: rel, sourceZip,
    size: buf.length, sha256,
    dbName: hdr ? hdr.name : null,
    type: hdr ? hdr.type : null,
    creator: hdr ? hdr.creator : null,
    parseError: isDb && !hdr,
  };
}

function buildLedger(dir) {
  const zips = fs.readdirSync(dir).sort();
  const entries = [];
  for (const zip of zips) {
    const sub = path.join(dir, zip);
    if (!fs.statSync(sub).isDirectory()) continue;
    for (const f of fs.readdirSync(sub).sort())
      entries.push(scanFile(path.join(sub, f),
        path.relative(ROOT, path.join(sub, f)), zip + '.zip'));
  }
  // Existing tested pool index.
  const existHash = new Map(), existNameCreator = new Map();
  for (const d of ['testapp', 'testapp/real', 'testapp/da', 'bundleApp']) {
    const abs = path.join(ROOT, d);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs).sort()) {
      if (!/\.(prc|pdb)$/i.test(f)) continue;
      const e = scanFile(path.join(abs, f), d + '/' + f, null);
      if (!existHash.has(e.sha256)) existHash.set(e.sha256, e.path);
      if (e.dbName && e.creator) {
        const k = e.dbName + '|' + e.creator;
        if (!existNameCreator.has(k)) existNameCreator.set(k, e.path);
      }
    }
  }
  // Dedup by hash (first occurrence canonical).
  const canonByHash = new Map();
  for (const e of entries) {
    if (canonByHash.has(e.sha256)) e.duplicateOf = canonByHash.get(e.sha256).path;
    else { canonByHash.set(e.sha256, e); e.duplicateOf = null; }
  }
  const canonical = entries.filter(e => !e.duplicateOf);
  // Same-creator data linkage for appl candidates.
  const dataByCreator = new Map();
  for (const e of canonical) {
    if (e.creator && e.type && e.type !== 'appl' && e.type !== 'DAcc') {
      if (!dataByCreator.has(e.creator)) dataByCreator.set(e.creator, []);
      dataByCreator.get(e.creator).push(e.path);
    }
  }
  for (const e of entries) {
    e.existingSameHash = existHash.get(e.sha256) || null;
    e.existingSameNameCreator = (e.dbName && e.creator)
      ? (existNameCreator.get(e.dbName + '|' + e.creator) || null) : null;
    e.linkedData = (e.type === 'appl' && e.creator)
      ? (dataByCreator.get(e.creator) || []) : [];
    if (e.duplicateOf) e.status = 'duplicate-excluded';
    else if (e.parseError) e.status = 'parse-error';
    else if (!e.type) e.status = 'non-database';
    else if (e.type === 'DAcc') e.status = e.existingSameHash
      ? 'da-already-present' : 'da-untested';
    else if (e.type !== 'appl') e.status = 'data-or-other';
    else if (e.existingSameHash) e.status = 'already-present';
    else if (e.existingSameNameCreator) e.status = 'same-app-existing-variant';
    else e.status = 'untested-candidate';
  }
  // Priority: head app of each zip first (first file listed in
  // the zip is preserved by extraction order only loosely, so
  // the caller passes head names), then source zip / file name.
  // Head file of each zip; MyWords.prc (type stdy) and
  // tx skin.prc (type ELsk) are data, so their same-creator
  // appl representatives PocketLingoDLX / EasyLaunch5 stand in
  // (the data files link to them via linkedData).
  const HEADS = ['EventInspector.prc', 'iutap_tp.prc', 'JackFlash.prc',
    'PocketLingoDLX.prc', 'PULLPOM.PRC', 'EasyLaunch5.prc', 'ZuDoDonPae.prc'];
  const queue = canonical
    .filter(e => e.status === 'untested-candidate' ||
      e.status === 'same-app-existing-variant')
    .sort((a, b) => {
      const ha = HEADS.indexOf(a.file), hb = HEADS.indexOf(b.file);
      if ((ha >= 0) !== (hb >= 0)) return ha >= 0 ? -1 : 1;
      if (ha >= 0 && hb >= 0) return ha - hb;
      return a.sourceZip.localeCompare(b.sourceZip) ||
        a.file.localeCompare(b.file);
    });
  queue.forEach((e, i) => { e.probePriority = i + 1; });
  for (const e of entries) if (e.probePriority === undefined) e.probePriority = null;

  const count = pred => entries.filter(pred).length;
  const summary = {
    totalFiles: entries.length,
    byZip: Object.fromEntries(zips.map(z =>
      [z + '.zip', entries.filter(e => e.sourceZip === z + '.zip').length])),
    duplicateExcluded: count(e => e.status === 'duplicate-excluded'),
    canonical: canonical.length,
    appl: count(e => !e.duplicateOf && e.type === 'appl'),
    da: count(e => !e.duplicateOf && e.type === 'DAcc'),
    dataOrOther: count(e => e.status === 'data-or-other'),
    nonDatabase: count(e => e.status === 'non-database'),
    parseError: count(e => e.status === 'parse-error'),
    alreadyPresentHash: count(e => e.status === 'already-present'),
    daAlreadyPresentHash: count(e => e.status === 'da-already-present'),
    sameAppExistingVariant: count(e => e.status === 'same-app-existing-variant'),
    untestedCandidates: count(e => e.status === 'untested-candidate'),
    daUntested: count(e => e.status === 'da-untested'),
    probeQueue: queue.length,
    typeCounts: Object.fromEntries([...new Set(canonical.map(e => e.type || '(none)'))]
      .sort().map(t => [t, canonical.filter(e => (e.type || '(none)') === t).length])),
  };
  return { summary, entries };
}

function renderMd({ summary, entries }, dirRel) {
  const L = [];
  L.push('# アップロードzip候補台帳（2026-12-25）');
  L.push('');
  L.push('ユーザーアップロードのzipコレクション7件（PalmDB候補より優先）を' +
    '`' + dirRel + '/`（git管理外、第三者.prcはコミット・再配布禁止）へ展開した候補台帳。' +
    'Type=applを選択し、同Creatorのappl以外は必要データとして同時インストール対象に紐付け。' +
    'DA（Type=DAcc）はDA Launcherから起動して画面取得・比較する。');
  L.push('');
  L.push('## 内訳');
  L.push('');
  L.push('- 総ファイル: ' + summary.totalFiles + '件（' +
    Object.entries(summary.byZip).map(([z, n]) => z + ' ' + n).join('、') + '）');
  L.push('- 重複除外（同一SHA-256）: ' + summary.duplicateExcluded +
    '件 → 正規候補 ' + summary.canonical + '件');
  L.push('- appl: ' + summary.appl + '件（未テスト候補 ' + summary.untestedCandidates +
    '、同名同Creatorの既存あり（別版の可能性） ' + summary.sameAppExistingVariant +
    '、同一ハッシュで既存プールにあり＝既テスト済み ' + summary.alreadyPresentHash + '）');
  L.push('- DA（DAcc）: ' + summary.da + '件（未テスト ' + summary.daUntested +
    '、同一ハッシュで既存 ' + summary.daAlreadyPresentHash + '）');
  L.push('- データ・その他Type: ' + summary.dataOrOther + '件、非データベース: ' +
    summary.nonDatabase + '件、ヘッダ解析不可: ' + summary.parseError + '件');
  L.push('- Type内訳（正規候補）: ' +
    Object.entries(summary.typeCounts).map(([t, n]) => t + ' ' + n).join('、'));
  L.push('- 予備確認300入力キュー（未テストappl＋別版可能性、優先順）: ' +
    summary.probeQueue + '件');
  L.push('');
  L.push('## 予備確認キュー先頭30件');
  L.push('');
  for (const e of entries.filter(x => x.probePriority && x.probePriority <= 30)
    .sort((a, b) => a.probePriority - b.probePriority))
    L.push('- ' + e.probePriority + '. ' + e.file + '（DB名 ' + e.dbName +
      '、Creator ' + e.creator + '、出典 ' + e.sourceZip +
      (e.linkedData.length ? '、紐付けデータ ' + e.linkedData.length + '件' : '') +
      (e.status === 'same-app-existing-variant'
        ? '、既存 ' + e.existingSameNameCreator : '') + '）');
  L.push('');
  L.push('全件の詳細（ファイル名、DB名、Type、Creator、サイズ、SHA-256、出典zip、' +
    '紐付けデータ、状態、優先順位）は同名のJSON台帳を参照。');
  L.push('');
  return L.join('\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const get = (name, dflt) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : dflt;
  };
  const dir = path.resolve(ROOT, get('--dir', 'testapp/uploaded-20261225'));
  const ledgerBase = path.resolve(ROOT,
    get('--ledger', 'testapp/uploaded-candidates-20261225'));
  const ledger = buildLedger(dir);
  fs.writeFileSync(ledgerBase + '.json', JSON.stringify({
    generatedAt: new Date().toISOString(),
    source: 'user-uploaded zip collections 2026-12-25 (prioritized over PalmDB)',
    extractionDir: path.relative(ROOT, dir),
    summary: ledger.summary, entries: ledger.entries,
  }, null, 1) + '\n');
  fs.writeFileSync(ledgerBase + '.md',
    renderMd(ledger, path.relative(ROOT, dir)));
  console.log(JSON.stringify(ledger.summary, null, 1));
  console.log('ledger: ' + ledgerBase + '.json / .md');
}

module.exports = { parseHeader, buildLedger, renderMd };
