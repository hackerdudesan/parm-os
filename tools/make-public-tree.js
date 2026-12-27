'use strict';
/* make-public-tree.js -- ToDo 97-4: generate and check the GitHub
 * public tree.
 *
 * Classification is allow-list based (tools/public-tree-rules.json):
 * every tracked file must be include / exclude / needsDecision, and
 * an unclassified file fails both generation and checking, so a new
 * file can never silently leak into the public tree. needsDecision
 * files are not copied; they are reported for a user decision
 * (97-6/97-7 scope). The leak check additionally rejects, anywhere
 * in a generated tree: any .prc other than the bundled five
 * (Launcher/Preferences/DALauncher/AcWordCount/System), any .pdb,
 * any .rom, anything under test/shots/, the seven initial-app real
 * files (97-2, download only), and any exclude/needsDecision/
 * unclassified file.
 *
 * Usage:
 *   node tools/make-public-tree.js --out <dir> [--source <dir>]
 *   node tools/make-public-tree.js --check <dir>
 * Generation refuses a non-empty output directory. History is not
 * carried over: only file contents are copied.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const RULES = JSON.parse(fs.readFileSync(
  path.join(__dirname, 'public-tree-rules.json'), 'utf8'));

function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2; }
        else { re += '.*'; i += 1; }
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$', 'i');
}

const compiled = (list) => (list || []).map((e) => ({
  ...e, re: globToRegExp(e.pattern),
}));
const NEEDS = compiled(RULES.needsDecisionPatterns);
const EXCLUDE = compiled(RULES.excludePatterns);
const INCLUDE = compiled(RULES.includePatterns);
const INCLUDE_EXACT = new Set(RULES.includeExact);
const ALLOWED_PRC = new Set(RULES.allowedPrc);
const SCAN_ALLOW = (RULES.personalScanAllow || []).map((e) => ({
  ...e, re: globToRegExp(e.pattern),
}));

// ToDo 97-8: personal-information / internal-reference scan over
// included TEXT files. Kinds: a home-directory absolute path
// (/home/<user>/, /Users/<user>/, C:\Users\<user>\), an e-mail
// address, a Japanese phone-number shape. Known-legitimate hits
// (font licence credits, the Snakey readme author contact) are
// allow-listed per file pattern + kind in the rules; anything
// else fails the leak check. Binary payloads (.prc/.bmp/.bdf is
// text but large; fonts are covered by the allow-list) are only
// scanned when they decode as mostly-printable text.
const PERSONAL_PATTERNS = [
  ['home-path', /(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\)[A-Za-z0-9._-]+\//],
  ['email', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
  ['phone', /(?:^|[^0-9])0[0-9]{1,4}-[0-9]{1,4}-[0-9]{4}(?:[^0-9]|$)/],
];
const TEXT_EXT = /\.(js|json|md|txt|html|css|sh|rcp|asm|bdf|gitignore)$/i;

function scanPersonal(dir, rel) {
  if (!TEXT_EXT.test(rel) && !/(^|\/)(LICENSE|NOTICE|README)$/.test(rel))
    return [];
  let text;
  try { text = fs.readFileSync(path.join(dir, rel), 'utf8'); }
  catch (e) { return []; }
  // Scan line by line, skipping very long lines (base64/data
  // blobs in fixtures and font data): the patterns are for
  // human-written references, and unbounded lines make the
  // e-mail/phone regexes quadratic.
  const lines = text.split('\n').filter((l) => l.length <= 2000);
  const problems = [];
  for (const [kind, re] of PERSONAL_PATTERNS) {
    if (!lines.some((l) => re.test(l))) continue;
    if (SCAN_ALLOW.some((e) => e.kind === kind && e.re.test(rel)))
      continue;
    problems.push(rel + ': personal/internal reference (' + kind +
      ', 97-8; allow-list in tools/public-tree-rules.json if legitimate)');
  }
  return problems;
}

// Returns { cls: 'include'|'exclude'|'needsDecision'|'unclassified',
//           reason, sendTo? } for a repo-relative POSIX path.
function classify(rel) {
  const p = rel.split(path.sep).join('/');
  if (INCLUDE_EXACT.has(p)) return { cls: 'include', reason: 'allow-listed exact file' };
  for (const e of NEEDS) if (e.re.test(p))
    return { cls: 'needsDecision', reason: e.reason, sendTo: e.sendTo };
  for (const e of EXCLUDE) if (e.re.test(p))
    return { cls: 'exclude', reason: e.reason };
  for (const e of INCLUDE) if (e.re.test(p))
    return { cls: 'include', reason: e.reason };
  return { cls: 'unclassified', reason: 'no rule in tools/public-tree-rules.json' };
}

function listSourceFiles(sourceDir) {
  if (fs.existsSync(path.join(sourceDir, '.git'))) {
    const out = execFileSync('git', ['-C', sourceDir, 'ls-files', '-z'],
      { encoding: 'utf8' });
    return out.split('\0').filter(Boolean).sort();
  }
  return walkFiles(sourceDir);
}

function walkFiles(dir, base) {
  base = base || dir;
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(full, base));
    else if (e.isFile())
      out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out.sort();
}

// Leak check over a generated (or candidate) tree. Returns a list of
// problem strings; empty means clean.
function checkTree(dir) {
  const problems = [];
  for (const rel of walkFiles(dir)) {
    const lower = rel.toLowerCase();
    if (lower.endsWith('.prc') && !ALLOWED_PRC.has(rel))
      problems.push(rel + ': .prc other than the bundled five');
    else if (lower.endsWith('.pdb'))
      problems.push(rel + ': .pdb data file');
    else if (lower.endsWith('.rom'))
      problems.push(rel + ': ROM image');
    else if (lower.startsWith('test/shots/'))
      problems.push(rel + ': test screen image');
    else {
      const c = classify(rel);
      if (c.cls !== 'include')
        problems.push(rel + ': classified ' + c.cls + ' (' + c.reason + ')');
      else problems.push(...scanPersonal(dir, rel));
    }
  }
  return problems;
}

function generate(sourceDir, outDir) {
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length)
    throw new Error('output directory exists and is not empty: ' + outDir);
  const files = listSourceFiles(sourceDir);
  const report = { include: [], exclude: [], needsDecision: [], unclassified: [] };
  for (const rel of files) report[classify(rel).cls].push(rel);
  if (report.unclassified.length)
    throw new Error('unclassified files (add a rule first):\n  ' +
      report.unclassified.join('\n  '));
  fs.mkdirSync(outDir, { recursive: true });
  for (const rel of report.include) {
    const dest = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(sourceDir, rel), dest);
  }
  const problems = checkTree(outDir);
  if (problems.length)
    throw new Error('generated tree failed the leak check:\n  ' +
      problems.join('\n  '));
  return report;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  };
  try {
    if (opt('--check')) {
      const problems = checkTree(opt('--check'));
      if (problems.length) {
        console.error('LEAK CHECK FAILED (' + problems.length + '):');
        for (const p of problems) console.error('  ' + p);
        process.exit(1);
      }
      console.log('leak check clean: ' + opt('--check'));
    } else if (opt('--out')) {
      const source = opt('--source') || path.join(__dirname, '..');
      const r = generate(source, opt('--out'));
      console.log('public tree: ' + opt('--out'));
      console.log('  include ' + r.include.length +
        ' / exclude ' + r.exclude.length +
        ' / needsDecision ' + r.needsDecision.length +
        ' (not copied)');
      for (const rel of r.needsDecision) {
        const c = classify(rel);
        console.log('  needsDecision: ' + rel + ' -- ' + c.reason +
          ' [' + c.sendTo + ']');
      }
      const review = RULES.review97_8.filter((f) => r.include.includes(f));
      if (review.length)
        console.log('  97-8 review (included, absolute-path/personal ' +
          'references to clean): ' + review.length + ' files');
    } else {
      console.error('usage: make-public-tree.js --out <dir> [--source <dir>]' +
        ' | --check <dir>');
      process.exit(2);
    }
  } catch (e) {
    console.error('ERROR: ' + e.message);
    process.exit(1);
  }
}

module.exports = { classify, checkTree, generate, listSourceFiles, RULES };
