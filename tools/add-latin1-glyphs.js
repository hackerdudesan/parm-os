'use strict';
/*
 * add-latin1-glyphs.js — fill the blank Palm Latin glyphs
 * (0x80..0xFF, repertoire in tools/latin1-repertoire.js) in the
 * four Latin text fonts (std / bold / large / largeBold) by
 * composing them from the fonts' own existing glyphs plus simple
 * diacritic/symbol strokes drawn for this project (ToDo 599-8).
 *
 * The symbol / symbol11 / symbol7 / led fonts carry no Latin
 * range (firstChar..lastChar cover symbol codes only, as in the
 * Palm OS NFNT set), so they are not touched.
 *
 * Safety contract: a glyph that already has ink is NEVER
 * overwritten, and no width/BBX/metadata line is changed — only
 * the BITMAP rows of currently-blank defined glyphs are filled,
 * inside their existing slice width. The author can therefore
 * hand-edit any generated glyph in the BDF and re-running this
 * tool will keep the edit. NBSP (0xA0) stays blank.
 *
 *   node tools/add-latin1-glyphs.js [--check]
 *
 * --check reports blank defined glyphs without writing.
 */
const fs = require('fs');
const path = require('path');
const { palmLatinDefined, PALM_LATIN_BLANK_OK } =
  require('./latin1-repertoire.js');

const ROOT = path.join(__dirname, '..');
const FONTS = [
  ['std', 0, false], ['bold', 1, true],
  ['large', 2, false], ['largeBold', 7, true],
];

function parseBdf(text) {
  const chars = new Map();
  for (const block of text.split('STARTCHAR').slice(1)) {
    const code = parseInt(block.match(/ENCODING (-?\d+)/)[1], 10);
    const width = parseInt(block.match(/X_PALM_WIDTH (-?\d+)/)[1], 10);
    const rows = block.split('BITMAP\n')[1].split('\nENDCHAR')[0].split('\n');
    chars.set(code, { width, rows });
  }
  return chars;
}
const inkRows = (rows) => rows
  .map((r, i) => (r.includes('1') ? i : -1)).filter(i => i >= 0);
const inkCols = (rows) => {
  let lo = 1e9, hi = -1;
  for (const r of rows) for (let x = 0; x < r.length; x++)
    if (r[x] === '1') { lo = Math.min(lo, x); hi = Math.max(hi, x); }
  return [lo, hi];
};

class Canvas {
  constructor(w, h) {
    this.w = w; this.h = h;
    this.g = Array.from({ length: h }, () => new Array(w).fill(0));
  }
  set(x, y) {
    x = Math.round(x); y = Math.round(y);
    if (x >= 0 && x < this.w && y >= 0 && y < this.h) this.g[y][x] = 1;
  }
  clear(x, y) {
    if (x >= 0 && x < this.w && y >= 0 && y < this.h) this.g[y][x] = 0;
  }
  line(x0, y0, x1, y1, t = 1) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= n; i++) {
      const x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * i / n;
      for (let dy = 0; dy < t; dy++)
        for (let dx = 0; dx < t; dx++) this.set(x + dx, y + dy);
    }
  }
  hline(x0, x1, y, t = 1) { this.line(x0, y, x1, y, t); }
  vline(x, y0, y1, t = 1) { this.line(x, y0, x, y1, t); }
  ellipse(cx, cy, rx, ry, t = 1) {
    for (let a = 0; a < Math.PI * 2; a += 0.05)
      for (let dy = 0; dy < t; dy++)
        for (let dx = 0; dx < t; dx++)
          this.set(cx + rx * Math.cos(a) + dx, cy + ry * Math.sin(a) + dy);
  }
  blit(rows, dx = 0, dy = 0) {
    rows.forEach((r, y) => {
      for (let x = 0; x < r.length; x++)
        if (r[x] === '1') this.set(x + dx, y + dy);
    });
  }
  // Nearest-neighbour scale of a glyph's ink bounding box into
  // the target box (for superscript digits, (C)/(R) inner
  // letters, fractions, TM, section sign halves).
  blitScaled(rows, dx, dy, w, h) {
    const ir = inkRows(rows), [lo, hi] = inkCols(rows);
    if (!ir.length) return;
    const sw = hi - lo + 1, sh = ir[ir.length - 1] - ir[0] + 1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx = lo + Math.floor(x * sw / w);
      const sy = ir[0] + Math.floor(y * sh / h);
      if (rows[sy][sx] === '1') this.set(dx + x, dy + y);
    }
  }
  rows() { return this.g.map(r => r.join('')); }
  hasInk() { return this.g.some(r => r.includes(1)); }
}

