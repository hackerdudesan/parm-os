'use strict';
// ToDo 97: SKIP (exit 77) when a third-party fixture is absent — see test/fixture-guard.js
require('./fixture-guard').need('testapp/real/BigClock.prc', 'testapp/real/DiddleBug.prc');
/*
 * ToDo 49: SysCopyStringResource ($A0BC) must follow the documented ABI.
 *
 * User report (2026-11-30 batch comparison): BigClock's display is badly
 * broken on Parm -- the big digits are missing (only "pm" and the colon
 * draw), the calendar is garbled, most of the screen stays gray
 * (Parm ink 3215 vs reference 6102 at 1bpp).
 *
 * Root cause (measured on the dev VM, 2026-12-02): BigClock copies its
 * weekday/month name lists (tSTR 2054/2055) into A5 buffers with
 * SysCopyStringResource, then tokenizes them in place (spaces -> NUL)
 * while walking a neighbouring table of digit-bitmap pointers. Parm's
 * handler read the arguments as (resID, destP) and returned destP, so
 * for BigClock's call the "resID" was the pointer's high word (0x0020),
 * no tSTR matched, nothing was copied, and the tokenizer ran away into
 * the pointer table, NUL-ing the 0x20 byte of the first 11 entries.
 *
 * The documented prototype (Palm OS SDK Reference, Developing Palm OS
 * 3.0 Applications, Part II, p.162) is:
 *     void SysCopyStringResource(CharPtr string, UInt theID)
 * -- pointer first, ID second, no return value. BigClock and DiddleBug
 * both push exactly that ([string @+0][theID @+4]); a scan of every
 * $A0BC call site in testapp/ found no caller using the old order.
 *
 * Fix (general path): the handler reads string = a32(0), theID = a16(4),
 * copies the tSTR bytes, and does not write a return value.
 *
 * This suite pins: (1) a synthetic probe -- the documented order copies,
 * the old order does not, and D0 survives the call (void); (2) the real
 * BigClock -- weekday/month buffers arrive tokenized and the big digits
 * draw (ink back near the reference figure); (3) DiddleBug, the other
 * known caller, still launches to its main form.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const hex = (v) => '0x' + (v >>> 0).toString(16).padStart(8, '0');

function boot(depth) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  if (depth) palm._setScreenMode(depth, depth === 8);
  let vnow = 0;
  palm.nowFn = () => vnow;
  const run = (n) => {
    let i = 0;
    while (i < n && !cpu.halted && !palm.appExited && !cpu.error) {
      try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
      i++;
      if ((i & 8191) === 0) vnow += 5;
    }
    return i;
  };
  return { cpu, palm, run };
}

function screenInk(palm) {
  const t = palm._screenTarget();
  const pal = palm.screenPaletteRGB();
  const mem = palm.cpu.mem, depth = t.depth || 1;
  const ppb = 8 / depth, mask = (1 << depth) - 1;
  let ink = 0;
  for (let y = 0; y < 160; y++) {
    for (let x = 0; x < 160; x++) {
      const byte = mem[t.base + y * t.rowBytes + ((x / ppb) | 0)];
      const v = depth === 8 ? byte : (byte >> (8 - depth - (x % ppb) * depth)) & mask;
      const c = pal[v] || [255, 255, 255];
      const lum = Math.round(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]);
      if (lum < 128) ink++;
    }
  }
  return ink;
}

function findBytes(mem, pat) {
  outer: for (let i = 0; i + pat.length <= mem.length; i++) {
    for (let j = 0; j < pat.length; j++) if (mem[i + j] !== pat[j]) continue outer;
    return i;
  }
  return -1;
}
const cstr = (s) => Array.from(s, (c) => c.charCodeAt(0));

// ---------- 1. Synthetic probe: argument order + void return ----------
{
  const src = fs.readFileSync(path.join(__dirname, '../testapp/copystrtest.asm'), 'utf8');
  const { bytes, symbols } = assembleWithSymbols(src);
  check('probe PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
  const tstr = new Uint8Array([...cstr('HELLO-STRING-3000'), 0]);
  const prcBytes = wrapPrc('CopyStrTest', 'CSPT', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
    { type: 'tSTR', id: 3000, data: tstr },
  ]);
  const { cpu, palm, run } = boot(0);
  launchApp(cpu, palm, prcBytes);
  run(500000);
  check('probe completed (CSOK magic)', cpu.r32(0x52100) === 0x43534F4B,
    'magic=' + hex(cpu.r32(0x52100)));
  const snap = (addr) => {
    let s = '';
    for (let i = 0; i < 25; i++) { const b = cpu.mem[addr + i]; if (b === 0) break; s += String.fromCharCode(b); }
    return s;
  };
  check('documented order [string @+0][theID @+4] copies the string', snap(0x52040) === 'HELLO-STRING-3000',
    'B=' + JSON.stringify(snap(0x52040)));
  check('old order [id @+0][ptr @+2] copies nothing', snap(0x52000) === '.'.repeat(24),
    'A=' + JSON.stringify(snap(0x52000)));
  check('void: D0 sentinel survives the documented call', (cpu.r32(0x52080) >>> 0) === 0xDEADC0DE,
    'D0=' + hex(cpu.r32(0x52080) >>> 0));
  check('probe logged no errors', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
}

// ---------- 2. Real BigClock: buffers tokenized, digits draw ----------
{
  const { cpu, palm, run } = boot(1);
  launchApp(cpu, palm, fs.readFileSync(path.join(__dirname, '../testapp/real/BigClock.prc')), {
    systemBytes: fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')),
  });
  run(5000000);
  check('BigClock runs without a CPU error', !cpu.error, cpu.error || '');
  const wd = findBytes(cpu.mem, [...cstr('Sunday'), 0, ...cstr('Monday'), 0, ...cstr('Tuesday'), 0]);
  check('weekday buffer was copied and tokenized (Sunday\\0Monday\\0Tuesday\\0 in RAM)', wd >= 0,
    wd >= 0 ? 'at ' + hex(wd) : 'pattern not found');
  const mo = findBytes(cpu.mem, [...cstr('January'), 0, ...cstr('February'), 0]);
  check('month buffer was copied and tokenized (January\\0February\\0 in RAM)', mo >= 0,
    mo >= 0 ? 'at ' + hex(mo) : 'pattern not found');
  // The digit-bitmap pointer table (A5-0x8A4, 16 entries) must keep its
  // resource pointers; pre-fix the runaway tokenizer NUL-ed the
  // 0x20 byte of the first 11 entries, leaving 0x00005xxx values
  // (measured both ways on the dev VM, 2026-12-02). Since ToDo 186
  // resource copies materialize in the storage region (0x400000+)
  // instead of the dynamic heap (0x200000+), accept either region.
  const tbl = (cpu.a[5] >>> 0) - 0x8A4;
  let intact = 0;
  for (let k = 0; k < 16; k++) { const v = cpu.r32(tbl + k * 4) >>> 0; if (v >= 0x200000 && v < 0xC00000) intact++; }
  check('digit pointer table intact (all 16 entries are heap pointers)', intact === 16,
    `intact=${intact}/16 table=${hex(tbl)}`);
  const ink = screenInk(palm);
  check('BigClock screen ink near reference (6102; pre-fix 3215)', ink >= 5000, 'ink=' + ink);
}

// ---------- 3. DiddleBug: the other known caller still launches ----------
{
  const { cpu, palm, run } = boot(0);
  launchApp(cpu, palm, fs.readFileSync(path.join(__dirname, '../testapp/real/DiddleBug.prc')), {
    systemBytes: fs.readFileSync(path.join(__dirname, '../bundleApp/System.prc')),
  });
  run(3000000);
  check('DiddleBug runs without a CPU error', !cpu.error, cpu.error || '');
  check('DiddleBug reaches its main form 2000', !!(palm.activeForm && palm.activeForm.id === 2000),
    'form=' + (palm.activeForm ? palm.activeForm.id : 'none'));
  check('DiddleBug screen has content', screenInk(palm) > 100, 'ink=' + screenInk(palm));
}

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
