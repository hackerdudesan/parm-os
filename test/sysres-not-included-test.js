'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/*
 * §4-96 (ToDo 23): the embedded System.prc contains only the
 * resources actually used; the ones not included are listed in
 * REMOVED_SYS_RES (testapp/real/NotIncludedResources.json), 183
 * entries. Since internal 333 the embedded copy is the user's
 * System.prc; internal 334 briefly had Parm supply
 * tSTR 10004 ("All", probed by DayNotez) and cnty 10000 (the
 * country table, probed by Bonsai) itself (ToDo 491), but the
 * user's internal 335 System.prc carries both again (ToDo 492,
 * user instruction 2026-12-21), so the Parm-supplied copies were
 * removed and the kept set is 10 resources. Neither ID is in the
 * removed list, so lookups for them succeed and log nothing. A
 * lookup for a
 * not-included resource is logged under the new error kind 'missing'
 * ("Talt 10002 (Low Batteries)"), lookups for IDs that were never
 * in System stay silent, and FrmAlert on a not-included alert shows a
 * placeholder prompt (title 削除済みアラート, buttons from the
 * list) whose tapped button is returned, instead of silently
 * returning 0. Kept resources and kept alerts work as before.
 *
 * Driven by testapp/sysrestest.asm against the real System.prc.
 * Boot B (no systemBytes, no removedSysRes) pins the unchanged
 * behaviour: every lookup misses silently and FrmAlert returns 0.
 * Boot C (a synthetic one-entry list without labels) pins the
 * ボタン1..N fallback for unlabeled placeholder buttons.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, parsePrc, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const DIR = path.join(__dirname, '../bundleApp/');
const systemBytes = fs.readFileSync(DIR + 'System.prc');
const removedSysRes = JSON.parse(fs.readFileSync(DIR + '../testapp/real/NotIncludedResources.json', 'utf8'));

// The embedded System is the user's copyright-clean copy
// (internal 333, tSTR 10004 / cnty 10000 back in internal 335,
// ToDo 492); both stay out of the removed list.
{
  const prc = parsePrc(systemBytes);
  const keys = prc.resources.map(r => r.type + ' ' + r.id).sort();
  check('embedded System.prc holds exactly the 10 copyright-clean resources',
    JSON.stringify(keys) === JSON.stringify(['MBAR 10000', 'MBAR 10300', 'Talt 10006', 'Talt 10013', 'Talt 10017', 'Talt 13251', 'Tbmp 10005', 'cnty 10000', 'tFRM 10950', 'tSTR 10004'].sort()),
    keys.join(', '));
  check('removed list has 183 entries', Object.keys(removedSysRes).length === 183,
    'n=' + Object.keys(removedSysRes).length);
  const t = prc.find('tSTR', 10004);
  check('tSTR 10004 in System.prc returns "All" and is not in the removed list',
    !!t && Buffer.from(prc.data(t)).toString('latin1') === 'All\0' && !('tSTR 10004' in removedSysRes),
    t ? JSON.stringify(Buffer.from(prc.data(t)).toString('latin1')) : 'missing');
  const c = prc.find('cnty', 10000);
  check('cnty 10000 in System.prc holds 33 countries x 68 bytes, Australia first, and is not in the removed list',
    !!c && prc.data(c).length === 2244 && Buffer.from(prc.data(c).subarray(2, 11)).toString('latin1') === 'Australia' && !('cnty 10000' in removedSysRes),
    c ? 'size=' + prc.data(c).length : 'missing');
}

const src = fs.readFileSync(path.join(__dirname, '../testapp/sysrestest.asm'), 'utf8');
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('SysResTest', 'SRST', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);

function boot(opts) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false; // pacing is not what this suite pins (see menu-alert-test)
  launchApp(cpu, palm, prcBytes, opts);
  const s = {
    cpu, palm,
    run(n) { let i = 0; while (i < n && !cpu.halted && !palm.appExited) { try { cpu.step(); } catch (e) { this.fault = e; return; } i++; } },
    runUntil(fn, max) {
      let i = 0;
      while (i < max && !fn() && !cpu.halted && !palm.appExited) { try { cpu.step(); } catch (e) { this.fault = e; return; } i++; }
    },
    setPen(x, y, down) { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); },
    tap(x, y) { this.setPen(x, y, true); this.run(60000); this.setPen(x, y, false); this.run(60000); },
    tapAlertButton(j) { const b = palm.alert.buttons[j]; this.tap(b.x + (b.w >> 1), b.y + (b.h >> 1)); },
  };
  return s;
}