// One font's composition context: metrics measured from its own
// existing glyphs, so marks sit on the author's grid.
function makeCtx(chars, bold) {
  const H = chars.get(65).rows.length;
  const capTop = inkRows(chars.get(65).rows)[0];
  const capBot = inkRows(chars.get(65).rows).slice(-1)[0];
  const xTop = inkRows(chars.get(97).rows)[0];
  const descBot = inkRows(chars.get(103).rows).slice(-1)[0];
  return {
    chars, bold, H, capTop, capBot, xTop, descBot,
    midY: Math.round((xTop + capBot) / 2),
    t: bold ? 2 : 1,                       // stroke thickness
    dot: (bold || H >= 14) ? 2 : 1,        // diacritic dot size
    glyph: (ch) => chars.get(ch.charCodeAt(0)).rows,
    width: (ch) => chars.get(ch.charCodeAt(0)).width,
  };
}

// Diacritic mark above a base whose ink top is `top` (capTop for
// capitals, xTop for lowercase), centred in width W.
function markAbove(cv, ctx, kind, W, top) {
  const cx = (W - 1) / 2, y1 = top - 1, y0 = top - 2, t = ctx.t;
  const span = Math.max(1, Math.min(2, Math.floor(W / 2) - (t > 1 ? 1 : 0)));
  switch (kind) {
    case 'grave': cv.line(cx + span, y0, cx - span, y1, t); break;
    case 'acute': cv.line(cx - span, y0, cx + span, y1, t); break;
    case 'circ': cv.line(cx - span, y1, cx, y0, t);
      cv.line(cx, y0, cx + span, y1, t); break;
    case 'caron': cv.line(cx - span, y0, cx, y1, t);
      cv.line(cx, y1, cx + span, y0, t); break;
    case 'tilde':
      cv.line(cx - span, y1, cx - 1, y0, t);
      cv.line(cx - 1, y0, cx + 1, y1, t);
      cv.line(cx + 1, y1, cx + span + 1, y0, t); break;
    case 'diaer': {
      const d = ctx.dot, gap = Math.max(1, Math.round(W / 4));
      for (const s of [-1, 1])
        for (let dy = 0; dy < d; dy++)
          for (let dx = 0; dx < d; dx++)
            cv.set(cx + s * gap - (d - 1) / 2 + dx, y1 - d + 1 + dy);
      break;
    }
    case 'ring': {
      const rw = Math.min(W - 2, ctx.H >= 14 ? 4 : 3);
      cv.ellipse(cx, (y0 + y1) / 2, rw / 2, 0.6, 1);
      cv.hline(cx - rw / 2, cx + rw / 2, y0);
      cv.hline(cx - rw / 2, cx + rw / 2, y1);
      break;
    }
  }
}
function cedillaBelow(cv, ctx, W) {
  const cx = Math.round((W - 1) / 2), y0 = ctx.capBot + 1;
  cv.vline(cx, y0, Math.min(ctx.H - 1, y0 + 1), ctx.t);
  cv.hline(cx - 1, cx, Math.min(ctx.H - 1, y0 + 1), 1);
  cv.set(cx - 1, Math.min(ctx.H - 1, y0 + 2) - 1);
}

// Base letter centred in the target width (cropped if wider).
function baseCanvas(ctx, baseCh, W) {
  const cv = new Canvas(W, ctx.H);
  const rows = ctx.glyph(baseCh);
  cv.blit(rows, Math.round((W - rows[0].length) / 2), 0);
  return cv;
}
function accented(ctx, baseCh, kind, W) {
  const cv = baseCanvas(ctx, baseCh, W);
  const upper = baseCh >= 'A' && baseCh <= 'Z';
  if (baseCh === 'i') // the dot is replaced by the accent
    for (let y = 0; y < ctx.xTop; y++)
      for (let x = 0; x < W; x++) cv.clear(x, y);
  if (kind === 'cedilla') cedillaBelow(cv, ctx, W);
  else markAbove(cv, ctx, kind, W, upper ? ctx.capTop : ctx.xTop);
  return cv;
}

