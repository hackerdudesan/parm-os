'use strict';
/*
 * Parm OS compare harness (stage 1, minimal configuration).
 *
 * Runs the same .prc on the reference emulator (CloudpilotEmu, OS 3.5
 * ROM, Palm Vx by default) and on Parm OS's headless harness, drives
 * both through the same scenario steps, and writes an HTML report with
 * per-checkpoint screen comparisons (Parm | reference | diff).
 *
 * Usage:
 *   node tools/compare/run-compare.js <app.prc> [--scenario <file.json>]
 *       [--device PalmVx] [--rom <path>] [--parm-depth 1|2|4|8]
 *       [--out <dir>]
 *
 * Output: tools/compare/out/<app>-<YYYYMMDD-HHmmss>/report.html
 *         (+ per-checkpoint PNGs and result.json)
 *
 * Report IDs: every checkpoint carries an ID (C01, C02, ... in
 * scenario order), shown in its report section, used as the HTML
 * anchor (#C02 jumps to it) and stored in result.json, so a place
 * in the report can be cited as "<app> C02". (explore-compare.js
 * uses S01... for steps and T01... for coverage targets.)
 *
 * Scenario JSON: { "steps": [ ... ] } with steps
 *   {"launch": true}
 *   {"waitStable": {"timeoutMs": 10000}}   (or {"waitStable": true})
 *   {"tap": [x, y]}
 *   {"button": "down", "holdMs": 150}     (up/down/cal/phone/todo/notes/power/cradle)
 *   {"key": "a"}                          (single char, or a numeric key code)
 *   {"waitMs": 500}
 *   {"checkpoint": "name"}
 * With no --scenario, the default is launch -> waitStable -> checkpoint
 * "launch". See README.md for the GPL/licensing note about the
 * reference emulator package.
 */

const fs = require('fs');
const path = require('path');
const { ParmDriver } = require('./parm-driver.js');
const { RefDriver } = require('./ref-driver.js');
const { grayPng, diffPng } = require('./png.js');

const ROOT = path.join(__dirname, '..', '..');
const DEFAULT_ROM = path.join(ROOT, 'testapp', 'real', 'platform35_3x_enUS.rom');

function parseArgs(argv) {
  const args = { device: 'PalmVx', rom: DEFAULT_ROM };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--scenario') args.scenario = argv[++i];
    else if (a === '--device') args.device = argv[++i];
    else if (a === '--rom') args.rom = argv[++i];
    else if (a === '--parm-depth') args.parmDepth = parseInt(argv[++i], 10);
    else if (a === '--out') args.out = argv[++i];
    else if (a.startsWith('--')) throw new Error('unknown option: ' + a);
    else if (!args.prc) args.prc = a;
    else throw new Error('unexpected argument: ' + a);
  }
  if (!args.prc) throw new Error('usage: node run-compare.js <app.prc> [--scenario f.json] [--device PalmVx] [--rom path] [--parm-depth N] [--out dir]');
  if (args.parmDepth !== undefined && ![1, 2, 4, 8].includes(args.parmDepth)) {
    throw new Error('--parm-depth must be one of 1, 2, 4, 8');
  }
  return args;
}

