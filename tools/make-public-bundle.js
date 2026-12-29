'use strict';
/* make-public-bundle.js -- build the GitHub public bundle from a
 * formal-release commit, never from the working tree.
 *
 * Lesson 2026-12-29: a bundle generated from the working tree was
 * pushed as "internal 394" while already containing candidate-401
 * parmos.js, so the GitHub commit name and file contents diverged.
 * This tool therefore clones the repository, checks out the named
 * commit in the clone, and generates the public tree from that
 * clean checkout only. Uncommitted working-tree changes can never
 * enter the bundle.
 *
 * Steps: clone -> checkout <ref> -> make-public-tree --out ->
 * make-public-tree --check (leak check) -> clean build (node
 * build.js) -> remove build products -> git init + one commit ->
 * git bundle create.
 *
 * Usage:
 *   node tools/make-public-bundle.js --ref <commit> --out <bundle>
 *     [--message <text>] [--keep <dir>]
 * --message defaults to the ref commit's subject line.
 * --keep keeps the generated public tree at <dir> for inspection;
 * otherwise a temporary directory is used and removed.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.join(__dirname, '..');

function fail(msg) {
  console.error('ERROR: ' + msg);
  process.exit(1);
}

function run(cmd, args, cwd) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

function main() {
  const args = process.argv.slice(2);
  const opt = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!args[i].startsWith('--') || args[i + 1] === undefined) {
      fail('usage: node tools/make-public-bundle.js --ref <commit> --out <bundle> [--message <text>] [--keep <dir>]');
    }
    opt[args[i].slice(2)] = args[i + 1];
  }
  if (!opt.ref || !opt.out) {
    fail('--ref and --out are required (the bundle is always built from a named commit, never the working tree)');
  }
  const outBundle = path.resolve(opt.out);
  if (fs.existsSync(outBundle)) fs.rmSync(outBundle);

  // Resolve the ref in this repository first, so a typo fails early.
  let sha, subject;
  try {
    sha = run('git', ['rev-parse', '--verify', opt.ref + '^{commit}'], REPO).trim();
    subject = run('git', ['log', '-1', '--format=%s', sha], REPO).trim();
  } catch (e) {
    fail('cannot resolve ref ' + opt.ref + ' to a commit');
  }
  const message = opt.message || subject;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'parm-public-bundle-'));
  try {
    const clone = path.join(tmp, 'clone');
    run('git', ['clone', '--quiet', REPO, clone], tmp);
    run('git', ['checkout', '--quiet', sha], clone);
    const dirty = run('git', ['status', '--porcelain'], clone).trim();
    if (dirty) fail('clean checkout is dirty:\n' + dirty);

    const tree = opt.keep ? path.resolve(opt.keep) : path.join(tmp, 'public');
    if (opt.keep && fs.existsSync(tree) && fs.readdirSync(tree).length) {
      fail('--keep directory is not empty: ' + tree);
    }
    process.stdout.write(run('node',
      [path.join(clone, 'tools', 'make-public-tree.js'), '--out', tree], clone));
    process.stdout.write(run('node',
      [path.join(clone, 'tools', 'make-public-tree.js'), '--check', tree], clone));

    // Commit the generated tree first, then clean-build it. The
    // build regenerates Preferences.prc with a build timestamp, so
    // building before the commit would make the bundle differ from
    // the source commit; building after keeps the committed tree
    // exactly the public tree of the named commit.
    run('git', ['init', '--quiet', '-b', 'main'], tree);
    run('git', ['add', '-A'], tree);
    run('git', ['-c', 'user.name=YAMADA Tatsushi',
      '-c', 'user.email=yamada@simple-palm.com',
      'commit', '--quiet', '-m', message], tree);
    const files = run('git', ['ls-files'], tree).trim().split('\n').length;
    process.stdout.write(run('node', ['build.js'], tree));
    for (const f of ['index.html', 'parmfont.js']) {
      fs.rmSync(path.join(tree, f), { force: true });
    }
    run('git', ['bundle', 'create', outBundle, '--all'], tree);
    console.log('public bundle: ' + outBundle);
    console.log('  source commit: ' + sha.slice(0, 7) + ' ' + subject);
    console.log('  files: ' + files + ', bundle bytes: ' + fs.statSync(outBundle).size);
    console.log('  commit message: ' + message);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main();