// code -> [baseChar, mark] for the regular accented letters.
const ACCENTED = {};
{
  const groups = [
    [0xC0, 'A', ['grave', 'acute', 'circ', 'tilde', 'diaer', 'ring']],
    [0xC8, 'E', ['grave', 'acute', 'circ', 'diaer']],
    [0xCC, 'I', ['grave', 'acute', 'circ', 'diaer']],
    [0xD2, 'O', ['grave', 'acute', 'circ', 'tilde', 'diaer']],
    [0xD9, 'U', ['grave', 'acute', 'circ', 'diaer']],
    [0xE0, 'a', ['grave', 'acute', 'circ', 'tilde', 'diaer', 'ring']],
    [0xE8, 'e', ['grave', 'acute', 'circ', 'diaer']],
    [0xEC, 'i', ['grave', 'acute', 'circ', 'diaer']],
    [0xF2, 'o', ['grave', 'acute', 'circ', 'tilde', 'diaer']],
    [0xF9, 'u', ['grave', 'acute', 'circ', 'diaer']],
  ];
  for (const [start, base, marks] of groups)
    marks.forEach((m, i) => { ACCENTED[start + i] = [base, m]; });
  ACCENTED[0xC7] = ['C', 'cedilla'];
  ACCENTED[0xE7] = ['c', 'cedilla'];
  ACCENTED[0xD1] = ['N', 'tilde'];
  ACCENTED[0xF1] = ['n', 'tilde'];
  ACCENTED[0xDD] = ['Y', 'acute'];
  ACCENTED[0xFD] = ['y', 'acute'];
  ACCENTED[0xFF] = ['y', 'diaer'];
  ACCENTED[0x8A] = ['S', 'caron'];
  ACCENTED[0x9A] = ['s', 'caron'];
  ACCENTED[0x9F] = ['Y', 'diaer'];
}