function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const tStart = Date.now();
  const prcPath = path.resolve(args.prc);
  const prcBytes = fs.readFileSync(prcPath);
  const appName = path.basename(prcPath).replace(/\.prc$/i, '').replace(/[^A-Za-z0-9_.-]+/g, '_');
  const romBytes = fs.readFileSync(path.resolve(args.rom));

  let scenario;
  if (args.scenario) {
    scenario = JSON.parse(fs.readFileSync(path.resolve(args.scenario), 'utf8'));
  } else {
    scenario = { steps: [{ launch: true }, { waitStable: { timeoutMs: 10000 } }, { checkpoint: 'launch' }] };
  }
  const steps = scenario.steps || [];
  if (!steps.some(s => s.launch)) steps.unshift({ launch: true });

  const outDir = args.out ? path.resolve(args.out)
    : path.join(__dirname, 'out', `${appName}-${stamp(new Date())}`);
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`[compare] app: ${prcPath} (${prcBytes.length} bytes)`);
  console.log(`[compare] rom: ${path.resolve(args.rom)}  device: ${args.device}`);
  console.log(`[compare] out: ${outDir}`);

  // ---- reference side: boot + first-boot Setup breakthrough ----
  const ref = new RefDriver();
  const tBoot = Date.now();
  await ref.boot(romBytes, args.device);
  await ref.breakthroughSetup();
  const refBootMs = Date.now() - tBoot;
  console.log(`[compare] reference booted and past Setup in ${(refBootMs / 1000).toFixed(1)}s`);
  for (const s of ref.setupLog) {
    console.log(`[compare]   setup: ${s.step}${s.tap ? ` @(${s.tap[0]},${s.tap[1]})` : ''} -> hash ${s.hash}, ink ${s.ink}` +
      (s.changed === false ? '  (WARNING: no frame change)' : ''));
  }
  // Keep the post-setup frame for eyeball verification.
  fs.writeFileSync(path.join(outDir, 'ref-post-setup.png'), grayPng(ref.grabFrame().gray, 160, 160));

  // ---- Parm side ----
  const parm = new ParmDriver(new Uint8Array(prcBytes), { depth: args.parmDepth });
  console.log(`[compare] Parm power-on depth: ${args.parmDepth || 'default (8bpp color)'}`);

  // ---- run the scenario on both sides, in lockstep per step ----
  const checkpoints = [];
  let lastWait = null; // {parm:{stable}, ref:{stable}} from the latest waitStable step
  let cpIndex = 0;
  const tScenario = Date.now();

  for (const step of steps) {
    if (step.launch) {
      parm.launch();
      await ref.launch(prcBytes);
    } else if (step.waitStable !== undefined) {
      const timeoutMs = (step.waitStable && step.waitStable.timeoutMs) || 10000;
      const p = await parm.waitStable(timeoutMs);
      const r = await ref.waitStable(timeoutMs);
      lastWait = { parm: p, ref: r };
    } else if (Array.isArray(step.tap)) {
      await parm.tap(step.tap[0], step.tap[1]);
      await ref.tap(step.tap[0], step.tap[1]);
    } else if (typeof step.button === 'string') {
      const holdMs = step.holdMs || 150;
      await parm.button(step.button, holdMs);
      await ref.button(step.button, holdMs);
    } else if (step.key !== undefined) {
      const code = typeof step.key === 'string' ? step.key.charCodeAt(0) : step.key;
      await parm.key(code);
      await ref.key(code);
    } else if (typeof step.waitMs === 'number') {
      await parm.waitMs(step.waitMs);
      await ref.waitMs(step.waitMs);
    } else if (typeof step.checkpoint === 'string') {
      cpIndex++;
      const name = step.checkpoint;
      const pf = parm.grabFrame();
      const rf = ref.grabFrame();
      let diff = 0;
      for (let i = 0; i < pf.gray.length; i++) if (pf.gray[i] !== rf.gray[i]) diff++;
      const ps = parm.status();
      const rs = ref.status();
      const base = `${String(cpIndex).padStart(2, '0')}-${name.replace(/[^A-Za-z0-9_.-]+/g, '_')}`;
      fs.writeFileSync(path.join(outDir, base + '-parm.png'), grayPng(pf.gray, 160, 160));
      fs.writeFileSync(path.join(outDir, base + '-ref.png'), grayPng(rf.gray, 160, 160));
      fs.writeFileSync(path.join(outDir, base + '-diff.png'), diffPng(pf.gray, rf.gray, 160, 160));
      const entry = {
        id: 'C' + String(cpIndex).padStart(2, '0'),
        index: cpIndex, name,
        files: { parm: base + '-parm.png', ref: base + '-ref.png', diff: base + '-diff.png' },
        hashParm: pf.hash, hashRef: rf.hash, hashMatch: pf.hash === rf.hash,
        diffPixels: diff, diffPct: +(diff / (160 * 160) * 100).toFixed(2),
        inkParm: pf.ink, inkRef: rf.ink,
        depthParm: ps.depth, depthRef: rs.depth,
        parm: ps, ref: rs,
        waitStable: lastWait,
        dynamicSuspect: !!(lastWait && (!lastWait.parm.stable || !lastWait.ref.stable)),
      };
      checkpoints.push(entry);
      console.log(`[compare] checkpoint "${name}": hash ${entry.hashMatch ? 'MATCH' : 'differ'} ` +
        `(parm ${pf.hash} / ref ${rf.hash}), diff ${diff} px (${entry.diffPct}%), ` +
        `ink parm ${pf.ink} / ref ${rf.ink}, depth parm ${ps.depth}bpp / ref ${rs.depth}bpp` +
        (entry.dynamicSuspect ? '  (note: screen did not stabilize - possibly animated)' : ''));
      lastWait = null;
    } else {
      console.log('[compare] WARNING: unrecognized scenario step skipped:', JSON.stringify(step));
    }
  }
  const scenarioMs = Date.now() - tScenario;

  const notes = [...parm.notes, ...ref.notes];
  const depthMismatch = checkpoints.some(c => c.depthParm !== c.depthRef);
  if (depthMismatch) {
    notes.push('画面深度が両側で一致していないチェックポイントがあります。アプリは深度を問い合わせて描画経路を変えるため、' +
      '差分の一部は深度差に由来する可能性があります（深度の完全な整合は段階2の範囲）。--parm-depth で Parm 側の電源投入時深度をそろえられます。');
  }

  const totalMs = Date.now() - tStart;
  const result = {
    app: prcPath, appBytes: prcBytes.length,
    rom: path.resolve(args.rom), device: args.device,
    parmDepthOption: args.parmDepth || null,
    startedAt: new Date(tStart).toISOString(),
    durationsMs: { refBootAndSetup: refBootMs, scenario: scenarioMs, total: totalMs },
    scenario,
    setupLog: ref.setupLog,
    checkpoints, notes,
  };
  fs.writeFileSync(path.join(outDir, 'result.json'), JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(outDir, 'report.html'), renderReport(result, outDir));

  console.log(`[compare] done in ${(totalMs / 1000).toFixed(1)}s total ` +
    `(ref boot+setup ${(refBootMs / 1000).toFixed(1)}s, scenario ${(scenarioMs / 1000).toFixed(1)}s)`);
  console.log(`[compare] report: ${path.join(outDir, 'report.html')}`);
}

