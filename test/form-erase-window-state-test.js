'use strict';
/*
 * ToDo 193 (Rally 1000 score screen drawn over the card table),
 * §4-263: form erasure must reach the DISPLAY regardless of the
 * draw window / clip the app left current.
 *
 * Rally 1000's .prc is not in testapp/, so the phone screenshot
 * (score labels over the previous screen's cards, the label cells'
 * green background cutting into the card bitmaps) was reproduced
 * synthetically instead: paint the display, leave the draw window
 * on an offscreen compose buffer (games do this -- AmidaDeGo's
 * startup leaves it there, see _drawForm) or leave a WinSetClip
 * rectangle set, then erase the form. Before the fix the erase
 * fill went into the offscreen buffer (display untouched: all
 * 25,600 pixels of the previous screen survived) or was clipped
 * to the leftover rectangle (only its 400 pixels erased), so the
 * incoming form drew over the residue. FrmEraseForm is documented
 * (Palm OS SDK Reference) as void FrmEraseForm(FormType *formP),
 * "Erase a form from the display" -- the form's own window, not
 * whatever window the app last drew into. The same isolation
 * covers the FrmReturnToForm / FrmCloseAllForms erase fills, and
 * the app's draw target / clip survive the erase unchanged.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');

const FB = 0xF00000;
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const vrun = virtualRun(cpu, palm, { base: 0 });
  launchApp(cpu, palm,
    fs.readFileSync(__dirname + '/../bundleApp/MemoPad.prc'), {
      systemBytes:
        fs.readFileSync(__dirname + '/../bundleApp/System.prc'),
    });
  const s = {
    cpu, palm,
    run: vrun,
    trap(t, args) {
      cpu.a[7] = 0x60000;
      for (let i = 0; i < 64; i++) cpu.w8(0x60000 + i, 0);
      let off = 0;
      for (const a of args || []) {
        if (a.s === 2) { cpu.w16(0x60000 + off, a.v); off += 2; }
        else { cpu.w32(0x60000 + off, a.v); off += 4; }
      }
      palm.traps[t](palm);
      return cpu.d[0] >>> 0;
    },
    paint(v) { cpu.mem.fill(v, FB, FB + 160 * 160); },
    remaining(v) {
      let n = 0;
      for (let i = 0; i < 160 * 160; i++)
        if (cpu.mem[FB + i] === v) n++;
      return n;
    },
    // The Memo list form is saveBehind; drop its saved bits so the
    // erase takes the fill path this test pins (the restore path
    // already writes the screen via _restoreRect).
    form() {
      const f = palm.activeForm;
      f._savedBehind = null;
      return f;
    },
    offscreen() {
      // WinCreateOffscreenWindow(160, 160, nativeFormat, &err)
      const win = s.trap(0xA1F7,
        [{ v: 160, s: 2 }, { v: 160, s: 2 }, { v: 2, s: 2 },
         { v: 0x61000 }]);
      const rec = palm.windows.get(win);
      cpu.mem.fill(0x55, rec.bits, rec.bits + 160 * 160);
      s.trap(0xA1FD, [{ v: win }]); // WinSetDrawWindow(offscreen)
      return { win, rec };
    },
    offRemaining(rec, v) {
      let n = 0;
      for (let i = 0; i < 160 * 160; i++)
        if (cpu.mem[rec.bits + i] === v) n++;
      return n;
    },
  };
  s.run(12000000);
  return s;
}

// ---- FrmEraseForm with the draw window left offscreen ----
{
  const s = boot();
  const f = s.form();
  s.paint(0x77); // the previous screen (Rally's card table)
  const { win, rec } = s.offscreen();
  s.trap(0xA172, [{ v: f.ptr }]); // FrmEraseForm(form)
  check('FrmEraseForm erases the display, not the offscreen buffer',
    s.remaining(0x77) === 0, 'residue=' + s.remaining(0x77));
  check('offscreen buffer is untouched by the form erase',
    s.offRemaining(rec, 0x55) === 160 * 160);
  check('draw window survives the erase',
    s.palm.drawWinPtr === win);
  check('form is marked not drawn', f.drawn === false);
}

// ---- FrmEraseForm with a leftover WinSetClip rectangle ----
{
  const s = boot();
  const f = s.form();
  s.paint(0x77);
  s.palm.clipRect = { x: 10, y: 10, w: 20, h: 20 };
  s.trap(0xA172, [{ v: f.ptr }]); // FrmEraseForm(form)
  check('FrmEraseForm is not clipped by a leftover clip rect',
    s.remaining(0x77) === 0, 'residue=' + s.remaining(0x77));
  check('clip rect survives the erase',
    !!s.palm.clipRect && s.palm.clipRect.w === 20);
}

// ---- FrmCloseAllForms with the draw window left offscreen ----
{
  const s = boot();
  s.form();
  s.paint(0x77);
  const { rec } = s.offscreen();
  s.trap(0xA1A1, []); // FrmCloseAllForms
  check('FrmCloseAllForms erases the display, not the offscreen buffer',
    s.remaining(0x77) === 0, 'residue=' + s.remaining(0x77));
  check('offscreen buffer is untouched by FrmCloseAllForms',
    s.offRemaining(rec, 0x55) === 160 * 160);
}

// ---- FrmReturnToForm erase fill with the draw window offscreen ----
{
  const s = boot();
  const f = s.form();
  s.paint(0x77);
  const { rec } = s.offscreen();
  s.trap(0xA19E, [{ v: 0, s: 2 }]); // FrmReturnToForm(0)
  check('FrmReturnToForm erases the display, not the offscreen buffer',
    s.remaining(0x77) === 0, 'residue=' + s.remaining(0x77));
  check('offscreen buffer is untouched by FrmReturnToForm',
    s.offRemaining(rec, 0x55) === 160 * 160);
  check('closing form is marked not drawn', f.drawn === false);
}

// ---- FrmDrawForm of a save-behind (non-modal) form erases underneath ----
// §4-265: the phone retest of internal 225 still showed Rally's
// card table under the score labels, so the erase-isolation fix
// was not the (only) missing piece. FrmDrawForm erases what is
// underneath for modal forms (OS 3.5) and for save-behind forms
// (the pre-3.5 rule, retained): a save-behind score form drawn
// over the card table must blank the table first, after capturing
// it as its saved-behind bits. Parm only filled for modal forms.
{
  const s = boot();
  const f = s.form();
  f.modal = false; f.saveBehind = true; f.drawn = false;
  f._savedBehind = null;
  s.paint(0x77); // the previous screen (Rally's card table)
  s.trap(0xA171, [{ v: f.ptr }]); // FrmDrawForm(form)
  check('save-behind FrmDrawForm erases what is underneath',
    s.remaining(0x77) === 0, 'residue=' + s.remaining(0x77));
  check('save-behind bits were captured before the erase',
    !!f._savedBehind && f._savedBehind.data.some(v => v === 0x77));
  // A redraw while the form is already up must not blank the
  // app's own painting (the pre-erase is a first-appearance act).
  s.paint(0x66);
  s.palm._drawForm(f);
  check('save-behind redraw does not blank app painting',
    s.remaining(0x66) > 0, 'remaining=' + s.remaining(0x66));
}

// ---- save-behind pre-erase is not clipped by a leftover clip ----
{
  const s = boot();
  const f = s.form();
  f.modal = false; f.saveBehind = true; f.drawn = false;
  f._savedBehind = null;
  s.paint(0x77);
  s.palm.clipRect = { x: 10, y: 10, w: 20, h: 20 };
  s.trap(0xA171, [{ v: f.ptr }]); // FrmDrawForm(form)
  check('save-behind pre-erase is not clipped by a leftover clip rect',
    s.remaining(0x77) === 0, 'residue=' + s.remaining(0x77));
}

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
