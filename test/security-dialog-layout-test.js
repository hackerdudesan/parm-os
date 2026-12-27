'use strict';
/*
 * ToDo 157 (§4-228) — Security (Private Records) dialog garbled.
 *
 * User screenshot: Show/Mask/Hide Records and OK/Cancel overlapped.
 * The dialog box was 74px tall, putting the OK/Cancel row 3px over
 * the bottom of Hide Records. The box is now tall enough for the
 * title, three options, a gap, and the button row.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const palm = new PalmOS(new CPU68K());
const L = palm._selSecLayout();
const inside = (r) => r.x >= L.box.x && r.y >= L.box.y &&
  r.x + r.w <= L.box.x + L.box.w && r.y + r.h <= L.box.y + L.box.h;
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w &&
  a.y < b.y + b.h && b.y < a.y + a.h;

check('all options and buttons fit inside the dialog box',
  L.opts.every(e => inside(e.rect)) && inside(L.ok) && inside(L.cancel),
  JSON.stringify(L));
check('options do not overlap each other',
  !overlaps(L.opts[0].rect, L.opts[1].rect) &&
  !overlaps(L.opts[1].rect, L.opts[2].rect));
check('OK/Cancel do not overlap Hide Records',
  !overlaps(L.opts[2].rect, L.ok) && !overlaps(L.opts[2].rect, L.cancel),
  'hideBottom=' + (L.opts[2].rect.y + L.opts[2].rect.h) + ' buttonTop=' + L.ok.y);
check('gap between Hide Records and the button row',
  L.ok.y - (L.opts[2].rect.y + L.opts[2].rect.h) >= 3);

// Rendered form: the gap rows carry no ink, and each control draws.
palm._showSelectSec(0);
const ink = (x, y) => palm._getVal(palm._screenTarget(), x, y) !== 0;
let gapInk = 0;
for (let y = L.opts[2].rect.y + L.opts[2].rect.h; y < L.ok.y; y++)
  for (let x = L.box.x + 3; x < L.box.x + L.box.w - 3; x++)
    if (ink(x, y)) gapInk++;
check('rendered gap rows are blank', gapInk === 0, 'ink=' + gapInk);
for (const [name, r] of [['Show', L.opts[0].rect], ['Mask', L.opts[1].rect],
                         ['Hide', L.opts[2].rect], ['OK', L.ok], ['Cancel', L.cancel]]) {
  let n = 0;
  for (let y = r.y; y < r.y + r.h; y++)
    for (let x = r.x; x < r.x + r.w; x++) if (ink(x, y)) n++;
  check(name + ' renders ink', n > 0, 'ink=' + n);
  const hit = palm._selSecHit(r.x + (r.w >> 1), r.y + (r.h >> 1));
  check(name + ' center hit-tests to itself', !!hit &&
    hit.rect.x === r.x && hit.rect.y === r.y);
}
palm._dismissSelectSec();

console.log(fails === 0 ? 'SECURITY-DIALOG-LAYOUT ALL PASS' :
  ('SECURITY-DIALOG-LAYOUT FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
