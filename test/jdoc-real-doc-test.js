'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/doc-ascii24.prc', 'testapp/doc-mplug-bbs.prc');
/*
 * §4-118 (ToDo 67): J-DOC Reader and REAL user DOC files.
 *
 * User report 2026-12-01: with two DOC documents installed, the
 * document list showed a single entry with a garbage size
 * ("2147..."), and opening a document showed a blank screen (the
 * error log filled with a divide by zero). Reproduced headlessly
 * with the user's own files (testapp/doc-mplug-bbs.prc: "m-plug
 * BBS", 4,026 B, 3 records; testapp/doc-ascii24.prc: "ASCII24 -..."
 * in Shift-JIS, 18,609 B, 8 records; both PDB record databases,
 * type 'TEXt', creator 'REAd'). Three defects combined:
 *
 *   1. An installed .pdb went through parsePrc, which reads every
 *      database file as a RESOURCE database: the 8-byte record
 *      entries were read at the 10-byte resource stride, producing
 *      garbage "resources" with nonsense offsets, and the file
 *      registered with resourceDb=true and ZERO records. J-DOC's
 *      list then showed DmDatabaseSize totals summed over those
 *      garbage offsets (0x80000000-scale numbers, displayed like
 *      "2147484k" -- the phone's "2147:" entry), and opening a
 *      document got NULL from every DmQueryRecord, read a zero
 *      DOC header (numRecs 0) and divided by zero at PC=0x1031f6
 *      -- the same crash shape as the §4-79 poisoned snapshot,
 *      with a different cause. Fix: prcloader's parseDbImage
 *      branches on the header's resource flag; a record database
 *      is parsed as one and PalmOS._registerPdbDb materializes
 *      its records as heap chunks, like DmCreateDatabaseFromImage
 *      does. The database is file-backed (the host page persists
 *      the file), so exportDataDbs skips it.
 *   2. DmDatabaseSize's data-database total added the 78-byte
 *      file-image header. The reference device's figure excludes
 *      it: on the real ROM J-DOC lists "m-plug BBS" (3,922 payload
 *      bytes) as "4k", which under its ceil(bytes/1000) formatting
 *      requires totalBytes <= 4000, not 4,024. The +78 is gone.
 *   3. (Host page, pinned in doc-install-page-test.js) the install
 *      registry keyed files by creator, so the second 'REAd'
 *      document silently replaced the first -- the "only one
 *      document" half of the report.
 *
 * Reference behaviour (CloudpilotEmu + the OS 3.5 ROM, same two
 * files installed): the list shows "About J-DOC Reader 5k",
 * "ASCII24 - ... 19k", "m-plug BBS 4k", and both documents open
 * and render their text. This test pins exactly that on Parm.
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(BASE, 'parmos.js'));
const { virtualRun } = require('./vclock.js');
const { launchApp } = require(path.join(BASE, 'prcloader.js'));
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const D = path.join(BASE, 'bundleApp') + '/';
const T = path.join(BASE, 'testapp') + '/';
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const installed = [new Uint8Array(fs.readFileSync(T + '../bundleApp/Launcher.prc')),
  new Uint8Array(fs.readFileSync(T + 'JDocReader.prc')),
  new Uint8Array(fs.readFileSync(T + 'doc-mplug-bbs.prc')),
  new Uint8Array(fs.readFileSync(T + 'doc-ascii24.prc'))];
const jdocBytes = new Uint8Array(fs.readFileSync(T + 'JDocReader.prc'));

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const drawn = [];
  const origDraw = palm.traps[0xA220]; // WinDrawChars
  palm.traps[0xA220] = (os) => { drawn.push(os.readStrLen(os.a32(0), os.a16(4))); return origDraw(os); };
  launchApp(cpu, palm, jdocBytes, { systemBytes, installedApps: installed });
  const PEN = 0xFF0000;
  const run = virtualRun(cpu, palm, { base: 0 });
  function setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); }
  function tap(x, y, hold, after) { setPen(x, y, true); run(hold || 150000); setPen(x, y, false); run(after || 3000000); }
  run(30000000);
  if (palm.alert) { const b = palm.alert.buttons[0]; tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 150000, 10000000); }
  run(10000000);
  return { cpu, palm, drawn, tap, run };
}

// ---------- boot A: the list, then open "m-plug BBS" ----------
{
  const { palm, drawn, tap, run } = boot();
  const mpl = palm.databases.find(d => d.name === 'm-plug BBS');
  check('m-plug BBS registered as a data database (not a resource DB)', !!mpl && mpl.resourceDb === false && !mpl.prc,
    mpl ? 'resDb=' + mpl.resourceDb : 'missing');
  check('m-plug BBS carries its 3 records', !!mpl && mpl.records.length === 3, mpl && mpl.records.length);
  const asc = palm.databases.find(d => d.name.startsWith('ASCII24'));
  check('ASCII24 registered as a data database with its 8 records', !!asc && asc.resourceDb === false && asc.records.length === 8,
    asc && asc.records.length);
  check('list form (1000) reached', !!palm.activeForm && palm.activeForm.id === 1000, palm.activeForm && palm.activeForm.id);
  check('list shows About J-DOC Reader at 5k', drawn.includes('About J-DOC Reader') && drawn.includes('5k'),
    JSON.stringify(drawn.filter(s => s.includes('k'))));
  check('list shows m-plug BBS at 4k (reference figure)', drawn.includes('m-plug BBS') && drawn.includes('4k'));
  check('list shows ASCII24 at 19k (reference figure)', drawn.some(s => s.startsWith('ASCII24 - ')) && drawn.includes('19k'));
  check('no garbage sizes in the list', !drawn.some(s => /^2147/.test(s)), JSON.stringify(drawn.filter(s => /k$/.test(s))));
  drawn.length = 0;
  tap(75, 38, 150000, 8000000); run(10000000); // the m-plug BBS row (sorted third)
  check('m-plug BBS opens the document form (1200)', !!palm.activeForm && palm.activeForm.id === 1200,
    palm.activeForm && palm.activeForm.id);
  check('m-plug BBS document text renders', drawn.some(s => s.includes('http://www10.big.or.jp')),
    JSON.stringify(drawn.slice(0, 6)));
  check('no errors opening m-plug BBS (was: divide by zero @PC=0x1031f6)', palm.errorLog.length === 0,
    JSON.stringify(palm.errorLog.map(e => e.detail)));
  check('no unimplemented traps', palm.trapLog.length === 0, palm.trapLog.map(t => trapName(t.trap)).join(','));
}

// ---------- boot B: open the ASCII24 document ----------
{
  const { palm, drawn, tap, run } = boot();
  drawn.length = 0;
  tap(75, 27, 150000, 8000000); run(10000000); // the ASCII24 row (sorted second)
  check('ASCII24 opens the document form (1200)', !!palm.activeForm && palm.activeForm.id === 1200,
    palm.activeForm && palm.activeForm.id);
  check('ASCII24 document text renders', drawn.some(s => s.includes('[LINK]ASCII24')) && drawn.some(s => s.includes('http://www.ascii.co.jp')),
    JSON.stringify(drawn.slice(0, 6)));
  check('no errors opening ASCII24', palm.errorLog.length === 0, JSON.stringify(palm.errorLog.map(e => e.detail)));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
