'use strict';
/*
 * §4-50: the (i) icon in a modal dialog's title band did nothing
 * (user report 2026-11-27). The icon was drawn (§4-30) whenever the
 * form has a help string, but no tap path ever reached FrmHelp.
 * On hardware FrmHandleEvent intercepts the tap and runs FrmHelp
 * for the form's helpRscId; the FrmDoDialog loop does the same.
 * Both paths are implemented now:
 *  - app event-loop dialogs: the penDown branch of _frmHandleEvent
 *    (Memo Preferences 1400, Datebook Details 1300 below);
 *  - FrmDoDialog dialogs: _pollDoDialog opens the help with the
 *    overDialog flag so dismissing it hands the still-suspended CPU
 *    back to the dialog (Datebook delete confirmation 1600 below).
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const PEN = 0xFF0000;
const D = __dirname + '/../bundleApp/';
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const systemBytes = fs.readFileSync(D + 'System.prc');

function boot(file) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, fs.readFileSync(D + file), { systemBytes });
  const vrun0 = virtualRun(cpu, palm);
  const vrun = (n) => { try { vrun0(n); } catch (e) { s.fault = e; } };
  const s = { cpu, palm, fault: null,
    run: vrun,
    tap(x, y, s2 = 300000) { cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); this.run(s2); cpu.mem[PEN] = 0; this.run(s2); },
    tapObj(fid, oid, s2) { const f = palm._formById(fid); const o = f && f.objects.find(o => o.id === oid); if (o) { this.tap(o.bounds.x + (o.bounds.w >> 1), o.bounds.y + (o.bounds.h >> 1), s2); this.run(800000); } return !!o; },
    tapIcon(form) { const hr = palm._helpIconRect(form); if (hr) { this.tap(hr.x + 5, hr.y + 5); this.run(300000); } return !!hr; },
    tapHelpDone() { const b = palm.helpDlg && palm.helpDlg.okBtn; if (b) { this.tap(b.x + (b.w >> 1), b.y + (b.h >> 1)); this.run(300000); } return !!b; },
    menuGo(itemText) {
      const bar = palm._currentMenu();
      let pdIdx = -1, j = -1;
      bar.bar.pulldowns.forEach((pd, i) => { const k = pd.items.findIndex(it => it.text.replace(/\x85$/,'') === itemText); if (k >= 0) { pdIdx = i; j = k; } });
      palm.pressMenuButton(); this.run(200000);
      // internal 292 Memo2's list menu is Options alone and is
      // already open; tapping the open title would close it.
      if (palm.menuUI.open !== pdIdx) {
        const t = palm.menuUI.titleXs[pdIdx];
        this.tap(t.x + (t.w >> 1), 5);
      }
      const ui = palm.menuUI;
      this.tap(ui.pull.x + 12, ui.pull.y + 1 + j * 11 + 5);
      this.run(300000);
    },
    noErr(label) { check(label + ': no errors / unimplemented traps', palm.errorLog.length === 0 && palm.trapLog.length === 0 && !this.fault, JSON.stringify(palm.errorLog) + JSON.stringify(palm.trapLog)); },
  };
  s.run(25000000);
  return s;
}

// ---------- Memo Preferences (app event-loop dialog, form 1400) ----------
{
  const s = boot('MemoPad.prc');
  s.menuGo('Preferences');
  const f = s.palm.activeForm;
  check('memo prefs opens (1400, help 1415)', !!f && f.id === 1400 && f.helpID === 1415, f && ('id=' + f.id + ' help=' + f.helpID));
  check('memo prefs: icon rect exists', s.tapIcon(f));
  check('memo prefs: help opens', !!s.palm.helpDlg, '');
  if (s.palm.helpDlg) check('memo prefs: help text is the sort help', s.palm.helpDlg.lines.some(l => l.includes('Sort by Manual')), JSON.stringify(s.palm.helpDlg.lines[0]));
  check('memo prefs: Done tap available', s.tapHelpDone());
  check('memo prefs: help closes back onto the dialog', !s.palm.helpDlg && s.palm.activeForm && s.palm.activeForm.id === 1400);
  s.tapObj(1400, 1407); // Cancel
  check('memo prefs: Cancel returns to the list', s.palm.activeForm && s.palm.activeForm.id === 1000, 'form=' + (s.palm.activeForm && s.palm.activeForm.id));
  s.noErr('memo prefs');
}

// ---------- Datebook Details 1300 (app loop) + delete confirmation 1600 (FrmDoDialog) ----------
{
  const s = boot('Datebook.prc');
  s.tap(55, 153); s.run(2000000); // New
  if (s.palm.selTime) { s.tap(25, 146); s.run(1500000); }
  for (const ch of 'IconTest') { s.palm.queueKey(ch.charCodeAt(0)); s.run(120000); }
  s.run(500000);
  s.tap(80, 23); s.run(800000); // commit / select the row
  s.tapObj(1000, 1016); // Details
  const df = s.palm.activeForm;
  check('datebook details opens (1300, help 1320)', !!df && df.id === 1300 && df.helpID === 1320, df && ('id=' + df.id + ' help=' + df.helpID));
  check('details: icon tap', s.tapIcon(df));
  check('details: help opens', !!s.palm.helpDlg && s.palm.helpDlg.lines.some(l => l.includes('To create an event')), s.palm.helpDlg && JSON.stringify(s.palm.helpDlg.lines[0]));
  s.tapHelpDone();
  check('details: help closes back onto Details', !s.palm.helpDlg && s.palm.activeForm && s.palm.activeForm.id === 1300);
  s.tapObj(1300, 1318); // Delete...
  const cf = s.palm.doDialog ? s.palm.doDialog.form : null;
  check('delete confirmation is FrmDoDialog (1600, help 1510)', !!cf && cf.id === 1600 && cf.helpID === 1510, cf && ('id=' + cf.id + ' help=' + cf.helpID));
  check('confirm: icon tap', cf ? s.tapIcon(cf) : false);
  check('confirm: help opens as overDialog', !!s.palm.helpDlg && s.palm.helpDlg.overDialog === true && s.palm.helpDlg.lines.some(l => l.includes('Save Archive Copy')), s.palm.helpDlg && JSON.stringify(s.palm.helpDlg.lines[0]));
  s.tapHelpDone();
  check('confirm: help closes, dialog still up and CPU still suspended', !s.palm.helpDlg && !!s.palm.doDialog && s.cpu.suspended === true);
  s.tapObj(1600, 1607); // Cancel
  check('confirm: Cancel returns to the day view', !s.palm.doDialog && s.palm.activeForm && s.palm.activeForm.id === 1000, 'form=' + (s.palm.activeForm && s.palm.activeForm.id));
  s.noErr('datebook dialogs');
}

console.log(fails === 0 ? 'HELP ICON ALL PASS' : ('HELP ICON FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
