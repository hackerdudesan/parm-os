'use strict';
/*
 * 比較テスト runner (ToDo 574, user instruction 2026-12-25):
 * launch every app in an apps list on the reference emulator
 * (CloudpilotEmu + the user's ROM) and on Parm OS (headless,
 * sequential resident session), screenshot the settled startup
 * screen on both sides -- and, as part of the test itself,
 * generate the comparison-screen lists (all apps + diffs only)
 * the moment the run finishes, so they can be reported
 * immediately without a separate manual assembly step.
 *
 * This is the capture script that used to be copied into each
 * run's hidden_files compare-test directory, promoted into
 * the harness with the report generation embedded
 * (compare-report.js). Read-only w.r.t. product code.
 *
 * Usage:
 *   node tools/compare/compare-test.js --apps <apps.json> \
 *     --out <capture-dir> [--rom <path>] [--device PalmIIIc] \
 *     [--only label1,label2] [--suffix=-c1] [--no-pim-setup] [--fresh] \
 *     [--title <subtitle>] [--label <yyyymmdd-internal>] \
 *     [--report-dir <dir>] [--classify <file.json>]
 *
 * apps.json: [{label, file, name, type, creator}] with file
 * relative to the repository root. Optional per-app fields
 * (2026-12-25 uploaded-zip candidates): dataFiles: [paths] --
 * same-Creator non-appl databases installed together with the
 * app on both sides; da: true -- a Desk Accessory, launched
 * via DA Launcher on both sides (enable DA Launcher, open over
 * Memo2 / Memo Pad, command bar -> DA list -> row), never
 * standalone. The basic 4 PIM apps launch
 * first (creating the PIM databases on both sides), Launcher /
 * Prefs / acWordCount last, as in the monkey pool order.
 *
 * Outputs in <capture-dir>: shots/<nn>-<label>-{parm,ref,diff}.png,
 * capture-results<suffix>.json, apps.json (copied), and the
 * generated reports report-all.html / report-diff.html /
 * summary.md / summary.json. With --report-dir and --label the
 * standing copies ParmOS比較テスト-起動画面リスト-<label>.html
 * and ParmOS比較テスト-差異あり画面リスト-<label>.html are
 * written there too.
 *
 * Chunked parallel runs (--only + --suffix per chunk) each
 * generate a partial report; when all chunks finish, regenerate
 * the merged report without recapturing:
 *   node tools/compare/compare-report.js --out <capture-dir> ...
 * (newest capture-results*.json wins per app, so per-app reruns
 * supersede chunks). Manual classification overrides live in
 * <capture-dir>/classification.json -- see compare-report.js
 * for the classification rules and what stays manual.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { RefDriver } = require('./ref-driver.js');
const { rgbPng, diffPng, grayHash, inkCount } = require('./png.js');
const { loadResults, loadOverrides, writeReports } = require('./compare-report.js');
const { CPU68K } = require(path.join(ROOT, 'cpu68k.js'));
const { PalmOS, trapName } = require(path.join(ROOT, 'parmos.js'));
const { launchApp, parsePrc, parseDbImage } = require(path.join(ROOT, 'prcloader.js'));
const SYS = new Uint8Array(fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc')));
const BTN = 0xFF0006;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function parseArgs(argv) {
  const args = { device: 'PalmIIIc', pimSetup: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apps') args.apps = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--rom') args.rom = argv[++i];
    else if (a === '--device') args.device = argv[++i];
    else if (a === '--only') args.only = argv[++i].split(',');
    else if (a.startsWith('--suffix=')) args.suffix = a.slice(9);
    else if (a === '--no-pim-setup') args.pimSetup = false;
    else if (a === '--fresh') args.fresh = true;
    else if (a === '--fresh-parm') args.freshParm = true;
    else if (a === '--title') args.title = argv[++i];
    else if (a === '--label') args.label = argv[++i];
    else if (a === '--report-dir') args.reportDir = argv[++i];
    else if (a === '--classify') args.classify = argv[++i];
    else throw new Error('unknown option: ' + a);
  }
  if (!args.apps || !args.out) {
    throw new Error('usage: node compare-test.js --apps <apps.json> --out <capture-dir> [--rom p] [--device d] [--only a,b] [--suffix=-c1] [--no-pim-setup] [--title t] [--label l] [--report-dir d] [--classify f]');
  }
  if (!args.rom) {
    const candidates = [
      process.env.PARM_COMPARE_ROM,
      path.join(process.env.HOME || '', 'workspace/user/files/Palm-IIIc-4.0-en_0_9gu4.rom'),
      path.join(ROOT, 'testapp/real/platform35_3x_enUS.rom'),
    ].filter(Boolean);
    args.rom = candidates.find(p => fs.existsSync(p));
    if (!args.rom) throw new Error('no ROM found; pass --rom <path>');
    if (args.rom.endsWith('platform35_3x_enUS.rom') && args.device === 'PalmIIIc')
      args.device = 'PalmVx';
  }
  return args;
}

function defaultSubtitle() {
  let internal = null;
  try {
    internal = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).internal;
  } catch (_) {}
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  const date = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  return (internal ? 'internal ' + internal + 'テスト前ビルド、' : '') + date + '、開発VM';
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const OUT = path.resolve(args.out);
  fs.mkdirSync(path.join(OUT, 'shots'), { recursive: true });
  const apps = JSON.parse(fs.readFileSync(path.resolve(args.apps), 'utf8'));
  fs.writeFileSync(path.join(OUT, 'apps.json'), JSON.stringify(apps, null, 1));
  for (const a of apps) {
    a.bytes = new Uint8Array(fs.readFileSync(path.join(ROOT, a.file)));
    a.dataBytes = (a.dataFiles || []).map(f =>
      new Uint8Array(fs.readFileSync(path.join(ROOT, f))));
  }
  const DALAUNCHER_FILE = 'bundleApp/DALauncher.prc';
  const DALAUNCHER_BYTES = new Uint8Array(
    fs.readFileSync(path.join(ROOT, DALAUNCHER_FILE)));
  const MEMO_FILE = 'bundleApp/MemoPad.prc';
  const MEMO_BYTES = new Uint8Array(fs.readFileSync(path.join(ROOT, MEMO_FILE)));
  // Installed set for one app: basic PIM (when listed), DA
  // Launcher for DAs, the app itself and its linked data.
  function embeddedFor(app) {
    const seen = new Set();
    const out = [];
    const add = (file, bytes) => {
      if (!seen.has(file)) { seen.add(file); out.push(bytes); }
    };
    for (const l of ['Address2', 'Date2', 'Todo2', 'Memo2']) {
      const p = apps.find(a => a.label === l);
      if (p) add(p.file, p.bytes);
    }
    if (app.da) add(DALAUNCHER_FILE, DALAUNCHER_BYTES);
    add(app.file, app.bytes);
    (app.dataFiles || []).forEach((f, i) => add(f, app.dataBytes[i]));
    return out;
  }
  const pimFirst = ['Address2', 'Date2', 'Todo2', 'Memo2'];
  const last = ['Prefs', 'Launcher', 'acWordCount'];
  const order = [
    ...pimFirst.map(l => apps.find(a => a.label === l)),
    ...apps.filter(a => !pimFirst.includes(a.label) && !last.includes(a.label)),
    ...last.map(l => apps.find(a => a.label === l)),
  ].filter(Boolean);
  const targets = args.only ? order.filter(a => args.only.includes(a.label)) : order;
  const suffix = args.suffix || '';

  // ---------- Parm sequential session ----------
  let cpu = null, palm = null, current = null;
  function runSteps(n) {
    let i = 0;
    while (i < n && cpu && !cpu.halted && !palm.appExited) {
      try { cpu.step(); } catch (e) { if (!cpu.error) cpu.error = e.message; break; }
      i++;
    }
    return i;
  }
  function parmStart(app) {
    const embedded = embeddedFor(app);
    const errorsBefore = palm ? (palm.errorLog || []).length : 0;
    if (palm && cpu && !cpu.error && !palm.appExited && current) {
      cpu.mem[BTN] = 1; runSteps(400000); cpu.mem[BTN] = 0;
      if (!palm.appExited) runSteps(400000);
    }
    let persistent = false;
    if (palm && cpu && !cpu.error) {
      try {
        const resetOpts = {
          installedPrCs: embedded.map(b => parseDbImage(b)),
          nextPrc: parsePrc(app.bytes), systemPrc: parsePrc(SYS),
        };
        const can = palm.canResetAppSession(resetOpts);
        if (can.ok) {
          const reset = palm.resetAppSession(resetOpts);
          if (!reset.ok) throw new Error(reset.reasons.join(', '));
          palm._setScreenMode(8, true);
          persistent = true;
        }
      } catch (e) { persistent = false; }
    }
    if (persistent) {
      launchApp(cpu, palm, app.bytes, { systemBytes: SYS, installedApps: embedded, embeddedApps: embedded });
    } else {
      const seedDbs = palm ? palm.exportDataDbs() : null;
      const resident = palm ? palm.exportResidentState() : null;
      cpu = new CPU68K(); palm = new PalmOS(cpu, resident);
      palm._setScreenMode(8, true);
      if (seedDbs) palm.importDataDbs(seedDbs);
      palm.importResidentStateBeforeLaunch();
      launchApp(cpu, palm, app.bytes, { systemBytes: SYS, installedApps: embedded, embeddedApps: embedded });
      palm.importResidentStateAfterLaunch();
    }
    current = app.label;
    runSteps(1000000);
    return { persistent, errorsBefore };
  }
  function parmFrame() {
    const t = palm._screenTarget();
    const depth = t.depth || 1;
    const pal = palm.screenPaletteRGB();
    const mem = cpu.mem, base = t.base, rowBytes = t.rowBytes;
    const ppb = 8 / depth, mask = (1 << depth) - 1;
    const gray = Buffer.alloc(160 * 160), rgb = Buffer.alloc(160 * 160 * 3);
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
      let v;
      if (depth === 8) v = mem[base + y * rowBytes + x];
      else if (depth === 1) v = (mem[base + y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
      else {
        const byte = mem[base + y * rowBytes + ((x * depth) >> 3)];
        v = (byte >> (8 - depth - (x % ppb) * depth)) & mask;
      }
      const c = pal[v] || [0, 0, 0];
      const i = y * 160 + x;
      rgb[i * 3] = c[0]; rgb[i * 3 + 1] = c[1]; rgb[i * 3 + 2] = c[2];
      gray[i] = Math.round(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]);
    }
    return { gray, rgb, depth, hash: grayHash(gray), ink: inkCount(gray) };
  }
  function parmWaitStable(maxSteps = 4000000) {
    let last = null, same = 0, spent = 0;
    while (spent < maxSteps) {
      runSteps(200000); spent += 200000;
      const h = parmFrame().hash;
      if (h === last) { if (++same >= 3) return { stable: true, steps: spent }; }
      else { same = 0; last = h; }
      if (cpu.halted || cpu.error || palm.appExited) return { stable: true, steps: spent, dead: true };
    }
    return { stable: false, steps: spent };
  }
  function parmStatus(errorsBefore) {
    const errs = palm.errorLog || [];
    return {
      depth: palm.screenDepth,
      form: palm.activeForm ? palm.activeForm.id : null,
      appExited: !!palm.appExited, cpuError: cpu.error || null, halted: !!cpu.halted,
      newErrors: errs.slice(errorsBefore).slice(0, 6).map(e => ({ kind: e.kind, detail: String(e.detail || '').slice(0, 160), count: e.count || 1 })),
      unimplemented: [...new Set((palm.trapLog || []).map(t => '$' + t.trap.toString(16).toUpperCase() + ' ' + (t.name || trapName(t.trap))))],
    };
  }

  function parmTap(x, y) {
    cpu.mem[BTN - 6] = 1; cpu.w16(BTN - 4, x); cpu.w16(BTN - 2, y);
    runSteps(600000);
    cpu.mem[BTN - 6] = 0; cpu.w16(BTN - 4, x); cpu.w16(BTN - 2, y);
    runSteps(600000);
  }
  // DA launch on Parm via DA Launcher (user instruction
  // 2026-12-25): enable DA Launcher, switch to Memo2, command
  // bar -> Launch DA -> pick the DA's row. Returns launch info.
  async function parmLaunchDa(app) {
    const synth = (label, file, bytes) =>
      ({ label, file, bytes, dataFiles: app.dataFiles, dataBytes: app.dataBytes, da: true });
    parmStart(synth('DALauncher', DALAUNCHER_FILE, DALAUNCHER_BYTES));
    parmWaitStable(2000000);
    const running = palm.activeForm &&
      palm.activeForm.objects.find(o => o.id === 1201);
    if (running && running.bounds && !(palm.notifyRegs || []).length)
      parmTap(running.bounds.x + (running.bounds.w >> 1),
        running.bounds.y + (running.bounds.h >> 1));
    const daOn = (palm.notifyRegs || []).length > 0;
    const memo = apps.find(a => a.label === 'Memo2') ||
      synth('Memo2', MEMO_FILE, MEMO_BYTES);
    // Memo2 must see the DA + DA Launcher installed too.
    parmStart({ ...memo, da: true,
      dataFiles: [...(memo.dataFiles || []), app.file, ...(app.dataFiles || [])],
      dataBytes: [...(memo.dataBytes || []), app.bytes, ...(app.dataBytes || [])] });
    parmWaitStable(2000000);
    let listItems = null, row = -1;
    if (daOn) {
      if (!palm.cmdBar || !palm.cmdBar.displayed) {
        palm.pressCommandButton(); runSteps(600000);
      }
      parmTap(150, 152); // Launch DA, rightmost command-bar slot
      await sleep(700); // feedback strip expiry -> notify dispatch
      runSteps(600000);
      const lst = palm.activeForm &&
        palm.activeForm.objects.find(o => o.items && o.items.length);
      if (lst) {
        listItems = lst.items.slice();
        row = lst.items.indexOf(app.name);
        if (row >= 0)
          parmTap(lst.bounds.x + 27, lst.bounds.y + row * 11 + 5);
      }
    }
    return { daOn, listItems, row,
      form: palm.activeForm ? palm.activeForm.id : null };
  }

  // ---------- reference color frame ----------
  function refColorFrame(ref) {
    const frame = ref.raw.getFrame();
    const { bpp, bytesPerLine, lines, lineWidth, buffer } = frame;
    const rgb = Buffer.alloc(160 * 160 * 3);
    if (bpp === 24) {
      for (let y = 0; y < Math.min(160, lines); y++) for (let x = 0; x < Math.min(160, lineWidth); x++) {
        const o = y * bytesPerLine + x * 4, i = (y * 160 + x) * 3;
        rgb[i] = buffer[o]; rgb[i + 1] = buffer[o + 1]; rgb[i + 2] = buffer[o + 2];
      }
    } else {
      const g = ref.grabFrame().gray;
      for (let i = 0; i < 160 * 160; i++) rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = g[i];
    }
    return rgb;
  }
  function withTimeout(p, ms, label) {
    return Promise.race([p, sleep(ms).then(() => { throw new Error(label + ' timeout ' + ms + 'ms'); })]);
  }

  const rom = fs.readFileSync(args.rom);
  const t0 = Date.now();
  // --fresh (2026-12-25 candidate waves): reboot the reference
  // and start a fresh Parm session per app, basic 4 PIM first
  // each time. Sequential sessions contaminate each other with
  // uncurated candidates (modal alerts left up on the reference,
  // resident-state carry-over on Parm: AeroPlayer onward all
  // captured the same reference screen in the first attempt).
  let ref = null;
  async function bootRef() {
    if (ref) await ref.stop();
    const r = new RefDriver();
    await r.boot(rom, args.device);
    await r.breakthroughSetup();
    return r;
  }
  async function pimSetupBoth(ref) {
    if (!args.pimSetup) return;
    for (const l of pimFirst) {
      const a = apps.find(x => x.label === l);
      if (!a) continue;
      try {
        await withTimeout(ref.launch(Buffer.from(a.bytes)), 30000, 'ref pim setup');
        await ref.waitStable(6000);
      } catch (e) { console.log('  ref pim setup', l, String(e && e.message || e)); }
      try { parmStart(a); parmWaitStable(2000000); }
      catch (e) { console.log('  parm pim setup', l, String(e && e.message || e)); cpu = null; palm = null; current = null; }
    }
  }
  ref = await bootRef();
  console.log('ref boot+setup', ((Date.now() - t0) / 1000).toFixed(1) + 's',
    JSON.stringify(ref.setupLog.map(s => s.changed)));
  fs.writeFileSync(path.join(OUT, 'shots', '00-ref-post-setup.png'),
    rgbPng(refColorFrame(ref), 160, 160));
  await pimSetupBoth(ref);

  // Reference launch for one app, with stale-screen recovery:
  // if the frame hash is unchanged by the launch (Fatal Alert
  // left up, resident FEP modal, ...), reboot the reference,
  // redo PIM setup, and retry once. Gated on --fresh-parm so
  // curated sequential runs keep their exact behaviour.
  async function refLaunchApp(app, rec) {
    const preHash = ref.grabFrame().hash;
    const attempt = async () => {
      await ref.waitStable(3000);
      await sleep(500);
      for (const b of app.dataBytes || []) {
        try {
          await withTimeout(ref.install(Buffer.from(b)), 30000, 'ref data install');
        } catch (e) {
          // A data database the reference rejects (already
          // present, oversized dictionary pdb, ...) must not
          // abort the app launch itself.
          rec.refDataInstallError = String(e && e.message || e);
        }
      }
      if (app.da) {
        for (const b of [DALAUNCHER_BYTES, app.bytes]) {
          try {
            await withTimeout(ref.install(Buffer.from(b)), 30000, 'ref da install');
          } catch (e) { rec.refDataInstallError = String(e && e.message || e); }
        }
        try {
          await withTimeout(ref.launch(Buffer.from(DALAUNCHER_BYTES)), 30000, 'ref dalauncher launch');
        } catch (e) {
          await withTimeout(ref.launchByName('DA Launcher'), 30000, 'ref dalauncher launchByName');
        }
        await ref.waitStable(8000);
        await ref.tap(46, 45); // Running toggle
        await ref.waitStable(5000);
        try {
          await withTimeout(ref.launch(Buffer.from(MEMO_BYTES)), 30000, 'ref memo launch');
        } catch (e) {
          await withTimeout(ref.launchByName('Memo2'), 30000, 'ref memo launchByName');
        }
        await ref.waitStable(8000);
        await ref.key(0x0106); // vchrCommand: open command bar
        await sleep(800);
        await ref.tap(150, 152); // Launch DA slot
        await sleep(1200);
        await ref.waitStable(5000);
        await ref.tap(110, 145); // DA list popup (bottom-right) first row
        rec.refDaLaunch = { row: 0 };
      } else {
        try {
          await withTimeout(ref.launch(Buffer.from(app.bytes)), 30000, 'ref launch');
        } catch (e1) {
          await sleep(2000);
          try {
            await withTimeout(ref.launch(Buffer.from(app.bytes)), 30000, 'ref launch retry');
          } catch (e2) {
            // Same-name database already installed (variants):
            // launch the installed copy by name.
            await withTimeout(ref.launchByName(app.name), 30000, 'ref launchByName');
          }
        }
      }
      rec.refWait = await ref.waitStable(8000);
    };
    await attempt();
    if (args.freshParm && ref.grabFrame().hash === preHash) {
      rec.refRelaunchedAfterStale = true;
      // Fatal Alert recovery without a new emulator instance
      // (rebooting in-process leaks the old WASM instance and
      // its UI init times out): tap Reset, replay Setup, redo
      // PIM setup, retry. Fall back to a fresh instance only
      // if the frame never changes.
      const staleHash = ref.grabFrame().hash;
      await ref.tap(80, 148); // Fatal Alert Reset button
      await sleep(3000);
      await ref.waitStable(10000);
      if (ref.grabFrame().hash !== staleHash) {
        await ref.breakthroughSetup();
      } else {
        ref = await bootRef();
      }
      await pimSetupBoth(ref);
      await attempt();
    }
  }

  const results = [];
  const resultPath = path.join(OUT, 'capture-results' + suffix + '.json');
  for (let idx = 0; idx < targets.length; idx++) {
    const app = targets[idx];
    const slug = String(apps.indexOf(app) + 1).padStart(2, '0') + '-' +
      app.label.replace(/[^A-Za-z0-9]+/g, '_');
    const rec = { n: apps.indexOf(app) + 1, label: app.label, file: app.file, name: app.name, creator: app.creator, slug };
    const tApp = Date.now();
    if (args.fresh && idx > 0) {
      ref = await bootRef();
      cpu = null; palm = null; current = null;
      await pimSetupBoth(ref);
    } else if (args.freshParm && idx > 0) {
      // Fresh Parm session per app (basic 4 PIM first, as in
      // the probe); the reference stays sequential but reboots
      // after a Fatal Alert / suspend (AeroPlayer, 2026-12-25:
      // every later capture was the same Fatal Alert screen).
      if (ref.status().suspended) {
        ref = await bootRef();
        cpu = null; palm = null; current = null;
        await pimSetupBoth(ref);
      } else {
        cpu = null; palm = null; current = null;
        for (const l of pimFirst) {
          const a = apps.find(x => x.label === l);
          if (!a) continue;
          try { parmStart(a); parmWaitStable(2000000); }
          catch (e) { cpu = null; palm = null; current = null; }
        }
      }
    }
    try { await refLaunchApp(app, rec); }
    catch (e) { rec.refLaunchError = String(e && e.message || e); }
    try {
      const rf = ref.grabFrame();
      rec.ref = { hash: rf.hash, ink: rf.ink, depth: rf.depth, ...ref.status() };
      rec._refGray = rf.gray;
      fs.writeFileSync(path.join(OUT, 'shots', slug + '-ref.png'),
        rgbPng(refColorFrame(ref), 160, 160));
    } catch (e) { rec.refGrabError = String(e && e.message || e); }
    try {
      let st;
      if (app.da) {
        const errorsBefore = palm ? (palm.errorLog || []).length : 0;
        rec.parmDaLaunch = await parmLaunchDa(app);
        st = { persistent: false, errorsBefore };
        if (!rec.parmDaLaunch.daOn || rec.parmDaLaunch.row < 0)
          rec.parmLaunchError = 'DAをDA Launcherから起動できず: ' +
            JSON.stringify(rec.parmDaLaunch);
      } else {
        st = parmStart(app);
      }
      rec.parmPersistent = st.persistent;
      rec.parmWait = parmWaitStable();
      const pf = parmFrame();
      rec.parm = { hash: pf.hash, ink: pf.ink, ...parmStatus(st.errorsBefore) };
      fs.writeFileSync(path.join(OUT, 'shots', slug + '-parm.png'), rgbPng(pf.rgb, 160, 160));
      rec._parmGray = pf.gray;
    } catch (e) {
      rec.parmLaunchError = String(e && e.message || e);
      cpu = null; palm = null; current = null;
    }
    if (rec._refGray && rec._parmGray) {
      let diff = 0, big = 0;
      for (let i = 0; i < 160 * 160; i++) {
        const d = Math.abs(rec._parmGray[i] - rec._refGray[i]);
        if (d > 0) diff++;
        if (d > 32) big++;
      }
      rec.diffPixels = diff; rec.diffPct = +(diff / 256).toFixed(2);
      rec.bigDiffPixels = big; rec.bigDiffPct = +(big / 256).toFixed(2);
      fs.writeFileSync(path.join(OUT, 'shots', slug + '-diff.png'),
        diffPng(rec._parmGray, rec._refGray, 160, 160));
    }
    delete rec._refGray; delete rec._parmGray;
    rec.sec = +((Date.now() - tApp) / 1000).toFixed(1);
    results.push(rec);
    fs.writeFileSync(resultPath, JSON.stringify(results, null, 1));
    console.log(`${idx + 1}/${targets.length} ${app.label}: diff=${rec.diffPct}% big=${rec.bigDiffPct}% ` +
      `parmInk=${rec.parm && rec.parm.ink} refInk=${rec.ref && rec.ref.ink} ` +
      `parmExit=${rec.parm && rec.parm.appExited} cpuErr=${rec.parm && rec.parm.cpuError} ` +
      `refSusp=${rec.ref && rec.ref.suspended} ${rec.sec}s` +
      (rec.refLaunchError ? ' refErr=' + rec.refLaunchError : '') +
      (rec.parmLaunchError ? ' parmErr=' + rec.parmLaunchError : ''));
  }
  console.log('DONE', results.length, 'apps in', ((Date.now() - t0) / 1000).toFixed(0) + 's');

  // ToDo 574: the report is part of the test. Generate the
  // comparison-screen lists (all + diffs only) and the summary
  // now, from every capture-results*.json in the output
  // directory, so chunked runs merge and the lists are ready to
  // send as soon as the test finishes.
  const { counts, total, paths } = writeReports({
    outDir: OUT,
    apps: apps.map(({ bytes, ...rest }) => rest),
    results: loadResults(OUT),
    overrides: loadOverrides(OUT, args.classify),
    subtitle: args.title || defaultSubtitle(),
    label: args.label,
    reportDir: args.reportDir,
  });
  console.log('比較テスト報告を生成: 一致 ' + counts.match +
    ' / 差異あり ' + counts.diff + ' / 起動不可（仕様） ' + counts.spec +
    (counts.unknown ? ' / 未確認 ' + counts.unknown : '') +
    (counts.approved ? ' / 問題なし（ユーザー確認済み） ' + counts.approved : '') +
    ' / 合計 ' + total);
  for (const [k, v] of Object.entries(paths)) console.log('  ' + k + ': ' + v);
  process.exit(0);
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