// ---------- Boot A: System.prc + the real not-included list ----------
{
  const s = boot({ systemBytes, removedSysRes });
  check('A: removedSysRes handed over by launchApp', s.palm.removedSysRes === removedSysRes);
  // The five Dm calls run first; the app then suspends in FrmAlert(10002).
  s.runUntil(() => !!s.palm.alert, 4000000);
  check('A: app reached the first alert', !!s.palm.alert && !s.fault, s.fault ? String(s.fault) : '');
  check('A: DmGetResource(Talt 10002) missed', s.cpu.r32(0x52004) === 0);
  check('A: DmGetResource(Talt 9999) missed', s.cpu.r32(0x52008) === 0);
  check('A: DmGetResource(Talt 10006) found the kept resource', s.cpu.r32(0x5200C) !== 0,
    'handle=0x' + s.cpu.r32(0x5200C).toString(16));
  check('A: DmGet1Resource(tSTR 7777) missed', s.cpu.r32(0x52010) === 0);
  check('A: DmGet1Resource(Talt 10002) missed', s.cpu.r32(0x52014) === 0);
  const missing = s.palm.errorLog.filter(e => e.kind === 'missing');
  const m10002 = missing.find(e => e.detail === 'Talt 10002 (Low Batteries)');
  check('A: not-included lookup logged as [missing] Talt 10002 (Low Batteries)', !!m10002,
    JSON.stringify(s.palm.errorLog.map(e => e.kind + ':' + e.detail)));
  check('A: repeated not-included lookups counted on one entry', !!m10002 && m10002.count >= 3,
    m10002 && ('count=' + m10002.count)); // DmGetResource + DmGet1Resource + FrmAlert's resBytes
  check('A: unlisted IDs are never logged', !missing.some(e => /9999|7777/.test(e.detail)),
    JSON.stringify(missing.map(e => e.detail)));

  // Placeholder alert for Talt 10002 (list entry: 1 button, label "OK").
  const a1 = s.palm.alert;
  check('A: FrmAlert(10002) shows the placeholder alert', !!a1 && a1.id === 10002 && a1.title === '\x8d\xed\x8f\x9c\x8d\xcf\x82\xdd\x83A\x83\x89\x81[\x83g',
    a1 && (a1.id + ' / ' + a1.title));
  check('A: placeholder message names the not-included alert',
    !!a1 && a1.lines.join(' ').includes('Talt 10002(Low Batteries)') && a1.lines.join(' ').includes('\x8d\xed\x8f\x9c\x82\xb3\x82\xea\x82\xc4\x82\xa2\x82\xdc\x82\xb7'),
    a1 && a1.lines.join(' '));
  check('A: placeholder buttons come from the list labels',
    !!a1 && JSON.stringify(a1.buttons.map(b => b.label)) === JSON.stringify(['OK']),
    a1 && JSON.stringify(a1.buttons.map(b => b.label)));
  if (a1) {
    s.tapAlertButton(0);
    s.runUntil(() => !!s.palm.alert && s.palm.alert.id !== 10002, 4000000);
    check('A: FrmAlert(10002) returned the tapped button (0)', s.cpu.r32(0x52018) === 0,
      'ret=' + s.cpu.r32(0x52018));
  }

  // Placeholder alert for Talt 10001 (list entry: 3 labeled buttons).
  const a2 = s.palm.alert;
  check('A: FrmAlert(10001) shows its placeholder', !!a2 && a2.id === 10001 && a2.title === '\x8d\xed\x8f\x9c\x8d\xcf\x82\xdd\x83A\x83\x89\x81[\x83g',
    a2 && (a2.id + ' / ' + a2.title));
  check('A: placeholder buttons use the list labels',
    !!a2 && JSON.stringify(a2.buttons.map(b => b.label)) === JSON.stringify(['Records', 'Name Only', 'Cancel']),
    a2 && JSON.stringify(a2.buttons.map(b => b.label)));
  if (a2) {
    s.tapAlertButton(2); // "Cancel"
    s.runUntil(() => !!s.palm.alert && s.palm.alert.id !== 10001, 4000000);
    check('A: FrmAlert(10001) returned the tapped button (2)', s.cpu.r32(0x5201C) === 2,
      'ret=' + s.cpu.r32(0x5201C));
  }

  // The real kept alert Talt 10006 still works end to end.
  const a3 = s.palm.alert;
  check('A: FrmAlert(10006) shows the real kept alert', !!a3 && a3.id === 10006 && a3.title !== '削除済みアラート',
    a3 && (a3.id + ' / ' + a3.title));
  if (a3) {
    s.tapAlertButton(0);
    s.runUntil(() => s.palm.appExited, 4000000);
    check('A: FrmAlert(10006) returned 0', s.cpu.r32(0x52020) === 0, 'ret=' + s.cpu.r32(0x52020));
  }
  check('A: DmGetResource(cnty 10000) found the System.prc resource', s.cpu.r32(0x52024) !== 0,
    'handle=0x' + s.cpu.r32(0x52024).toString(16));
  check('A: app completed (SROK magic)', s.cpu.r32(0x52000) === 0x53524F4B && s.palm.appExited === true);
  const missingAfter = s.palm.errorLog.filter(e => e.kind === 'missing');
  check('A: only the two not-included alerts were logged', missingAfter.length === 2 &&
    missingAfter.every(e => e.detail === 'Talt 10002 (Low Batteries)' || e.detail === 'Talt 10001 (Remove Category)'),
    JSON.stringify(missingAfter.map(e => e.detail)));
  check('A: no unimplemented traps logged', s.palm.trapLog.length === 0, JSON.stringify(s.palm.trapLog));
}

