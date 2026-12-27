'use strict';
/*
 * ToDo 155 (§4-226) — standard alert header garbled.
 *
 * User screenshot: DA Launcher's About alert title
 * "DA Launcherについて" rendered as connected blobs, and the
 * type icon read as "[i]" brackets.
 *
 * Root cause: Misaki has no bold variant, so boldFont synthesizes
 * bold by smearing each glyph 1 px right. The plain smear filled
 * every 1 px counter/gap in the 8 px glyphs, and on the OS-UI
 * path (_drawStrip) it also plotted col+1 unclipped, bridging
 * into the next character's cell. The smear is now
 * counter-preserving and cell-bound in both drawing paths
 * (_jpBitBold): it lands only where a 2 px gap follows and never
 * in the cell's last column.
 *
 * The type icon is now an 11x11 Parm-original outline whose shape
 * carries the type (circle / circle / triangle / octagon) with
 * the type letter inked inside, instead of a square box with a
 * left-aligned letter.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { JP_FONT_DATA } = require('../jpfont.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const B = (arr) => String.fromCharCode(...arr);
const NI_TSU_I_TE = B([0x82, 0xC9, 0x82, 0xC2, 0x82, 0xA2, 0x82, 0xC4]); // について
const ICHI = B([0x88, 0xEA]); // 一 (full-width horizontal bar)

function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const img = palm.sysPrefsBytes();
  img[10] = 6; img[2] = 13; // Japanese
  palm.setSysPrefsBytes(img);
  return palm;
}
const ink = (palm, x, y) => palm._getVal(palm._screenTarget(), x, y) !== 0;
function inkCount(palm, x0, y0, w, h) {
  let n = 0;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (ink(palm, x, y)) n++;
  return n;
}

// ---------- bold Japanese smear stays in its cell ----------
{
  const palm = makeOs();
  palm.fontID = 1; // boldFont
  palm._drawText(0, 0, ICHI, false, palm._font());
  check('bold 一: no ink beyond the 8px advance cell',
    inkCount(palm, 8, 0, 4, 16) === 0, 'ink=' + inkCount(palm, 8, 0, 4, 16));
  check('bold 一: glyph itself drawn', inkCount(palm, 0, 0, 8, 16) > 0);
}
{
  // Rendered について equals the raw Misaki bitmaps with the
  // counter-preserving smear applied, cell by cell.
  const palm = makeOs();
  palm.fontID = 1;
  const Y = 20;
  palm._drawText(0, Y, NI_TSU_I_TE, false, palm._font());
  const set = JP_FONT_DATA.misaki;
  const data = Buffer.from(set.glyphsB64, 'base64');
  const jis = (lead, trail) => {
    const a = lead - (lead <= 0x9F ? 0x81 : 0xC1);
    let ku, ten;
    if (trail >= 0x9F) { ku = 2 * a + 2; ten = trail - 0x9E; }
    else { ku = 2 * a + 1; ten = trail - (trail <= 0x7E ? 0x3F : 0x40); }
    return (ku - 1) * 94 + (ten - 1);
  };
  const raw = (idx, row, col) => {
    if (col < 0 || col >= 8) return false;
    const base = idx * set.h * set.rowBytes + row * set.rowBytes;
    return ((data[base + (col >> 3)] >> (7 - (col & 7))) & 1) !== 0;
  };
  const OFF = 2; // bold Misaki topOff (ToDo 88)
  let ok = true, smearPx = 0;
  const bytes = [0x82, 0xC9, 0x82, 0xC2, 0x82, 0xA2, 0x82, 0xC4];
  for (let g = 0; g < 4; g++) {
    const idx = jis(bytes[g * 2], bytes[g * 2 + 1]);
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      const want = raw(idx, row, col) ||
        (col > 0 && col + 1 < 8 && raw(idx, row, col - 1) && !raw(idx, row, col + 1));
      if (want && !raw(idx, row, col)) smearPx++;
      if (ink(palm, g * 8 + col, Y + OFF + row) !== want) ok = false;
    }
  }
  check('bold について: counter-preserving smear, cell-bound', ok);
  check('bold について: smear still thickens somewhere', smearPx > 0, 'smearPx=' + smearPx);
  check('bold について: no ink beyond the string width',
    inkCount(palm, 32, Y, 4, 16) === 0);
}

// ---------- alert header: icon shape + title inside the box ----------
{
  const patterns = [];
  for (let type = 0; type < 4; type++) {
    const palm = makeOs();
    palm._showAlert(1100, {
      type, title: 'DA Launcher' + NI_TSU_I_TE,
      message: 'body', buttons: ['OK'], defaultButton: 0,
    }, null);
    const a = palm.alert;
    check('alert type ' + type + ' is up', !!a);
    if (!a) continue;
    const ix = a.box.x + 8, iy = a.box.y + 19; // ToDo 573: icon below the title band
    check('alert type ' + type + ': icon top corners empty (not a square box)',
      !ink(palm, ix, iy) && !ink(palm, ix + 10, iy));
    check('alert type ' + type + ': icon drawn', inkCount(palm, ix, iy, 11, 11) > 15,
      'ink=' + inkCount(palm, ix, iy, 11, 11));
    let pat = '';
    for (let y = 0; y < 11; y++) for (let x = 0; x < 11; x++) pat += ink(palm, ix + x, iy + y) ? '#' : '.';
    patterns.push(pat);
    // Title ink stays inside the alert box (ToDo 573: the title
    // is centered in the title band, truncated to fit).
    const tw = palm._textWidth(a.title, palm._font());
    check('alert type ' + type + ': title fits the box',
      tw <= a.box.w, 'tw=' + tw + ' boxW=' + a.box.w);
  }
  check('four alert icons are pairwise distinct',
    new Set(patterns).size === 4);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
