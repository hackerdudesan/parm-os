'use strict';
/*
 * ToDo 624/627/637-641 residuals (candidate internal 408).
 *
 * 624: a pruned system Tbmp (Life Balance's alert icon Tbmp
 *      10007) returns a Parm-original substitute bitmap through
 *      DmGetResource, and bitmap objects / graphical controls
 *      naming one draw the substitute glyph instead of a blank.
 * 627: Life Balance callback error -- no longer reproduces
 *      (300-input probe pass); pinned by the probe, not here.
 * 637/638: HLE trap dispatch charges cycles so TimGetTicks
 *      advances across trap-heavy work (QuickBits divide by
 *      zero). Speedy's benchmark callback still divides by its
 *      zero elapsed figure -- residual, non-blocking.
 * 639: SysRandom(non-zero) reseeds and generates (Pearl gems).
 *      Pinned in sys-random-test.js.
 * 640: unselected graphical buttons erase their interior to
 *      UIObjectFill (PalmSand toolbar); TimeKp diff is Japanese
 *      text + clock time, classification only.
 * 641: one reported storage model -- capacity 4 MiB, free =
 *      LocalStorage residual -- across MemHeapSize /
 *      MemHeapFreeBytes / MemCardInfo.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SCR = 0x60000;
function call(palm, trap, setup) {
  const cpu = palm.cpu;
  cpu.a[7] = SCR;
  for (let i = 0; i < 64; i++) cpu.w8(SCR + i, 0);
  if (setup) setup(cpu);
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}

// ---- 624: substitute bitmap for a pruned system Tbmp ----
{
  const palm = new PalmOS(new CPU68K());
  palm.removedSysRes = JSON.parse(fs.readFileSync(
    path.join(__dirname, '../testapp/real/NotIncludedResources.json'), 'utf8'));
  palm._setScreenMode(8, true);
  const cell = palm._removedBitmapCell(10007);
  check('624: pruned Tbmp 10007 yields a substitute cell', cell !== 0);
  const blk = palm.heap.blockForCell(cell);
  const p = blk && blk.addr;
  check('624: substitute is a 15x15 bitmap family (1bpp head)',
    !!p && palm.cpu.r16(p) === 15 && palm.cpu.r16(p + 2) === 15 &&
    palm.cpu.mem[p + 8] === 1 && palm.cpu.r16(p + 10) !== 0);
  const off = palm.cpu.r16(p + 10) * 4;
  check('624: family carries an 8bpp member',
    palm.cpu.mem[p + off + 8] === 8 &&
    palm.cpu.r16(p + off) === 15 && palm.cpu.r16(p + off + 2) === 15);
  check('624: unknown pruned id stays null', palm._removedBitmapCell(9999) === 0);
  // Bitmap-object path draws ink for the pruned id, nothing for unknown.
  const inkAt = (id) => {
    palm._fillRect(0, 0, 40, 40, false);
    palm._drawBitmapResource(id, 2, 2);
    const t = palm._screenTarget(); let n = 0;
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++)
      if (palm._getVal(t, x, y) === 255) n++;
    return n;
  };
  check('624: bitmap object draws the substitute glyph', inkAt(10007) > 20,
    'ink=' + inkAt(10007));
  check('624: unknown bitmap id draws nothing', inkAt(9999) === 0);
}

// ---- 637: trap dispatch charges cycles ----
{
  const palm = new PalmOS(new CPU68K());
  const dispatch = (trap, setup) => {
    const cpu = palm.cpu;
    cpu.a[7] = SCR;
    for (let i = 0; i < 64; i++) cpu.w8(SCR + i, 0);
    if (setup) setup(cpu);
    palm._dispatchHle(trap);
    return cpu.d[0] >>> 0;
  };
  const before = palm.cpu.cycles;
  dispatch(0xA0F7); // TimGetTicks
  check('637: one trap dispatch charges 512 cycles',
    palm.cpu.cycles - before === 512,
    'delta=' + (palm.cpu.cycles - before));
  const t0 = dispatch(0xA0F7);
  for (let i = 0; i < 200; i++) dispatch(0xA0C7, (cpu) => cpu.w32(SCR, SCR + 32)); // StrLen
  const t1 = dispatch(0xA0F7);
  check('637: TimGetTicks advances across trap-heavy work', t1 > t0,
    t0 + ' -> ' + t1);
}

// ---- 640: unselected graphical button erases its interior ----
{
  const palm = new PalmOS(new CPU68K());
  palm._setScreenMode(8, true);
  // Sand-colored background, then a graphical button whose bitmap
  // is missing entirely: the interior must come out UIObjectFill
  // white (index 0), not the background color (index 12).
  const t = palm._screenTarget();
  for (let y = 0; y < 30; y++) for (let x = 0; x < 30; x++)
    palm._setVal(t, x, y, 12);
  const form = { id: 1000, bounds: { x: 0, y: 0, w: 160, h: 160 }, modal: false };
  const obj = {
    type: 1, id: 1002, style: 0, attr: 0xC840, bitmapID: 9999,
    selBitmapID: 0, bounds: { x: 5, y: 5, w: 15, h: 13 }, text: '',
  };
  palm._drawObject(form, obj);
  check('640: graphical button interior erased to UIObjectFill',
    palm._getVal(t, 12, 11) === 0, 'val=' + palm._getVal(t, 12, 11));
}

// ---- 641: one reported storage model ----
{
  const palm = new PalmOS(new CPU68K());
  palm.hostStorageFreeBytes = 1234567;
  const size = call(palm, 0xA00C, (cpu) => cpu.w16(SCR, 1)); // MemHeapSize(1)
  check('641: MemHeapSize(storage) reports 4 MiB capacity',
    size === 0x400000, 'size=' + size);
  call(palm, 0xA00B, (cpu) => { // MemHeapFreeBytes(1, &free, &max)
    cpu.w16(SCR, 1); cpu.w32(SCR + 2, SCR + 32); cpu.w32(SCR + 6, SCR + 36);
  });
  check('641: MemHeapFreeBytes reports the LocalStorage residual',
    palm.cpu.r32(SCR + 32) === 1234567 && palm.cpu.r32(SCR + 36) === 1234567,
    'free=' + palm.cpu.r32(SCR + 32));
  call(palm, 0xA004, (cpu) => { // MemCardInfo(0, ..., &rom, &ram, &free)
    cpu.w16(SCR, 0);
    cpu.w32(SCR + 18, SCR + 40); cpu.w32(SCR + 22, SCR + 44);
    cpu.w32(SCR + 26, SCR + 48);
  });
  check('641: MemCardInfo free matches the same residual',
    palm.cpu.r32(SCR + 48) === 1234567, 'free=' + palm.cpu.r32(SCR + 48));
  check('641: used (capacity - free) is consistent',
    size - palm.cpu.r32(SCR + 48) === 0x400000 - 1234567);
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
