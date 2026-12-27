'use strict';
/*
 * ToDo 574 (user instruction 2026-12-25): embed comparison-test
 * report generation into the test itself, so the comparison
 * screen lists (all apps + diffs only) exist the moment the
 * test finishes instead of being assembled by hand afterwards.
 *
 * This pins the report half (tools/compare/compare-report.js):
 * classification (manual override > non-appl spec > pixel-diff
 * threshold > unknown), chunk/rerun result merging (newest
 * file wins per app), and that writeReports emits both HTML
 * lists plus the summary in one call. The capture half
 * (tools/compare/compare-test.js) calls writeReports at the
 * end of every run; it needs the reference emulator, so it is
 * verified by small live runs, not here.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  loadResults, classify, summarize, writeReports,
} = require('../tools/compare/compare-report.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const apps = [
  { label: 'MatchApp', file: 'x.prc', name: 'MatchApp', type: 'appl', creator: 'AAAA' },
  { label: 'DiffApp', file: 'x.prc', name: 'DiffApp', type: 'appl', creator: 'BBBB' },
  { label: 'AnimApp', file: 'x.prc', name: 'AnimApp', type: 'appl', creator: 'CCCC' },
  { label: 'DaApp', file: 'x.prc', name: 'DaApp', type: 'DAcc', creator: 'DDDD' },
  { label: 'SpecApp', file: 'x.prc', name: 'SpecApp', type: 'appl', creator: 'EEEE' },
  { label: 'LostApp', file: 'x.prc', name: 'LostApp', type: 'appl', creator: 'FFFF' },
];
const results = [
  { n: 1, label: 'MatchApp', slug: '01-MatchApp', diffPct: 1.91 },
  { n: 2, label: 'DiffApp', slug: '02-DiffApp', diffPct: 2.05 },
  { n: 3, label: 'AnimApp', slug: '03-AnimApp', diffPct: 63.61 },
  { n: 4, label: 'DaApp', slug: '04-DaApp', parmLaunchError: 'no code resource' },
  { n: 5, label: 'SpecApp', slug: '05-SpecApp', diffPct: 28.38 },
  // LostApp: no result row at all
];
const overrides = {
  AnimApp: { class: 'match', note: 'アニメーションのタイミング差' },
  SpecApp: { class: 'spec', note: 'OS 4必須。仕様' },
};
const entries = classify(apps, results, overrides);
const byLabel = Object.fromEntries(entries.map(e => [e.app.label, e]));
check('auto match at/below the 2.0% threshold',
  byLabel.MatchApp.cls === 'match' && byLabel.MatchApp.source === '自動');
check('auto diff above the threshold',
  byLabel.DiffApp.cls === 'diff' && byLabel.DiffApp.source === '自動');
check('manual override beats the pixel rate (animation)',
  byLabel.AnimApp.cls === 'match' && byLabel.AnimApp.source === '目視' &&
  byLabel.AnimApp.note.includes('アニメーション'));
check('non-appl type is spec-unlaunchable automatically',
  byLabel.DaApp.cls === 'spec' && byLabel.DaApp.source === '自動');
check('manual spec override (OS requirement)',
  byLabel.SpecApp.cls === 'spec' && byLabel.SpecApp.source === '目視');
check('missing result is unknown, never dropped',
  byLabel.LostApp.cls === 'unknown');
check('summary counts', JSON.stringify(summarize(entries).counts) ===
  JSON.stringify({ match: 2, diff: 1, spec: 2, unknown: 1, approved: 0 }));

// A launch error with both frames captured still classifies by
// its measured diffPct (Memo2 rerun, 2026-12-25).
{
  const e = classify([apps[0]],
    [{ n: 1, label: 'MatchApp', slug: '01-MatchApp', diffPct: 0.12, refLaunchError: 'failed to install database' }],
    {});
  check('launch error with measured diff still classifies', e[0].cls === 'match');
}

// Chunk/rerun merging: newest capture-results file wins per app.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compare574-'));
  fs.writeFileSync(path.join(dir, 'capture-results-c1.json'),
    JSON.stringify([{ n: 1, label: 'MatchApp', diffPct: 50 }]));
  const past = new Date(Date.now() - 60000);
  fs.utimesSync(path.join(dir, 'capture-results-c1.json'), past, past);
  fs.writeFileSync(path.join(dir, 'capture-results-rMatchApp.json'),
    JSON.stringify([{ n: 1, label: 'MatchApp', diffPct: 0.5 }]));
  const merged = loadResults(dir);
  check('rerun result supersedes the chunk result',
    merged.length === 1 && merged[0].diffPct === 0.5, JSON.stringify(merged));
  fs.rmSync(dir, { recursive: true, force: true });
}

// writeReports emits both lists + summary in one call, with the
// standing report-dir copies when label+reportDir are given.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compare574-'));
  fs.mkdirSync(path.join(dir, 'shots'));
  // 1x1 PNG placeholder frames
  const png = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489' +
    '0000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
  for (const r of results) {
    fs.writeFileSync(path.join(dir, 'shots', r.slug + '-parm.png'), png);
    fs.writeFileSync(path.join(dir, 'shots', r.slug + '-ref.png'), png);
  }
  const reportDir = path.join(dir, 'your_files');
  const { counts, total, paths } = writeReports({
    outDir: dir, apps, results, overrides,
    subtitle: 'test', label: '20261225-999', reportDir,
  });
  const all = fs.readFileSync(paths.all, 'utf8');
  const diff = fs.readFileSync(paths.diff, 'utf8');
  check('report-all lists every app', (all.match(/<section>/g) || []).length === 6);
  check('report-diff lists diff+spec+unknown only',
    (diff.match(/<section>/g) || []).length === 4 &&
    diff.includes('DiffApp') && !diff.includes('MatchApp'));
  check('images are embedded (self-contained)',
    all.includes('data:image/png;base64,'));
  check('standing copies written with the usual names',
    fs.existsSync(path.join(reportDir, 'ParmOS比較テスト-起動画面リスト-20261225-999.html')) &&
    fs.existsSync(path.join(reportDir, 'ParmOS比較テスト-差異あり画面リスト-20261225-999.html')));
  check('summary.md/json written',
    fs.readFileSync(paths.summaryMd, 'utf8').includes('一致 2') &&
    JSON.parse(fs.readFileSync(paths.summaryJson, 'utf8')).total === total &&
    counts.match === 2);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
