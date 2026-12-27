'use strict';
/*
 * ToDo 261: AcidFreeCell's Tips form rendered magenta/green on the
 * user's phone (2026-12-18). Cause: the app installs its own
 * display palette with WinPalette before showing the Tips form --
 * most entries are magenta placeholders, with black/white reserved
 * at entries 224/225 for the UI -- but Parm's OS form drawing
 * painted with the raw fore/back indices 255/0 (and _drawControl
 * shortcut pure black/white to 255/0), so the dialog fill showed
 * palette[0] (magenta) and the text palette[255] instead of the
 * UI colors resolved against the live palette. On hardware the
 * Form/Control managers draw in the UI color table colors
 * (UIFormFrame/UIFormFill, UIDialogFrame/UIDialogFill,
 * UIObjectForeground/UIObjectFill -- SDK Reference Document
 * 3003-002, "UI Color List"), whose indices are resolved against
 * the current palette, exactly what UIColorGetTableEntryIndex
 * returns. AcidFreeCell reserving 224=black / 225=white is the
 * app side of that contract.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// ---- synthetic: modal form under an AcidFreeCell-shaped palette ----
{
  const cpu = new CPU68K(); const palm = new PalmOS(cpu);
  // AcidFreeCell-shaped palette: 0..223 magenta, 224 black,
  // 225 white, 255 green.
  const pal = palm._sysPalette();
  for (let i = 0; i < 256; i++) pal[i] = [255, 0, 255];
  pal[224] = [0, 0, 0]; pal[225] = [255, 255, 255]; pal[255] = [0, 255, 0];
  palm.foreColor = 255; palm.backColor = 0; palm.textColor = 255;
  const form = {
    id: 1000, ptr: 0x50000, bounds: { x: 2, y: 2, w: 156, h: 156 },
    modal: true, frameType: 0x0302, drawn: false, helpID: 0,
    objects: [
      { type: 9, text: 'Tips', attr: 0x8000, bounds: { x: 2, y: 2, w: 156, h: 12 } },
      { type: 8, text: 'Welcome', font: 0, attr: 0x8000, bounds: { x: 6, y: 24, w: 80, h: 11 } },
      { type: 1, style: 0, text: 'Done', font: 0, attr: 0xC100, bounds: { x: 6, y: 140, w: 36, h: 12 } },
    ],
  };
  palm.forms.set(palm._formKey(form.ownerDb, 1000), form); palm.formsByPtr.set(form.ptr, form);
  palm._drawForm(form);
  const px = (x, y) => cpu.r8(0xF00000 + y * 160 + x);
  const hist = {};
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) { const v = px(x, y); hist[v] = (hist[v] || 0) + 1; }
  check('dialog fill is UI white (225), not palette[0] magenta',
    px(80, 80) === 225, 'px=' + px(80, 80));
  check('title band is UI black (224), not palette[255] green',
    px(4, 4) === 224, 'px=' + px(4, 4));
  check('no magenta/green placeholder pixels on the dialog',
    !hist[0] && !hist[255], JSON.stringify(hist));
  check('app draw colors restored after form draw',
    palm.foreColor === 255 && palm.backColor === 0 && palm.textColor === 255);
}

// ---- AcidFreeCell end to end: Tips form after startup ----
{
  const ROOT = path.join(__dirname, '..');
  const load = f => new Uint8Array(fs.readFileSync(path.join(ROOT, f)));
  const EMB = [load('bundleApp/Launcher.prc'), load('testapp/AcidFreeCell.prc')];
  const cpu = new CPU68K(), palm = new PalmOS(cpu);
  let vnow = Date.now(); palm.nowFn = () => vnow;
  launchApp(cpu, palm, EMB[1],
    { systemBytes: load('bundleApp/System.prc'), installedApps: EMB, embeddedApps: EMB });
  const runChunk = (n) => {
    for (let i = 0; i < n && !cpu.error; i++) {
      cpu.step();
      if (cpu.suspended || palm.appExited) break;
    }
  };
  for (let k = 0; k < 80 && !cpu.suspended && !cpu.error; k++) runChunk(1000000);
  // The Tips form appears on a timer shortly after the game form.
  for (let s = 0; s < 40 && !(palm.activeForm && palm.activeForm.id === 1000); s++) {
    vnow += 250;
    for (let k = 0; k < 20; k++) { runChunk(200000); if (cpu.suspended) cpu.step(); }
  }
  check('AcidFreeCell reaches the Tips form (1000)',
    palm.activeForm && palm.activeForm.id === 1000,
    'form=' + (palm.activeForm && palm.activeForm.id) + ' err=' + cpu.error);
  const hist = {};
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
    const v = cpu.r8(0xF00000 + y * 160 + x); hist[v] = (hist[v] || 0) + 1;
  }
  const pal = palm.screenPaletteRGB();
  const top = Object.entries(hist).sort((a, b) => b[1] - a[1]).slice(0, 4);
  check('Tips background displays white, not magenta',
    pal[top[0][0]].join() === '255,255,255',
    'top=' + top.map(([v, c]) => v + ':' + c + '/' + pal[v].join(',')).join(' '));
  check('Tips ink displays black',
    top.some(([v]) => pal[v].join() === '0,0,0'),
    'top=' + top.map(([v, c]) => v + ':' + c + '/' + pal[v].join(',')).join(' '));
  check('no CPU fault / unimplemented traps',
    !cpu.error && palm.trapLog.length === 0,
    'err=' + cpu.error + ' traps=' + JSON.stringify(palm.trapLog.slice(0, 3)));
}

console.log(fails === 0 ? 'TODO261 ALL PASS' : ('TODO261 FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
