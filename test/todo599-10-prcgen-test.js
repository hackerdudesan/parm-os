'use strict';
/*
 * ToDo 599-10: localized PRC generation tool (layer B).
 *
 *  1. Extraction: i18n/app-strings.json matches a fresh extraction
 *     from the seven source PRCs (IDs unique, English originals
 *     unchanged, version/build stamps excepted), and every app
 *     contributes translatable entries incl. its tAIN display
 *     name (Prefs/Launcher/System have no tAIN).
 *  2. Identity generation (no translations): every resource of
 *     every generated PRC is byte-identical to the source, and
 *     name/type/creator/version are preserved.
 *  3. Dummy generation (every translatable string prefixed with
 *     Ü, a Palm Latin character): re-extracting the generated
 *     PRCs yields Ü + English for every translatable entry and
 *     the original text for every untranslatable one; resources
 *     without translatable strings stay byte-identical.
 *  4. Encoding: a translation containing Ž (outside the 599-8
 *     Palm Latin repertoire) fails generation.
 *  5. Boot: the four dummy PIM PRCs launch in Parm OS against
 *     databases created by the original apps (MemoDB seeded with
 *     one record), show the prefixed form title, keep the
 *     database names, and preserve the seeded record.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const tool = require(path.join(ROOT, 'tools/i18n-prc.js'));
const { parsePrc } = require(path.join(ROOT, 'prcloader.js'));
const { CPU68K } = require(path.join(ROOT, 'cpu68k.js'));
const { PalmOS } = require(path.join(ROOT, 'parmos.js'));
const { launchApp } = require(path.join(ROOT, 'prcloader.js'));
const { virtualRun } = require(path.join(__dirname, 'vclock.js'));

let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const bytesEqual = (a, b) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

const { entries, perApp } = tool.extractAll();
const table = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'i18n/app-strings.json'), 'utf8'));

// ---- 1: extraction / table agreement ----
check('table format', table.format === 'parmos-i18n-app-strings/1');
check('entry count matches fresh extraction',
  table.entries.length === entries.length,
  table.entries.length + ' vs ' + entries.length);
{
  const ids = new Set(table.entries.map(e => e.id));
  check('ids unique', ids.size === table.entries.length);
  const fresh = new Map(entries.map(e => [e.id, e]));
  const drift = table.entries.filter(e => {
    const f = fresh.get(e.id);
    return !f || (e.reason !== 'version-stamp' && e.en !== f.en) ||
      e.translatable !== f.translatable;
  });
  check('no drift between table and source PRCs', drift.length === 0,
    drift.slice(0, 3).map(e => e.id).join(','));
}
for (const app of tool.APPS) {
  const mine = entries.filter(e => e.app === app.key && e.translatable);
  check(app.key + ' has translatable entries', mine.length > 0,
    String(mine.length));
}
for (const key of ['address', 'datebook', 'todo', 'memo']) {
  const tain = entries.find(e =>
    e.app === key && e.context.resourceType === 'tAIN');
  check(key + ' tAIN display name extracted',
    !!tain && tain.translatable && tain.en.length > 0, tain && tain.en);
}

// ---- 2: identity generation ----
for (const app of tool.APPS) {
  const out = tool.generatePrc(app.key, perApp, {});
  const src = perApp.get(app.key).parsed;
  const gen = parsePrc(out);
  const sameHeader = ['name', 'type', 'creator', 'version']
    .every(f => gen[f] === src[f]);
  const sameResources = gen.resources.length === src.resources.length &&
    gen.resources.every((r, i) =>
      r.type === src.resources[i].type && r.id === src.resources[i].id &&
      bytesEqual(gen.data(r), src.data(src.resources[i])));
  check(app.key + ' identity generation is resource-identical',
    sameHeader && sameResources);
}

// ---- 3: dummy generation ----
const dummyTexts = {};
for (const e of entries)
  if (e.translatable) dummyTexts[e.id] = 'Ü' + e.en;
const dummyPrcs = {};
for (const app of tool.APPS) {
  // Prefs panel names live in code slots (599-12): the Ü dummy
  // overflows the 7-byte Formats slot, and generation must
  // refuse rather than truncate.
  if (app.key === 'prefs') {
    let threw = false;
    try { tool.generatePrc(app.key, perApp, dummyTexts); }
    catch (e) { threw = /does not fit code slot/.test(e.message); }
    check('prefs dummy: code-slot overflow refused', threw);
    const fitTexts = { ...dummyTexts,
      'app.prefs.tFRM.1000.obj2.text': 'Formate',
      'app.prefs.tFRM.2000.obj2.text': 'Sprache',
      'app.prefs.tFRM.3000.obj2.text': 'System',
      'app.prefs.tFRM.4000.obj2.text': 'Lizenzen' };
    dummyPrcs[app.key] = tool.generatePrc(app.key, perApp, fitTexts);
    check('prefs dummy: code slots patched in place',
      Buffer.from(dummyPrcs[app.key]).toString('latin1')
        .includes('Formate\0Sprache\0\0System\0Lizenzen\0'));
    continue;
  }
  const out = tool.generatePrc(app.key, perApp, dummyTexts);
  dummyPrcs[app.key] = out;
  const src = perApp.get(app.key).parsed;
  const gen = parsePrc(out);
  // Resources without translatable strings: byte-identical.
  const targetRes = new Set(perApp.get(app.key).resources
    .filter(r => r.ex.slots.some(s => s.translatable))
    .map(r => r.res.type + '/' + r.res.id));
  const untouchedOk = gen.resources.every((r, i) =>
    targetRes.has(r.type + '/' + r.id) ||
    bytesEqual(gen.data(r), src.data(src.resources[i])));
  check(app.key + ' dummy: untouched resources byte-identical',
    untouchedOk);
  // Re-extract: translatable = Ü+en, untranslatable = en.
  let ok = true, bad = '';
  for (const r of gen.resources) {
    if (!perApp.get(app.key).resources.some(t => t.res.type === r.type && t.res.id === r.id))
      continue;
    const ex = tool.extractResource(r.type, gen.data(r));
    for (const s of ex.slots) {
      const id = 'app.' + app.key + '.' + r.type + '.' + r.id + '.' + s.slot;
      const orig = entries.find(e => e.id === id);
      if (!orig) { ok = false; bad = 'unknown ' + id; continue; }
      const want = orig.translatable ? 'Ü' + orig.en : orig.en;
      if (s.en !== want) { ok = false; bad = id; }
    }
  }
  check(app.key + ' dummy: strings round-trip', ok, bad);
  check(app.key + ' dummy: header preserved',
    ['name', 'type', 'creator', 'version']
      .every(f => gen[f] === src[f]));
}

// ---- 4: encoding failure ----
{
  let threw = false;
  try {
    tool.generatePrc('memo', perApp,
      { 'app.memo.tAIN.1000.name': 'ŽMemo' });
  } catch (e) { threw = /unencodable/.test(e.message); }
  check('Ž translation fails generation', threw);
}

// ---- 5: boot dummy PIMs against existing databases ----
const sysBytes = dummyPrcs.system;
for (const [key, srcFile] of [
  ['address', 'AddressBook.prc'], ['datebook', 'Datebook.prc'],
  ['todo', 'ToDo.prc'], ['memo', 'MemoPad.prc'],
]) {
  // Original app creates its database(s).
  let cpu = new CPU68K(), palm = new PalmOS(cpu);
  launchApp(cpu, palm,
    new Uint8Array(fs.readFileSync(path.join(ROOT, 'bundleApp', srcFile))),
    { systemBytes: new Uint8Array(
        fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'))) });
  virtualRun(cpu, palm, { base: 0 })(800000);
  const snap = JSON.parse(JSON.stringify(palm.exportDataDbs()));
  const dbNames = snap.dbs.map(d => d.name);
  if (key === 'memo') {
    const memoDb = snap.dbs.find(d => d.name === 'MemoDB');
    memoDb.records.push({
      attr: 0, uniqueID: 1,
      data: Buffer.from('Seeded memo text\0', 'latin1').toString('base64'),
    });
  }
  // Dummy localized app against the same databases.
  cpu = new CPU68K(); palm = new PalmOS(cpu);
  palm.importDataDbs(snap);
  launchApp(cpu, palm, dummyPrcs[key], { systemBytes: sysBytes });
  virtualRun(cpu, palm, { base: 0 })(800000);
  const titles = [...palm.forms.values()]
    .flatMap(f => f.objects.filter(o => o.type === 9).map(o => o.text));
  check(key + ' dummy boots, prefixed title, no fatal',
    !palm.fatalStop && !cpu.error &&
    titles.some(t => t.startsWith('Ü')),
    titles.join('|'));
  const snap2 = palm.exportDataDbs();
  check(key + ' database names unchanged',
    JSON.stringify(snap2.dbs.map(d => d.name)) === JSON.stringify(dbNames),
    snap2.dbs.map(d => d.name).join(','));
  if (key === 'memo') {
    const memoDb = snap2.dbs.find(d => d.name === 'MemoDB');
    const rec = memoDb.records[0];
    const text = rec
      ? Buffer.from(rec.data, 'base64').toString('latin1') : '';
    check('seeded memo record preserved',
      memoDb.records.length === 1 && text.startsWith('Seeded memo text'),
      JSON.stringify(text));
  }
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