// ---------- ToDo 492: tSTR 10004 / cnty 10000 served from System.prc ----------
{
  const s = boot({ systemBytes, removedSysRes });
  const t = s.palm.resBytes('tSTR', 10004);
  check('492: resBytes(tSTR 10004) returns "All" from System.prc',
    !!t && Buffer.from(t).toString('latin1') === 'All\0',
    t ? JSON.stringify(Buffer.from(t).toString('latin1')) : 'missing');
  const c = s.palm.resBytes('cnty', 10000);
  check('492: resBytes(cnty 10000) returns 33 countries x 68 bytes from System.prc',
    !!c && c.length === 33 * 68, c ? 'size=' + c.length : 'missing');
  if (c) {
    const name = (i) => Buffer.from(c.subarray(i * 68 + 2, i * 68 + 22)).toString('latin1').split('\0')[0];
    check('492: cnty entries are in CountryType order (Australia..Taiwan)',
      c[0] === 0 && name(0) === 'Australia' && c[32 * 68] === 32 && name(32) === 'Taiwan',
      name(0) + ' .. ' + name(32));
    check('492: cnty Japan entry (YMD date format, metric)',
      name(13) === 'Japan' && c[13 * 68 + 22] === 4 && c[13 * 68 + 66] === 1,
      name(13) + ' dateFmt=' + c[13 * 68 + 22]);
    check('492: cnty United States entry (MDY date format, English units)',
      name(23) === 'United States' && c[23 * 68 + 22] === 0 && c[23 * 68 + 66] === 0,
      name(23) + ' dateFmt=' + c[23 * 68 + 22]);
  }
  const h1 = s.palm._getResource(s.palm._fourcc('tSTR'), 10004);
  const h2 = s.palm._getResource(s.palm._fourcc('tSTR'), 10004);
  check('492: DmGetResource(tSTR 10004) hands out one cached handle',
    h1 !== 0 && h1 === h2, 'h1=0x' + h1.toString(16) + ' h2=0x' + h2.toString(16));
  check('492: System.prc lookups log no missing entry',
    s.palm.errorLog.filter(e => e.kind === 'missing').length === 0,
    JSON.stringify(s.palm.errorLog.map(e => e.kind + ':' + e.detail)));
}

// ---------- Boot B: no System, no removed list (old behaviour) ----------
{
  const s = boot({});
  s.runUntil(() => s.palm.appExited, 4000000);
  check('B: app completed without any alert shown', s.palm.appExited === true && !s.palm.alert && !s.fault,
    s.fault ? String(s.fault) : '');
  check('B: completion magic written', s.cpu.r32(0x52000) === 0x53524F4B);
  check('B: FrmAlert on a missing alert returns 0 silently (as before)',
    s.cpu.r32(0x52018) === 0 && s.cpu.r32(0x5201C) === 0 && s.cpu.r32(0x52020) === 0);
  check('B: nothing is logged with an empty removed list', s.palm.errorLog.length === 0,
    JSON.stringify(s.palm.errorLog));
}

// ---------- Boot C: synthetic list entry without labels ----------
{
  const synth = { 'Talt 10002': { name: 'Low Batteries', buttons: 2, default: 1 } };
  const s = boot({ removedSysRes: synth });
  s.runUntil(() => !!s.palm.alert, 4000000);
  const a = s.palm.alert;
  check('C: placeholder appears for the synthetic entry', !!a && a.id === 10002 && a.title === '\x8d\xed\x8f\x9c\x8d\xcf\x82\xdd\x83A\x83\x89\x81[\x83g',
    a && (a.id + ' / ' + a.title));
  check('C: unlabeled buttons fall back to ボタン1/ボタン2',
    !!a && JSON.stringify(a.buttons.map(b => b.label)) === JSON.stringify(['\x83{\x83^\x83\x93' + '1', '\x83{\x83^\x83\x93' + '2']),
    a && JSON.stringify(a.buttons.map(b => b.label)));
  if (a) {
    s.tapAlertButton(1);
    s.runUntil(() => s.palm.appExited, 4000000);
    check('C: FrmAlert(10002) returned the tapped button (1)', s.cpu.r32(0x52018) === 1,
      'ret=' + s.cpu.r32(0x52018));
  }
  check('C: app completed; unlisted alerts stayed silent',
    s.palm.appExited === true && s.cpu.r32(0x5201C) === 0 && s.cpu.r32(0x52020) === 0);
  check('C: only Talt 10002 was logged',
    JSON.stringify(s.palm.errorLog.filter(e => e.kind === 'missing').map(e => e.detail)) === JSON.stringify(['Talt 10002 (Low Batteries)']),
    JSON.stringify(s.palm.errorLog.map(e => e.kind + ':' + e.detail)));
}

console.log(fails === 0 ? 'SYSRES ALL PASS' : ('SYSRES FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
