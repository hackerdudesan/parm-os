'use strict';
// Address Book EDIT form table-label alignment (§4-113, ToDo 44).
//
// The 2026-11-30 comparison session recorded "edit form label row
// pitch slightly small, accumulating downward". Pixel measurement of
// that report (AddressBook-20261130-100230, checkpoint edit-typed)
// shows the vertical pitch is in fact identical on both sides (11px
// rows, label tops at the same y) -- the real difference is
// HORIZONTAL: the ROM Table Manager draws table label items
// (style 3) RIGHT-justified in the cell with a ':' appended, and
// popup items (style 5) as an 8x4 down-arrow on the left of a
// right-justified label. Parm drew both left-aligned at b.x + 1,
// labels without the colon and the popup arrow at the cell's right
// edge, so every label sat too far left and the diff image showed
// the label text doubled.
//
// Measured on the ROM reference (label column cell x=0, w=46):
//   style 3, advance ends at b.x + b.w:
//     "First name:" ink from x=1, "Title:" from 25, "Company:"
//     from 5, "Address:" from 12 (advance widths 45/21/41/34).
//   style 5, advance ends at b.x + b.w - 2, arrow ink at
//   textStart-12 .. textStart-5, top = text anchor + 4:
//     "Work" from 22 (arrow 10..17), "Fax" from 29 (arrow 17..24),
//     "E-mail" from 19 (arrow 7..14).
//   While the table is editing, the current row's label cell is
//   inverted over (x, y, w, fontLineHeight): the "Last name" label
//   renders white-on-black over rows 18..28 (row height is 15).
//
// This test pins the rendered geometry at depth 1 and depth 8
// (the user's phone condition).
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp, parsePrc } = require('../prcloader.js');
const REAL = path.join(__dirname, '../bundleApp');
const systemBytes = new Uint8Array(fs.readFileSync(path.join(REAL, 'System.prc')));
const APP_FILES = ['Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(path.join(__dirname, '../bundleApp/Launcher.prc')));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(path.join(REAL, f))))];
const byCreator = {};
for (const b of installed) byCreator[parsePrc(b).creator] = b;
const PEN = 0xFF0000;
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  ok ' : '  FAIL ') + name + (extra !== undefined ? ' (' + extra + ')' : ''));
  if (!cond) failures++;
}

function boot(depth) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm._setScreenMode(depth, depth === 8);
  launchApp(cpu, palm, byCreator['addr'], { systemBytes, installedApps: installed });
  const run = virtualRun(cpu, palm);
  function tap(x, y) {
    cpu.w8(PEN, 1); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(60000);
    cpu.w8(PEN, 0); run(900000);
  }
  run(1500000);
  tap(108, 152); // New
  run(1000000);
  const T = palm._screenTarget();
  const ink = (x, y) => palm._getVal(T, x, y) !== 0;
  function inkExtent(y0, y1, xMax) {
    let mn = 999, mx = -1;
    for (let y = y0; y <= y1; y++) for (let x = 0; x <= xMax; x++)
      if (ink(x, y)) { if (x < mn) mn = x; if (x > mx) mx = x; }
    return [mn, mx];
  }
  function inkCount(x0, y0, w, h) {
    let n = 0;
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (ink(x, y)) n++;
    return n;
  }
  return { palm, ink, inkExtent, inkCount };
}

// Row bands in the edit table (bounds from the running app):
// row0 Last name y18 h15, then pitch 11: r1 33, r2 Title 44,
// r3 Company 55, r4 Work 66, r5 Home 77, r6 Fax 88, r7 Other 99,
// r8 E-mail 110, r9 Address 121.
for (const depth of [1, 8]) {
  const { inkExtent, inkCount } = boot(depth);
  const tag = 'depth' + depth + ' ';
  // style 3 labels: right-justified, colon appended
  let [mn] = inkExtent(46, 52, 46);
  check(tag + '"Title:" starts at x=25', mn === 25, 'min=' + mn);
  [, mn] = [0, inkExtent(57, 63, 46)[0]];
  check(tag + '"Company:" starts at x=5', mn === 5, 'min=' + mn);
  mn = inkExtent(123, 129, 46)[0];
  check(tag + '"Address:" starts at x=12', mn === 12, 'min=' + mn);
  mn = inkExtent(35, 41, 46)[0];
  check(tag + '"First name:" starts at x=1', mn === 1, 'min=' + mn);
  // colon present at the right end of a style-3 label (ink at x>=42 in Title band rows 48/52 area)
  check(tag + 'colon ink near right edge of "Title:"', inkCount(42, 46, 5, 7) >= 2, 'n=' + inkCount(42, 46, 5, 7));
  // style 5 popups: text right-justified (advance end = w-2), arrow on the left
  mn = inkExtent(68, 74, 46)[0];
  check(tag + '"Work" popup arrow starts at x=10', mn === 10, 'min=' + mn);
  mn = inkExtent(90, 96, 46)[0];
  check(tag + '"Fax" popup arrow starts at x=17', mn === 17, 'min=' + mn);
  // arrow top row is 8px wide at ty+4 (Fax row y=88 -> arrow rows 92..95)
  check(tag + 'Fax arrow top row spans x17..24', inkCount(17, 92, 8, 1) === 8 && inkCount(16, 92, 1, 1) === 0 && inkCount(25, 92, 1, 1) === 0,
    'row=' + inkCount(17, 92, 8, 1));
  // no arrow at the cell's right edge anymore (old Parm drew it at x40..44,
  // rows ay-1..ay+1 around the middle: check the Fax band right side is
  // text only -- the 'x' of Fax ends by x=44 and nothing sits at x45..46)
  check(tag + 'nothing at label column right edge x45..46 (Fax band)', inkCount(45, 90, 2, 7) === 0, 'n=' + inkCount(45, 90, 2, 7));
  // editing row's label inverted over (x, y, w, fontHeight=11)
  check(tag + '"Last name" label cell inverted (block ink)', inkCount(0, 18, 46, 11) >= 400, 'n=' + inkCount(0, 18, 46, 11));
  check(tag + 'inversion is only 11px tall (row 29..32 label column empty)', inkCount(0, 29, 46, 4) === 0, 'n=' + inkCount(0, 29, 46, 4));
}

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
