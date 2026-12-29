'use strict';
// Parm OS side of the compare harness: drives the project's existing
// headless harness (cpu68k.js / parmos.js / prcloader.js) exactly the
// way the test suite does. No OS source is modified; the only "knob"
// used is palm._setScreenMode(), the same call template.html makes to
// apply its power-on depth setting (§4-82) before an app boots.

const fs = require('fs');
const path = require('path');
const { grayHash, inkCount } = require('./png.js');

const ROOT = path.join(__dirname, '..', '..');
const { CPU68K } = require(path.join(ROOT, 'cpu68k.js'));
const { PalmOS } = require(path.join(ROOT, 'parmos.js'));
const { launchApp } = require(path.join(ROOT, 'prcloader.js'));

const PEN = 0xFF0000; // page/test input: down byte @+0, X @+2, Y @+4

// Scenario button names -> Palm key characters, mirroring the page's
// hard keys (chrPageUp/chrPageDown, vchrHard1..4). 'power' and 'cradle'
// have no Parm equivalent and are reported as unsupported.
const BUTTON_CHR = {
  up: 0x0B, down: 0x0C,
  cal: 0x0204, phone: 0x0205, todo: 0x0206, notes: 0x0207,
};

// Test-harness convention: ~400k CPU steps is "about a second" of app
// time (taps in the suite settle with 400k steps per phase). Scenario
// millisecond values are converted at this rate; it is an approximation
// and only affects how long animated apps run, not correctness of the
// still-screen comparisons (those go through waitStable).
const STEPS_PER_MS = 400;
const STABLE_CHUNK = 200000;   // steps between frame polls in waitStable
const STABLE_POLLS = 3;        // consecutive identical hashes = stable

class ParmDriver {
  constructor(prcBytes, opts = {}) {
    this.cpu = new CPU68K();
    this.palm = new PalmOS(this.cpu);
    if (opts.depth) {
      // Power-on depth, applied before the app boots, exactly like the
      // page does for its depth setting. Depths: 1, 2, 4 or 8 (8=color).
      this.palm._setScreenMode(opts.depth, opts.depth === 8);
    }
    this.prcBytes = prcBytes;
    this.systemBytes = new Uint8Array(
      fs.readFileSync(path.join(ROOT, 'bundleApp', 'System.prc')));
    this.launched = false;
    this.notes = []; // human-readable caveats, surfaced in the report
  }

  run(n) {
    let i = 0;
    while (i < n && !this.cpu.halted && !this.palm.appExited) {
      try { this.cpu.step(); }
      catch (e) { if (!this.cpu.error) this.cpu.error = e.message; break; }
      i++;
    }
    return i;
  }

  get dead() { return !!(this.cpu.halted || this.cpu.error || this.palm.appExited); }

  async launch() {
    // ToDo 611: hand over the pruned-System resource list exactly as
    // template.html does, so generic system alerts (Talt 10024 etc.)
    // show their placeholder instead of silently returning 0.
    const removedSysRes = JSON.parse(fs.readFileSync(
      path.join(ROOT, 'testapp', 'real', 'NotIncludedResources.json'), 'utf8'));
    launchApp(this.cpu, this.palm, this.prcBytes,
      { systemBytes: this.systemBytes, removedSysRes });
    this.launched = true;
    this.run(1000000); // let the app reach its first event loop / draw
  }

