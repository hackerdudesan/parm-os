'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/DayNotez.prc', 'testapp/PiledCard.prc', 'testapp/doc-mplug-bbs.prc');
/*
 * Pin test for the boot/install isolation hardening (follow-up to
 * §4-118): a single unreadable installed file, or a single corrupt
 * database inside the saved snapshot, must not take the whole
 * device down.
 *
 *   A. launchApp with installedApps = [valid app, 10-byte garbage,
 *      valid .pdb, valid app]: before the fix, parseDbImage threw
 *      on the garbage entry and launchApp itself aborted -- in the
 *      page that meant the Launcher never booted and NO app,
 *      bundled ones included, could start. Now the bad file is
 *      skipped with a warning + error-log entry and the rest
 *      register normally.
 *   B. PalmOS.importDataDbs with a snapshot whose middle database
 *      carries a record with invalid base64: before the fix, atob
 *      threw mid-import and every database after the corrupt one
 *      was lost (and the page's startApp aborted the whole boot).
 *      Now the corrupt database is skipped/logged and the others
 *      import intact.
 */
const assert = require('assert');
const fs = require('fs');
const { CPU68K } = require('../cpu68k');
const { PalmOS } = require('../parmos');
const { launchApp } = require('../prcloader');

const BASE = __dirname + '/../';
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok -', name); }
  catch (e) { console.error('FAIL -', name); console.error(e); process.exitCode = 1; }
}

// ---------- A. launchApp installed-file isolation ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const launcher = fs.readFileSync(BASE + 'bundleApp/Launcher.prc');
  const daynotez = fs.readFileSync(BASE + 'testapp/DayNotez.prc');
  const piled = fs.readFileSync(BASE + 'testapp/PiledCard.prc');
  const doc = fs.readFileSync(BASE + 'testapp/doc-mplug-bbs.prc');
  const garbage = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); // < 78-byte header
  let info = null, threw = null;
  try {
    info = launchApp(cpu, palm, new Uint8Array(launcher), {
      installedApps: [new Uint8Array(daynotez), garbage, new Uint8Array(doc), new Uint8Array(piled)],
      embeddedApps: [],
    });
  } catch (e) { threw = e; }

  test('launchApp completes despite one garbage installed file', () => {
    assert.strictEqual(threw, null);
    assert.ok(info, 'launch info returned');
  });
  test('valid installed apps and the .pdb still register', () => {
    const names = palm.databases.map(d => d.name);
    assert.ok(names.includes('DayNotez'), 'DayNotez registered: ' + names.join(','));
    assert.ok(names.includes('PiledCard'), 'PiledCard registered: ' + names.join(','));
    assert.ok(names.includes('m-plug BBS'), 'm-plug BBS registered: ' + names.join(','));
  });
  test('the skipped file is surfaced as a warning and an error-log entry', () => {
    assert.ok(info.warnings.some(w => w.includes('登録に失敗')), 'warnings: ' + JSON.stringify(info.warnings));
    const entries = palm.exportErrorLog().entries;
    assert.ok(entries.some(e => String(e.detail).includes('登録に失敗')), 'errlog: ' + JSON.stringify(entries).slice(0, 200));
  });
}

// ---------- B. importDataDbs per-database isolation ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const b64 = (s) => Buffer.from(s, 'latin1').toString('base64');
  const snap = {
    v: 1,
    dbs: [
      { name: 'GoodA', type: 'DATA', creator: 'TEST', resourceDb: false, appInfo: null, sortInfo: null,
        records: [{ attr: 0, uniqueID: 11, data: b64('hello') }] },
      { name: 'BadB', type: 'DATA', creator: 'TEST', resourceDb: false, appInfo: null, sortInfo: null,
        records: [{ attr: 0, uniqueID: 12, data: '!!!not-base64!!!' }] },
      { name: 'GoodC', type: 'DATA', creator: 'TEST', resourceDb: false, appInfo: null, sortInfo: null,
        records: [{ attr: 0, uniqueID: 13, data: b64('world') }] },
    ],
    prefs: {},
  };
  let threw = null;
  try { palm.importDataDbs(snap); } catch (e) { threw = e; }

  test('importDataDbs completes despite one corrupt database', () => {
    assert.strictEqual(threw, null);
  });
  test('databases before AND after the corrupt one import intact', () => {
    const out = palm.exportDataDbs();
    const byName = Object.fromEntries(out.dbs.map(d => [d.name, d]));
    assert.ok(byName.GoodA, 'GoodA present');
    assert.ok(byName.GoodC, 'GoodC present (was after the corrupt entry)');
    // Exported chunks carry the heap block's (rounded-up) size, so
    // compare the payload prefix, ignoring trailing zero padding.
    const payload = (d) => Buffer.from(d, 'base64').toString('latin1').replace(/\0+$/, '');
    assert.strictEqual(payload(byName.GoodA.records[0].data), 'hello');
    assert.strictEqual(payload(byName.GoodC.records[0].data), 'world');
  });
  test('the corrupt database is reported in the error log', () => {
    const entries = palm.exportErrorLog().entries;
    // ToDo 599-7: detail is a catalog template; the ja text is
    // 「保存データの復元に失敗 ({name}): {detail}」.
    assert.ok(entries.some(e => e.detail && e.detail.id === 'os.errorLog.restoreFailed' &&
      e.detail.params && e.detail.params.name === 'BadB'),
      'errlog: ' + JSON.stringify(entries).slice(0, 300));
  });
}

console.log(passed === 6 ? 'ALL PASS' : 'DONE with failures');