function compose(ctx, code, W) {
  const { capTop, capBot, xTop, descBot, midY, t } = ctx;
  const cx = (W - 1) / 2;
  const cv = new Canvas(W, ctx.H);
  if (ACCENTED[code]) {
    const [base, mark] = ACCENTED[code];
    return accented(ctx, base, mark, W);
  }
  switch (code) {
    case 0x80: { // euro: C with a double bar
      cv.blit(ctx.glyph('C'), Math.round((W - ctx.width('C')) / 2), 0);
      cv.hline(0, cx, midY - 1, 1); cv.hline(0, cx, midY + 1, 1);
      return cv;
    }
    case 0x82: // single low quote: the comma itself
      cv.blit(ctx.glyph(','), Math.round((W - ctx.width(',')) / 2), 0);
      return cv;
    case 0x83: { // florin: f with a descender hook
      const dx = Math.round((W - ctx.width('f')) / 2);
      cv.blit(ctx.glyph('f'), dx, 0);
      const stemX = dx + inkCols(ctx.glyph('f'))[1] - (t - 1);
      cv.vline(stemX, capBot, descBot, t);
      cv.hline(stemX - 1, stemX, descBot, 1);
      return cv;
    }
    case 0x84: { // double low quote
      const w = ctx.width(',');
      cv.blit(ctx.glyph(','), 0, 0);
      cv.blit(ctx.glyph(','), W - w, 0);
      return cv;
    }
    case 0x86: // dagger
      cv.vline(cx, capTop, capBot, t);
      cv.hline(0, W - 1, xTop, t); return cv;
    case 0x87: // double dagger
      cv.vline(cx, capTop, capBot, t);
      cv.hline(0, W - 1, xTop, t);
      cv.hline(0, W - 1, midY + 1, t); return cv;
    case 0x88: markAbove(cv, ctx, 'circ', W, xTop + 1); return cv;
    case 0x89: { // per mille: % plus a small zero
      cv.blit(ctx.glyph('%'), 0, 0);
      const sw = Math.max(3, W - ctx.width('%') + 1);
      cv.blitScaled(ctx.glyph('0'), W - sw, capBot - 3, sw, 4);
      return cv;
    }
    case 0x8B: // single left guillemet
      cv.line(W - 2, capTop + 1, 0, midY, t);
      cv.line(0, midY, W - 2, capBot - 1, t); return cv;
    case 0x9B: // single right guillemet
      cv.line(1, capTop + 1, W - 1, midY, t);
      cv.line(W - 1, midY, 1, capBot - 1, t); return cv;
    case 0x8C: case 0x9C: case 0xC6: case 0xE6: { // ligatures
      const [a, b] = code === 0x8C ? ['C', 'E'] : code === 0x9C ? ['c', 'e']
        : code === 0xC6 ? ['A', 'E'] : ['a', 'e'];
      cv.blit(ctx.glyph(a), 0, 0);
      cv.blit(ctx.glyph(b), W - ctx.width(b), 0);
      return cv;
    }
    case 0x91: case 0x93: { // left single/double quote: raised comma, flipped
      const rows = ctx.glyph(',');
      const flipped = rows.slice().reverse();
      const n = code === 0x91 ? 1 : 2;
      for (let i = 0; i < n; i++)
        cv.blit(flipped, n === 1 ? Math.round((W - rows[0].length) / 2)
          : i * (W - rows[0].length), capTop - inkRows(flipped)[0]);
      return cv;
    }
    case 0x92: case 0x94: { // right single/double quote
      const rows = ctx.glyph("'");
      const n = code === 0x92 ? 1 : 2;
      for (let i = 0; i < n; i++)
        cv.blit(rows, n === 1 ? Math.round((W - rows[0].length) / 2)
          : i * (W - rows[0].length), 0);
      return cv;
    }
    case 0x96: cv.hline(1, W - 2, midY, t); return cv; // en dash
    case 0x97: cv.hline(0, W - 1, midY, t); return cv; // em dash
    case 0x98: markAbove(cv, ctx, 'tilde', W, capTop + 2); return cv;
    case 0x99: { // trademark: small raised T and M
      const h = Math.max(3, Math.round((capBot - capTop) / 2));
      const w1 = Math.max(3, Math.floor(W / 3));
      cv.hline(0, w1 - 1, capTop, t);
      cv.vline((w1 - 1) / 2, capTop, capTop + h, t);
      const mx = w1 + 1, mw = W - mx;
      cv.vline(mx, capTop, capTop + h, t);
      cv.vline(W - 1 - (t - 1), capTop, capTop + h, t);
      cv.line(mx, capTop, mx + mw / 2, capTop + h / 2, t);
      cv.line(W - 1, capTop, mx + mw / 2, capTop + h / 2, t);
      return cv;
    }
    case 0xA1: // inverted exclamation
      cv.blit(ctx.glyph('!').slice().reverse(),
        Math.round((W - ctx.width('!')) / 2), 0);
      return cv;
    case 0xA2: { // cent: c with a vertical stroke
      const c = baseCanvas(ctx, 'c', W);
      c.vline(cx, capTop, capBot, t); return c;
    }
    case 0xA3: { // pound
      cv.ellipse(cx + 0.5, capTop + 1.5, Math.max(1.5, W / 2 - 1.5), 1.6, t);
      cv.vline(1, capTop + 1, capBot, t);
      cv.hline(0, W - 2, midY, t);
      cv.hline(0, W - 1, capBot, t);
      return cv;
    }
    case 0xA4: { // currency sign: circle with four ticks
      cv.ellipse(cx, midY, Math.max(1.5, W / 2 - 2), (capBot - capTop) / 2 - 1, t);
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]])
        cv.set(cx + dx * (W / 2 - 0.5), midY + dy * ((capBot - capTop) / 2));
      return cv;
    }
    case 0xA5: { // yen: Y with a double bar
      const y = baseCanvas(ctx, 'Y', W);
      y.hline(0, W - 1, midY, t);
      y.hline(0, W - 1, Math.min(capBot - 1, midY + 2), t);
      return y;
    }
    case 0xA6: // broken bar
      cv.vline(cx, capTop, midY - 1, t);
      cv.vline(cx, midY + 1, capBot, t); return cv;
    case 0xA7: { // section sign: two stacked S halves
      const h = Math.ceil((capBot - capTop + 1) / 2) + 1;
      cv.blitScaled(ctx.glyph('S'), 1, capTop, W - 2, h);
      cv.blitScaled(ctx.glyph('S'), 0, capBot - h + 1, W - 2, h);
      return cv;
    }
    case 0xA8: markAbove(cv, ctx, 'diaer', W, capTop + 2); return cv;
    case 0xA9: case 0xAE: { // copyright / registered: letter in a circle
      cv.ellipse(cx, (capTop + capBot) / 2, W / 2 - 0.6,
        (capBot - capTop) / 2, t);
      const inner = code === 0xA9 ? 'C' : 'R';
      const iw = Math.max(3, W - 4), ih = Math.max(3, capBot - capTop - 3);
      cv.blitScaled(ctx.glyph(inner), Math.round((W - iw) / 2),
        capTop + Math.round((capBot - capTop - ih) / 2), iw, ih);
      return cv;
    }
    case 0xAA: case 0xBA: { // feminine/masculine ordinal: raised a/o, underlined
      const h = Math.max(3, capBot - xTop);
      cv.ellipse(cx - (code === 0xAA ? 0.5 : 0), capTop + h / 2,
        Math.max(1, W / 2 - 1.2), h / 2 - 0.4, t);
      if (code === 0xAA) cv.vline(W - 1 - (t - 1), capTop, capTop + h, t);
      cv.hline(0, W - 1, capTop + h + 1, 1);
      return cv;
    }
    case 0xAB: case 0xBB: { // double guillemets
      const left = code === 0xAB;
      for (const off of [0, Math.ceil(W / 2)]) {
        const w2 = W - Math.ceil(W / 2);
        if (left) {
          cv.line(off + w2 - 1, capTop + 1, off, midY, t);
          cv.line(off, midY, off + w2 - 1, capBot - 1, t);
        } else {
          cv.line(off, capTop + 1, off + w2 - 1, midY, t);
          cv.line(off + w2 - 1, midY, off, capBot - 1, t);
        }
      }
      return cv;
    }
    case 0xAC: // not sign
      cv.hline(0, W - 1, capTop + 1, t);
      cv.vline(W - 1 - (t - 1), capTop + 1, midY, t); return cv;
    case 0xAD: cv.hline(1, W - 2, midY, t); return cv; // soft hyphen
    case 0xAF: cv.hline(0, W - 1, capTop, t); return cv; // macron
    case 0xB0: // degree: small raised circle
      cv.ellipse(cx, capTop + 1, Math.max(1, W / 2 - 1), 1.4, t);
      return cv;
    case 0xB1: { // plus-minus
      cv.blit(ctx.glyph('+'), Math.round((W - ctx.width('+')) / 2),
        capTop - inkRows(ctx.glyph('+'))[0]);
      cv.hline(1, W - 2, capBot, t);
      return cv;
    }
    case 0xB2: case 0xB3: case 0xB9: { // superscript digits
      const d = code === 0xB2 ? '2' : code === 0xB3 ? '3' : '1';
      const h = Math.max(3, capBot - xTop + 1);
      cv.blitScaled(ctx.glyph(d), 0, capTop, W, h);
      return cv;
    }
    case 0xB4: markAbove(cv, ctx, 'acute', W, capTop + 2); return cv;
    case 0xB5: { // micro: u with a descender stem
      const u = baseCanvas(ctx, 'u', W);
      const left = inkCols(ctx.glyph('u'))[0] +
        Math.round((W - ctx.width('u')) / 2);
      u.vline(left, capBot, descBot, t);
      return u;
    }
    case 0xB6: { // pilcrow
      cv.vline(W - 2 - (t - 1), capTop, capBot, t);
      cv.vline(cx, capTop, capBot, t);
      cv.hline(0, W - 2, capTop, t);
      cv.hline(0, cx, midY, t);
      cv.vline(0, capTop, midY, t);
      return cv;
    }
    case 0xB7: { // middle dot
      const d = ctx.dot;
      for (let dy = 0; dy < d; dy++)
        for (let dx = 0; dx < d; dx++) cv.set(cx - (d - 1) / 2 + dx, midY + dy);
      return cv;
    }
    case 0xB8: cedillaBelow(cv, ctx, W); return cv;
    case 0xBC: case 0xBD: case 0xBE: { // fractions
      const den = code === 0xBC ? '4' : code === 0xBD ? '2' : '4';
      const num = code === 0xBE ? '3' : '1';
      const sw = Math.max(3, Math.floor(W / 2));
      const sh = Math.max(3, Math.round((capBot - capTop) / 2));
      cv.blitScaled(ctx.glyph(num), 0, capTop, sw, sh);
      cv.line(W - sw, capBot, sw - 1, capTop, t);
      cv.blitScaled(ctx.glyph(den), W - sw, capBot - sh + 1, sw, sh);
      return cv;
    }
    case 0xBF: // inverted question mark
      cv.blit(ctx.glyph('?').slice().reverse(),
        Math.round((W - ctx.width('?')) / 2), 0);
      return cv;
    case 0xD0: { // Eth capital: D with a stem bar
      const d = baseCanvas(ctx, 'D', W);
      d.hline(0, Math.round(W / 2), midY, t); return d;
    }
    case 0xD7: // multiplication sign
      cv.line(1, xTop, W - 2, capBot, t);
      cv.line(W - 2, xTop, 1, capBot, t); return cv;
    case 0xD8: case 0xF8: { // O/o with slash
      const o = baseCanvas(ctx, code === 0xD8 ? 'O' : 'o', W);
      const top = code === 0xD8 ? capTop : xTop;
      o.line(0, capBot, W - 1, top, t); return o;
    }
    case 0xDE: { // Thorn capital: P with the stem extended down
      const p = baseCanvas(ctx, 'P', W);
      const left = inkCols(ctx.glyph('P'))[0] +
        Math.round((W - ctx.width('P')) / 2);
      p.vline(left, capBot, descBot, t); return p;
    }
    case 0xDF: { // sharp s: stem with upper and lower bowls
      const x0 = 1, x1 = W - 2;
      cv.vline(x0, capTop, capBot, t);
      cv.hline(x0, x1 - 1, capTop, t);
      cv.line(x1 - 1, capTop, x1, midY - 1, t);
      cv.hline(x0, x1, midY, t);
      cv.vline(x1 - (t - 1), midY, capBot - 1, t);
      cv.hline(x0, x1 - 1, capBot, t);
      return cv;
    }
    case 0xF0: { // eth small: d with a cross stroke on the ascender
      const d = baseCanvas(ctx, 'd', W);
      d.line(cx, xTop - 2, W - 1, xTop, t); return d;
    }
    case 0xF7: { // division sign
      cv.hline(1, W - 2, midY, t);
      const d = ctx.dot;
      for (const y of [xTop, capBot - d + 1])
        for (let dy = 0; dy < d; dy++)
          for (let dx = 0; dx < d; dx++)
            cv.set(cx - (d - 1) / 2 + dx, y + dy);
      return cv;
    }
    case 0xFE: { // thorn small: p with the stem extended up
      const p = baseCanvas(ctx, 'p', W);
      const left = inkCols(ctx.glyph('p'))[0] +
        Math.round((W - ctx.width('p')) / 2);
      p.vline(left, capTop, xTop, t); return p;
    }
    default:
      return null;
  }
}

