'use strict';
/*
 * ToDo 576 (user instruction 2026-12-25): 「比較結果は私が確認
 * します。そこで問題なしとしたものは以降あなたは確認しなくて
 * よいです。比較結果画面に問題なしを伝えるための機能を追加
 * しください。」
 *
 * Pins the user-approved （問題なし） flow in
 * tools/compare/compare-report.js:
 *   - the HTML carries a 問題なし checkbox per app plus the
 *     copy/download toolbar (static HTML, localStorage persist);
 *   - an approved entry classifies as 問題なし（ユーザー確認済み）
 *     regardless of pixel rate, stays in the all-apps list, and
 *     is excluded from the diffs-only list;
 *   - matching is by label, and by creator when present, so a
 *     same-named different app is not approved by accident;
 *   - applyApproved merges an exported list into the standing
 *     registry and the run's classification.json, deduped.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  classify, summarize, writeReports, normalizeApproved,
  loadApproved, applyApproved,
} = require('../tools/compare/compare-report.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const apps = [
  { label: 'DiffApp', file: 'testapp/DiffApp.prc', name: 'DiffApp', type: 'appl', creator: 'BBBB' },
  { label: 'SameName', file: 'testapp/SameName.prc', name: 'SameName', type: 'appl', creator: 'CCCC' },
  { label: 'MatchApp', file: 'testapp/MatchApp.prc', name: 'MatchApp', type: 'appl', creator: 'AAAA' },
];
const results = [
  { n: 1, label: 'DiffApp', slug: '01-DiffApp', diffPct: 63.61 },
  { n: 2, label: 'SameName', slug: '02-SameName', diffPct: 40.0 },
  { n: 3, label: 'MatchApp', slug: '03-MatchApp', diffPct: 0.5 },
];
const approved = normalizeApproved({
  kind: 'parm-compare-approved', version: 1,
  exportedAt: '2026-12-25T03:00:00.000Z',
  approved: [
    { label: 'DiffApp', creator: 'BBBB', file: 'testapp/DiffApp.prc', diffPct: 63.61 },
    // Same label, different creator: must NOT approve SameName/CCCC.
    { label: 'SameName', creator: 'ZZZZ' },
  ],
});
const entries = classify(apps, results, {}, approved);
const byLabel = Object.fromEntries(entries.map(e => [e.app.label, e]));
check('approved wins over a large pixel diff',
  byLabel.DiffApp.cls === 'approved' && byLabel.DiffApp.source === 'ユーザー確認' &&
  byLabel.DiffApp.note.includes('以降の比較では確認不要'));
check('creator mismatch does not approve a same-named app',
  byLabel.SameName.cls === 'diff');
check('unapproved match unchanged', byLabel.MatchApp.cls === 'match');
check('counts include approved',
  summarize(entries).counts.approved === 1 && summarize(entries).counts.diff === 1);

// classification.json override form (what applyApproved writes).
{
  const e = classify([apps[0]], [results[0]],
    { DiffApp: { class: 'approved', note: 'ユーザー確認済み（問題なし）' } }, []);
  check('classification.json approved override works', e[0].cls === 'approved');
}

// HTML: checkbox per app, toolbar, approved excluded from diffs.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compare576-'));
  fs.mkdirSync(path.join(dir, 'shots'));
  const png = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489' +
    '0000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
  for (const r of results) {
    fs.writeFileSync(path.join(dir, 'shots', r.slug + '-parm.png'), png);
    fs.writeFileSync(path.join(dir, 'shots', r.slug + '-ref.png'), png);
  }
  const { paths, counts } = writeReports({
    outDir: dir, apps, results, overrides: {}, approved,
    subtitle: 'test576',
  });
  const all = fs.readFileSync(paths.all, 'utf8');
  const diff = fs.readFileSync(paths.diff, 'utf8');
  check('all list: one 問題なし checkbox per app',
    (all.match(/class="ok-check"/g) || []).length === 3);
  check('approved app pre-checked+disabled with badge',
    all.includes('問題なし（ユーザー確認済み）') &&
    /data-label="DiffApp"[^>]*checked disabled/.test(all));
  check('toolbar: copy JSON / download / copy text / clear + localStorage',
    all.includes('ok-copy-json') && all.includes('ok-download') &&
    all.includes('ok-copy-text') && all.includes('ok-clear') &&
    all.includes('parm-compare-ok-v1') &&
    all.includes('parm-compare-approved'));
  check('checkbox carries label/creator/file/diff for the export',
    all.includes('data-creator="BBBB"') &&
    all.includes('data-file="testapp/DiffApp.prc"') &&
    all.includes('data-diff-pct="63.61"'));
  check('diffs-only list excludes approved and match',
    diff.includes('SameName') && !diff.includes('<h2>1. DiffApp') &&
    !diff.includes('<h2>3. MatchApp'));
  check('summary counts approved',
    counts.approved === 1 &&
    fs.readFileSync(paths.summaryMd, 'utf8').includes('問題なし（ユーザー確認済み） 1'));
  fs.rmSync(dir, { recursive: true, force: true });
}

// applyApproved: registry + classification.json merge, dedupe.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compare576-'));
  const standing = path.join(dir, 'user-approved.json');
  const payload = {
    kind: 'parm-compare-approved', version: 1,
    exportedAt: '2026-12-25T03:00:00.000Z',
    approved: [{ label: 'DiffApp', creator: 'BBBB', diffPct: 63.61 }],
  };
  let merged = applyApproved(payload, { outDir: dir, standingPath: standing });
  check('applyApproved writes registry', merged.length === 1 &&
    loadApproved(null, standing)[0].label === 'DiffApp');
  const ov = JSON.parse(fs.readFileSync(path.join(dir, 'classification.json'), 'utf8'));
  check('applyApproved writes classification.json approved override',
    ov.DiffApp.class === 'approved' && ov.DiffApp.note.includes('2026-12-25'));
  merged = applyApproved(payload, { outDir: dir, standingPath: standing });
  check('re-applying the same export dedupes', merged.length === 1);
  merged = applyApproved(
    { approved: [{ label: 'MatchApp', creator: 'AAAA' }] },
    { standingPath: standing });
  check('second export accumulates', merged.length === 2);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