  // 160x160 8-bit grayscale frame, normalized the same way as the
  // reference side: value 0 (white at every depth) -> 255, darkest -> 0.
  // The unpacking mirrors template.html render(): native value per
  // pixel at the current depth, then palette RGB -> luminance.
  grabFrame() {
    const t = this.palm._screenTarget();
    const depth = t.depth || 1;
    const pal = this.palm.screenPaletteRGB();
    const mem = this.cpu.mem, base = t.base, rowBytes = t.rowBytes;
    const ppb = 8 / depth, mask = (1 << depth) - 1;
    const gray = Buffer.alloc(160 * 160);
    for (let y = 0; y < 160; y++) {
      for (let x = 0; x < 160; x++) {
        let v;
        if (depth === 8) v = mem[base + y * rowBytes + x];
        else if (depth === 1) v = (mem[base + y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
        else {
          const byte = mem[base + y * rowBytes + ((x * depth) >> 3)];
          v = (byte >> (8 - depth - (x % ppb) * depth)) & mask;
        }
        const rgb = pal[v] || [0, 0, 0];
        gray[y * 160 + x] = Math.round(0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]);
      }
    }
    return { gray, depth, hash: grayHash(gray), ink: inkCount(gray) };
  }

  // Poll the frame while stepping the CPU; stable when the normalized
  // hash is unchanged for STABLE_POLLS consecutive chunks. On timeout
  // the current frame is returned with stable=false (dynamic screen).
  async waitStable(timeoutMs = 10000) {
    const budget = Math.max(STABLE_CHUNK, Math.round(timeoutMs * STEPS_PER_MS));
    let last = null, same = 0, spent = 0;
    while (spent < budget) {
      this.run(STABLE_CHUNK);
      spent += STABLE_CHUNK;
      const h = this.grabFrame().hash;
      if (h === last) { if (++same >= STABLE_POLLS) return { stable: true, hash: h }; }
      else { same = 0; last = h; }
      if (this.dead) return { stable: true, hash: last };
    }
    return { stable: false, hash: last };
  }

  setPen(x, y, down) {
    this.cpu.mem[PEN] = down ? 1 : 0;
    this.cpu.w16(PEN + 2, x);
    this.cpu.w16(PEN + 4, y);
  }

  async tap(x, y) {
    this.setPen(x, y, true);
    this.run(400000);
    this.setPen(x, y, false);
    this.run(400000);
  }

  async button(name, holdMs = 150) {
    const chr = BUTTON_CHR[name];
    if (chr === undefined) {
      this.notes.push(`button "${name}" is not supported on the Parm side (skipped)`);
      return;
    }
    this.palm.setKeyState(chr, true);
    this.run(Math.max(1, Math.round(holdMs * STEPS_PER_MS)));
    this.palm.setKeyState(chr, false);
    this.run(200000);
  }

  async key(code) {
    this.palm.queueKey(code);
    this.run(400000);
  }

  async waitMs(ms) { this.run(Math.round(ms * STEPS_PER_MS)); }

  // Read-only snapshot of the tappable UI targets Parm currently
  // shows, derived from the OS's own form/object state. parmos.js
  // internals are only READ here (the same way status() reads
  // activeForm); nothing in the OS is called or modified.
  // explore-compare.js uses this to aim taps at real controls —
  // buttons, category (popup) triggers, list rows, table rows,
  // fields — instead of blind coordinates.
  //
  // Returns { mode, targets }:
  //   mode 'alert' — a modal alert is up; targets are its buttons
  //                  (the form underneath takes no pen input).
  //   mode 'popup' — a popup list is open (OS dynPopup or the modal
  //                  LstPopupList); targets are its visible rows.
  //   mode 'dialog' — a modal dialog owns the pen: a FrmDoDialog /
  //                  FrmPopupForm form (its objects, reached via
  //                  activeForm — see the form branch below) or one
  //                  of the OS built-in dialogs the HLE keeps as an
  //                  internal state object (SelectDay / SelectTime /
  //                  FontSelect / SecSelectViewStatus / FrmHelp),
  //                  whose tappable areas are reconstructed from
  //                  that state with the same layout geometry the OS
  //                  itself draws and hit-tests with.
  //   mode 'form'  — targets are the active form's usable objects.
  //   mode 'none'  — no form information (games, canvas forms);
  //                  targets is empty and callers fall back to
  //                  random taps.
  // Modal priority mirrors the OS's own suspendPoll order (alert,
  // then popList, then the built-in dialogs, then FrmDoDialog).
  // Each target: { kind, id, label, source, x, y, bounds:{x,y,w,h} }
  // plus item (list/popup row index) or row/col (table cell) when
  // applicable, and close:true on a modal dialog form's default
  // button (the button Enter would press; it dismisses the dialog
  // even when its label is custom). The return value also carries
  // formId (the active form's id, or null) so callers can key
  // targets to the form/dialog they belong to across visits.
  // source names where the target came from: 'alert',
  // 'popup', 'dialog' (FrmDoDialog / FrmPopupForm form objects),
  // 'selDay' / 'selTime' / 'selFont' / 'selSec' / 'help' (built-in
  // dialogs), or 'form'. (x, y) is the suggested tap point (target center);
  // callers may add jitter inside bounds. List/table rows are 11px
  // units, matching the OS's own hit tests (_lstHandleEvent /
  // _openDynPopup geometry).
  formTargets() {
    const palm = this.palm;
    const formId = palm.activeForm ? palm.activeForm.id : null;
    const pt = (b) => ({
      x: Math.max(0, Math.min(159, Math.round(b.x + b.w / 2))),
      y: Math.max(0, Math.min(159, Math.round(b.y + b.h / 2))),
    });

    // Modal alert: only its buttons are live.
    const al = palm.alert;
    if (al && al.result === null && Array.isArray(al.buttons) && al.buttons.length) {
      return {
        mode: 'alert', formId,
        targets: al.buttons.map(b => {
          const bounds = { x: b.x, y: b.y, w: b.w, h: b.h };
          return { kind: 'alertButton', id: -1, label: b.label || '', source: 'alert', ...pt(bounds), bounds };
        }),
      };
    }

    // Open popup lists. Rows are 11px (dynPopup) or rowH (popList),
    // starting 1px below the box top; item index = top + row.
    const popupRows = (box, vis, top, items, rowH, id) => {
      const scroll = items.length > vis;
      const targets = [];
      for (let i = 0; i < vis; i++) {
        const idx = top + i;
        if (items.length && idx >= items.length) break;
        const bounds = { x: box.x, y: box.y + 1 + i * rowH, w: box.w, h: rowH };
        // Keep the tap clear of the scroll-arrow strip on the right.
        const tapBounds = scroll ? { ...bounds, w: Math.max(1, bounds.w - 13) } : bounds;
        targets.push({ kind: 'popupRow', id, label: items[idx] || '', item: idx, source: 'popup', ...pt(tapBounds), bounds });
      }
      return targets;
    };
    const dp = palm.dynPopup;
    if (dp && dp.box && dp.listObj) {
      return { mode: 'popup', formId, targets: popupRows(dp.box, dp.vis, dp.top, dp.listObj.items || [], 11, dp.listObj.id) };
    }
    const pl = palm.popList;
    if (pl && pl.result === null && pl.box) {
      return { mode: 'popup', formId, targets: popupRows(pl.box, pl.vis, pl.top, pl.items || [], pl.rowH || 11, pl.listObj ? pl.listObj.id : -1) };
    }

    // ---- OS built-in modal dialogs ----
    // SelectDay / SelectTime / FontSelect / SecSelectViewStatus /
    // FrmHelp have no app form behind them in Parm: the HLE keeps
    // each as an internal state object (palm.selDay, ...) and draws
    // + hit-tests it from a fixed layout, while the active form
    // stays the one underneath — so without these branches the
    // targets would keep pointing at the covered form and the run
    // would freeze behind the dialog. The layouts below mirror
    // parmos.js (_selDayLayout / _selTimeLayout / _selFontLayout /
    // _selSecLayout; FrmHelp stores its Done-button rect in the
    // state itself). Priority follows suspendPoll: below alert and
    // popList (handled above), above FrmDoDialog and the form.
    const dlgBtn = (label, bounds, source) =>
      ({ kind: 'dialogButton', id: -1, label, source, ...pt(bounds), bounds });

    const sd = palm.selDay;
    if (sd && sd.result === null) {
      const targets = [];
      const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      targets.push(dlgBtn('< (前年)', { x: 48, y: 16, w: 15, h: 15 }, 'selDay'));
      targets.push(dlgBtn('> (翌年)', { x: 94, y: 16, w: 15, h: 15 }, 'selDay'));
      for (let i = 0; i < 12; i++) {
        const bounds = { x: 11 + (i % 6) * 23, y: 33 + Math.floor(i / 6) * 14, w: 22, h: 13 };
        targets.push({ kind: 'dialogMonth', id: -1, label: MN[i], item: i + 1, source: 'selDay', ...pt(bounds), bounds });
      }
      // Day grid: same civil-date math as _selDayLayout (column 0 =
      // Sunday; Date.UTC's getUTCDay uses the same convention).
      const first = new Date(Date.UTC(sd.dispYear, sd.dispMonth - 1, 1)).getUTCDay();
      const nDays = new Date(Date.UTC(sd.dispYear, sd.dispMonth, 0)).getUTCDate();
      for (let day = 1; day <= nDays; day++) {
        const cell = first + day - 1;
        const bounds = { x: 9 + (cell % 7) * 20, y: 75 + Math.floor(cell / 7) * 10, w: 20, h: 10 };
        targets.push({ kind: 'dialogDay', id: -1, label: String(day), item: day, source: 'selDay', ...pt(bounds), bounds });
      }
      targets.push(dlgBtn('Cancel', { x: 7, y: 141, w: 40, h: 13 }, 'selDay'));
      const center = sd.by === 1 ? { w: 55, label: 'This Week' }
        : sd.by === 2 ? { w: 60, label: 'This Month' }
        : { w: 40, label: 'Today' };
      targets.push(dlgBtn(center.label, { x: 53, y: 141, w: center.w, h: 13 }, 'selDay'));
      return { mode: 'dialog', formId, targets };
    }

    const st = palm.selTime;
    if (st && st.result === null) {
      const targets = [];
      targets.push(dlgBtn('Start Time', { x: 12, y: 32, w: 50, h: 13 }, 'selTime'));
      targets.push(dlgBtn('End Time', { x: 12, y: 63, w: 50, h: 13 }, 'selTime'));
      // Hour list: 24 entries ("12a".."11p") in a 12-row viewport of
      // 11px rows starting 1px below the frame; row r shows the hour
      // hourTop + r. The right-edge arrow strips are separate
      // targets, offered only while the matching scroll is possible
      // (the OS draws the triangles under the same conditions).
      const hl = { x: 96, y: 20, w: 29, h: 132 };
      for (let row = 0; row < 12; row++) {
        const idx = st.hourTop + row;
        if (idx > 23) break;
        const bounds = { x: hl.x, y: hl.y + 1 + row * 11, w: hl.w, h: 11 };
        const label = (((idx + 11) % 12) + 1) + (idx < 12 ? 'a' : 'p');
        targets.push({ kind: 'hourRow', id: -1, label, item: idx, source: 'selTime', ...pt(bounds), bounds });
      }
      if (st.hourTop > 0) targets.push(dlgBtn('▲ (時刻リスト上)', { x: hl.x + hl.w - 9, y: hl.y, w: 9, h: 12 }, 'selTime'));
      if (st.hourTop < 12) targets.push(dlgBtn('▼ (時刻リスト下)', { x: hl.x + hl.w - 9, y: hl.y + hl.h - 12, w: 9, h: 12 }, 'selTime'));
      for (let row = 0; row < 12; row++) {
        const bounds = { x: 134, y: 21 + row * 11, w: 19, h: 11 };
        targets.push({ kind: 'minuteRow', id: -1, label: String(row * 5).padStart(2, '0'), item: row * 5, source: 'selTime', ...pt(bounds), bounds });
      }
      targets.push(dlgBtn('All Day', { x: 12, y: 97, w: 50, h: 13 }, 'selTime'));
      targets.push(dlgBtn('No Time', { x: 12, y: 117, w: 50, h: 13 }, 'selTime'));
      targets.push(dlgBtn('OK', { x: 7, y: 140, w: 37, h: 13 }, 'selTime'));
      targets.push(dlgBtn('Cancel', { x: 50, y: 140, w: 37, h: 13 }, 'selTime'));
      return { mode: 'dialog', formId, targets };
    }

    const sf = palm.selFont;
    if (sf && sf.result === null) {
      const targets = [];
      const FN = { 0: 'stdFont', 1: 'boldFont', 7: 'largeBoldFont' };
      for (const e of [{ font: 0, rect: { x: 57, y: 117, w: 14, h: 14 } },
                       { font: 1, rect: { x: 72, y: 117, w: 14, h: 14 } },
                       { font: 7, rect: { x: 87, y: 117, w: 14, h: 14 } }]) {
        targets.push({ kind: 'fontOption', id: -1, label: FN[e.font], item: e.font, source: 'selFont', ...pt(e.rect), bounds: e.rect });
      }
      targets.push(dlgBtn('OK', { x: 7, y: 141, w: 37, h: 12 }, 'selFont'));
      targets.push(dlgBtn('Cancel', { x: 50, y: 141, w: 37, h: 12 }, 'selFont'));
      return { mode: 'dialog', formId, targets };
    }

    const ss = palm.selSec;
    if (ss && ss.result === null) {
      const targets = [];
      const labels = ['Show Records', 'Mask Records', 'Hide Records'];
      const L = palm._selSecLayout();
      for (let i = 0; i < 3; i++) {
        const bounds = { ...L.opts[i].rect };
        targets.push({ kind: 'dialogOption', id: -1, label: labels[i], item: i, source: 'selSec', ...pt(bounds), bounds });
      }
      targets.push(dlgBtn('OK', { ...L.ok }, 'selSec'));
      targets.push(dlgBtn('Cancel', { ...L.cancel }, 'selSec'));
      return { mode: 'dialog', formId, targets };
    }

    const hd = palm.helpDlg;
    if (hd && hd.result === null && hd.okBtn) {
      // The Done button's rect is part of the dialog state itself.
      return { mode: 'dialog', formId, targets: [dlgBtn('Done', { ...hd.okBtn }, 'help')] };
    }

    const f = palm.activeForm;
    if (!f || !Array.isArray(f.objects)) return { mode: 'none', formId, targets: [] };
    const CTL_KIND = {
      0: 'button', 1: 'pushButton', 2: 'checkbox',
      3: 'popupTrigger', 4: 'selectorTrigger', 5: 'repeatButton',
    };
    const targets = [];
    for (const o of f.objects) {
      if (!o || o.hidden || !(o.attr & 0x8000)) continue; // usable + not FrmHideObject'd
      const b = o.bounds;
      if (!b || b.w <= 0 || b.h <= 0) continue;
      if (b.x >= 160 || b.y >= 160 || b.x + b.w <= 0 || b.y + b.h <= 0) continue;
      if (o.type === 1) {           // control
        if (!(o.attr & 0x4000)) continue; // disabled controls take no pen (_hitControl)
        const kind = CTL_KIND[o.style];
        if (!kind) continue;            // sliders (6/7) need a drag, not a tap
        targets.push({ kind, id: o.id, label: o.text || '', ...pt(b), bounds: { ...b } });
      } else if (o.type === 0) {    // field
        targets.push({ kind: 'field', id: o.id, label: '', ...pt(b), bounds: { ...b } });
      } else if (o.type === 2) {    // list
        if (o.triggerId) continue;      // popup lists open via their trigger instead
        const items = o.items || [];
        const top = o.topItem || 0;
        const rowsFit = Math.max(1, Math.floor(b.h / 11));
        const n = Math.min(rowsFit, items.length - top);
        if (n > 0) {
          for (let i = 0; i < n; i++) {
            const rb = { x: b.x, y: b.y + i * 11, w: b.w, h: 11 };
            targets.push({ kind: 'listRow', id: o.id, label: items[top + i] || '', item: top + i, ...pt(rb), bounds: rb });
          }
        } else {
          // Empty or custom-draw list: the area itself is the target.
          targets.push({ kind: 'list', id: o.id, label: '', ...pt(b), bounds: { ...b } });
        }
      } else if (o.type === 3) {    // table: one target per usable row
        const t = o.table;
        const nr = (t && t.rows && t.rows.length) || o.numRows || 0;
        if (!nr) continue;
        // Aim at the widest usable column when the layout is known.
        let cx = b.x + Math.floor(b.w / 2), col = -1;
        if (t && t.colWidth && t.colWidth.length) {
          let off = 0, bestW = -1;
          for (let c = 0; c < t.colWidth.length; c++) {
            const usable = !t.colUsable || t.colUsable[c];
            if (usable && t.colWidth[c] > bestW) {
              bestW = t.colWidth[c]; col = c;
              cx = b.x + off + Math.floor(t.colWidth[c] / 2);
            }
            off += (t.colWidth[c] || 0) + ((t.colSpacing && t.colSpacing[c]) || 0);
          }
        }
        let y = b.y;
        for (let r = 0; r < nr; r++) {
          const row = t && t.rows && t.rows[r];
          const h = row && row.height > 0 ? row.height : Math.floor(b.h / nr);
          if (h <= 0) continue;
          if (!row || row.usable) { // _tblDrawRow draws usable rows only
            const rb = { x: b.x, y, w: b.w, h };
            targets.push({
              kind: 'tableRow', id: o.id, label: '', row: r, ...(col >= 0 ? { col } : {}),
              x: Math.max(0, Math.min(159, cx)),
              y: Math.max(0, Math.min(159, Math.round(y + h / 2))),
              bounds: rb,
            });
          }
          y += h;
          if (y >= b.y + b.h) break;
        }
      }
    }
    // Source label: while a FrmDoDialog is up, activeForm IS the
    // dialog form (the trap adopts it on first entry and restores
    // the previous form when the dialog ends), and a FrmPopupForm
    // form is flagged modal when it is created. In both cases these
    // targets belong to a modal dialog, not to a normal form: the
    // dialog captures the pen, so the run reports mode 'dialog' and
    // callers aim at them with modal priority.
    const inDialog = !!(palm.doDialog && !palm.doDialog.result) || !!f.modal;
    const src = inDialog ? 'dialog' : 'form';
    for (const t of targets) t.source = src;
    // In a modal dialog, the form's default button (form.defaultButton
    // is the resource's defaultButtonId, kept on the runtime form)
    // dismisses the dialog when tapped; flag its target so callers
    // can weight it as a close button even if its label is custom.
    if (inDialog && f.defaultButton) {
      const dt = targets.find(t => t.id === f.defaultButton &&
        (t.kind === 'button' || t.kind === 'pushButton'));
      if (dt) dt.close = true;
    }
    return { mode: inDialog ? 'dialog' : 'form', formId, targets };
  }

  // Checkpoint metadata specific to this side.
  status() {
    const errs = this.palm.errorLog || [];
    return {
      depth: this.palm.screenDepth,
      form: this.palm.activeForm ? this.palm.activeForm.id : null,
      errorCount: errs.reduce((s, e) => s + (e.count || 1), 0),
      errorKinds: [...new Set(errs.map(e => e.kind))],
      errors: errs.slice(0, 8).map(e => ({
        kind: e.kind, detail: e.detail, count: e.count || 1,
        ...(e.trap !== undefined ? { trap: '0x' + e.trap.toString(16) } : {}),
      })),
      unimplementedTraps: (this.palm.trapLog || []).length,
      cpuError: this.cpu.error || null,
      halted: !!this.cpu.halted,
      appExited: !!this.palm.appExited,
    };
  }
}

module.exports = { ParmDriver };