function renderReport(result, outDir) {
  const imgTag = (file, label) => {
    const b64 = fs.readFileSync(path.join(outDir, file)).toString('base64');
    return `<figure><img src="data:image/png;base64,${b64}" width="240" height="240" alt="${esc(label)}"><figcaption>${esc(label)}</figcaption></figure>`;
  };
  const sections = result.checkpoints.map(c => {
    const rows = [
      ['画面ハッシュ (Parm / 参照)', `${c.hashParm} / ${c.hashRef} — ${c.hashMatch ? '一致' : '不一致'}`],
      ['差分ピクセル', `${c.diffPixels} px (${c.diffPct}%)`],
      ['ink 量 (Parm / 参照)', `${c.inkParm} / ${c.inkRef}`],
      ['画面深度 (Parm / 参照)', `${c.depthParm}bpp / ${c.depthRef}bpp${c.depthParm !== c.depthRef ? ' ⚠ 不一致' : ''}`],
      ['Parm: 到達フォーム', c.parm.form === null ? '(なし)' : String(c.parm.form)],
      ['Parm: エラーログ', `${c.parm.errorCount} 件${c.parm.errorKinds.length ? ' (' + c.parm.errorKinds.join(', ') + ')' : ''}`],
      ['Parm: 未実装トラップ', `${c.parm.unimplementedTraps} 件`],
      ['Parm: 状態', [c.parm.cpuError ? 'CPU error: ' + c.parm.cpuError : '', c.parm.halted ? 'halted' : '', c.parm.appExited ? 'app exited' : ''].filter(Boolean).join(' ') || '実行中'],
      ['参照: 状態', `suspended=${c.ref.suspended}, powerOff=${c.ref.powerOff}`],
    ];
    if (c.waitStable) {
      rows.push(['直前の waitStable', `Parm: ${c.waitStable.parm.stable ? '安定' : 'タイムアウト'}, 参照: ${c.waitStable.ref.stable ? '安定' : 'タイムアウト'}`]);
    }
    if (c.dynamicSuspect) {
      rows.push(['注記', '画面が安定しなかったため、アニメーション等の動的画面の可能性があります。ピクセル単位の一致は期待できません。']);
    }
    const errDetail = c.parm.errors.length
      ? `<details><summary>Parm エラーログ詳細</summary><pre>${esc(JSON.stringify(c.parm.errors, null, 2))}</pre></details>` : '';
    return `<section id="${c.id}">
      <h2>チェックポイント ${c.id}: ${esc(c.name)}</h2>
      <div class="shots">${imgTag(c.files.parm, 'Parm OS')}${imgTag(c.files.ref, '参照 (CloudpilotEmu)')}${imgTag(c.files.diff, '差分 (赤 = 不一致)')}</div>
      <table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>
      ${errDetail}
    </section>`;
  }).join('\n');

  const notesHtml = result.notes.length
    ? `<h2>注記</h2><ul>${result.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '';

  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="color-scheme" content="light only">
<title>比較レポート: ${esc(path.basename(result.app))}</title>
<style>
  :root { color-scheme: only light; }
  body { font-family: sans-serif; margin: 2em; background: #ffffff; color: #222222; }
  a { color: #0645ad; }
  a:visited { color: #0645ad; }
  .shots { display: flex; gap: 1em; flex-wrap: wrap; }
  figure { margin: 0; text-align: center; }
  figure img { image-rendering: pixelated; border: 1px solid #888; background: #ffffff; }
  table { border-collapse: collapse; margin: 1em 0; background: #ffffff; }
  th, td { border: 1px solid #bbb; padding: 0.25em 0.75em; text-align: left; font-size: 90%; color: #222222; }
  td { background: #ffffff; }
  th { background: #f0f0f0; white-space: nowrap; }
  pre { background: #f7f7f7; color: #222222; padding: 1em; overflow-x: auto; font-size: 85%; }
  section { border-top: 2px solid #ccc; padding-top: 0.5em; margin-top: 1.5em; }
</style></head><body>
<h1>Parm OS × 公式エミュレータ 比較レポート</h1>
<table>
  <tr><th>アプリ</th><td>${esc(result.app)} (${result.appBytes} bytes)</td></tr>
  <tr><th>レポート識別</th><td>${esc(path.basename(result.app))} ／ ${esc(result.startedAt)} — 箇所の指定は「アプリ名＋ID」で（チェックポイントは C01…。#C02 のように URL の # 以下に付けると該当箇所へ移動します）</td></tr>
  <tr><th>ROM</th><td>${esc(result.rom)}</td></tr>
  <tr><th>参照機種</th><td>${esc(result.device)}</td></tr>
  <tr><th>Parm 電源投入時深度</th><td>${result.parmDepthOption ? result.parmDepthOption + 'bpp (--parm-depth)' : 'デフォルト (8bpp カラー)'}</td></tr>
  <tr><th>実行日時</th><td>${esc(result.startedAt)}</td></tr>
  <tr><th>所要時間</th><td>合計 ${(result.durationsMs.total / 1000).toFixed(1)}s (参照の起動+Setup ${(result.durationsMs.refBootAndSetup / 1000).toFixed(1)}s, シナリオ ${(result.durationsMs.scenario / 1000).toFixed(1)}s)</td></tr>
</table>
${notesHtml}
<h2>シナリオ</h2><pre>${esc(JSON.stringify(result.scenario, null, 2))}</pre>
${sections}
</body></html>`;
}

main().then(
  () => process.exit(0),
  (e) => { console.error('[compare] FAILED:', e && e.stack || e); process.exit(1); });