function processFont(name, fontId, bold, checkOnly) {
  const file = path.join(ROOT, 'fonts',
    `parmfont-${9000 + fontId}-${name}.bdf`);
  const text = fs.readFileSync(file, 'utf8');
  const chars = parseBdf(text);
  const ctx = makeCtx(chars, bold);
  const filled = [], stillBlank = [];
  const replacements = new Map();
  for (let code = 0x80; code <= 0xFF; code++) {
    if (!palmLatinDefined(code) || PALM_LATIN_BLANK_OK.includes(code))
      continue;
    const g = chars.get(code);
    if (!g || g.width < 0) { stillBlank.push(code); continue; }
    if (g.rows.some(r => r.includes('1'))) continue; // keep author's ink
    const cv = compose(ctx, code, g.width);
    if (!cv || !cv.hasInk()) { stillBlank.push(code); continue; }
    filled.push(code);
    replacements.set(code, cv.rows());
  }
  if (!checkOnly && replacements.size) {
    const out = text.split(/(?=STARTCHAR )/).map((block) => {
      const m = block.match(/ENCODING (-?\d+)/);
      if (!m || !replacements.has(parseInt(m[1], 10))) return block;
      const rows = replacements.get(parseInt(m[1], 10));
      return block.replace(/BITMAP\n[\s\S]*?\nENDCHAR/,
        'BITMAP\n' + rows.join('\n') + '\nENDCHAR');
    }).join('');
    fs.writeFileSync(file, out);
  }
  return { name, filled, stillBlank };
}

function main() {
  const checkOnly = process.argv.includes('--check');
  let bad = 0;
  for (const [name, id, bold] of FONTS) {
    const r = processFont(name, id, bold, checkOnly);
    console.log(`${name}: ${checkOnly ? 'blank defined glyphs' : 'filled'} ` +
      `${r.filled.length}` +
      (r.filled.length
        ? ' (' + r.filled.map(c => '0x' + c.toString(16).toUpperCase()).join(' ') + ')'
        : '') +
      (r.stillBlank.length
        ? `; STILL BLANK: ${r.stillBlank.map(c => '0x' + c.toString(16)).join(' ')}`
        : ''));
    bad += r.stillBlank.length + (checkOnly ? r.filled.length : 0);
  }
  if (bad) process.exit(1);
}
if (require.main === module) main();
module.exports = { processFont, compose, makeCtx, parseBdf };
