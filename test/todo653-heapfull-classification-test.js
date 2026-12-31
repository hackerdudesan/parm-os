'use strict';
/*
 * ToDo 653: a single-chunk-cap refusal is not heap exhaustion.
 *
 * TAO's MemHandleResize(65600) in the internal 404/408 monkey
 * runs failed with ~982 KB of dynamic heap free: 65,600 bytes
 * exceeds memMaxChunkAllocSize (65,505), so the error return
 * (memErrNotEnoughSpace) is correct hardware behaviour. Parm
 * nevertheless recorded it as fatal heapFull ("dynamic heap
 * exhausted") because _resizeHandleCell returned 'full' for
 * both the cap and a real allocation failure, and
 * MemHandleResize logged heapFull unconditionally.
 *
 * Contract pinned here:
 *  - Cap refusals (65,506+ bytes) on MemHandleResize,
 *    MemPtrResize, MemPtrNew, MemHandleNew, MemChunkNew and
 *    DmNewHandle keep their documented results (error / NULL)
 *    but log NO fatal heapFull; the reason stays available in
 *    _allocFailKind ('chunk size limit'), including resize.
 *  - 65,505 bytes still succeeds.
 *  - A cap refusal does not latch the exhaustion episode: a
 *    later genuine exhaustion still logs one fatal heapFull.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x3000;
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  return { cpu, palm };
}
function call(palm, cpu, trap, setup) {
  cpu.a[7] = SP;
  setup();
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
const fatal = (palm) => palm.errorLog.filter(e => e.kind === 'fatal');
const CAP = 65505, OVER = 65600; // TAO's exact request

// MemHandleResize over the cap (the TAO case).
{
  const { cpu, palm } = makeOs();
  const h = call(palm, cpu, 0xA01E, () => cpu.w32(SP, 1024));
  const err = call(palm, cpu, 0xA033, () => { cpu.w32(SP, h); cpu.w32(SP + 4, OVER); });
  check('MemHandleResize(65600) returns memErrNotEnoughSpace', err === 0x0102,
    'err=0x' + err.toString(16));
  check('MemHandleResize(65600) logs no fatal heapFull', fatal(palm).length === 0,
    JSON.stringify(palm.errorLog));
  check('resize leaves the chunk-size-limit reason',
    palm._allocFailKind === 'chunk size limit', String(palm._allocFailKind));
  check('cap refusal does not latch the exhaustion episode',
    palm._heapFullLogged === false);
  const ok = call(palm, cpu, 0xA033, () => { cpu.w32(SP, h); cpu.w32(SP + 4, CAP); });
  check('MemHandleResize(65505) succeeds', ok === 0, 'err=' + ok);
  check('successful resize clears the failure reason', palm._allocFailKind === null);
}
// MemPtrResize / MemPtrNew / MemHandleNew over the cap.
{
  const { cpu, palm } = makeOs();
  const p = call(palm, cpu, 0xA013, () => cpu.w32(SP, 1024));
  const err = call(palm, cpu, 0xA01C, () => { cpu.w32(SP, p); cpu.w32(SP + 4, OVER); });
  check('MemPtrResize(65600) returns memErrNotEnoughSpace', err === 0x0102);
  check('MemPtrResize(65600) logs no fatal, reason kept',
    fatal(palm).length === 0 && palm._allocFailKind === 'chunk size limit');
  check('MemPtrNew(65600) returns NULL, no fatal',
    call(palm, cpu, 0xA013, () => cpu.w32(SP, OVER)) === 0 && fatal(palm).length === 0);
  check('MemHandleNew(65600) returns NULL, no fatal',
    call(palm, cpu, 0xA01E, () => cpu.w32(SP, OVER)) === 0 && fatal(palm).length === 0);
  check('DmNewHandle(65600) returns NULL, no fatal',
    call(palm, cpu, 0xA059, () => { cpu.w32(SP, 0); cpu.w32(SP + 4, OVER); }) === 0 &&
    fatal(palm).length === 0);
  // MemChunkNew movable and NonMovable, without AllowLarge.
  check('MemChunkNew(65600) movable returns NULL, no fatal',
    call(palm, cpu, 0xA011, () => { cpu.w16(SP, 0); cpu.w32(SP + 2, OVER); cpu.w16(SP + 6, 0); }) === 0 &&
    fatal(palm).length === 0);
  check('MemChunkNew(65600) NonMovable returns NULL, no fatal',
    call(palm, cpu, 0xA011, () => { cpu.w16(SP, 0); cpu.w32(SP + 2, OVER); cpu.w16(SP + 6, 0x0200); }) === 0 &&
    fatal(palm).length === 0);
  check('boundary: MemPtrNew(65506) NULL, MemPtrNew(65505) succeeds', (() => {
    const over = call(palm, cpu, 0xA013, () => cpu.w32(SP, CAP + 1));
    const at = call(palm, cpu, 0xA013, () => cpu.w32(SP, CAP));
    return over === 0 && at !== 0 && fatal(palm).length === 0;
  })());
}
// Genuine exhaustion after a cap refusal still logs fatal once.
{
  const { cpu, palm } = makeOs();
  call(palm, cpu, 0xA013, () => cpu.w32(SP, OVER)); // cap refusal first
  let p, n = 0;
  while ((p = call(palm, cpu, 0xA013, () => cpu.w32(SP, 60000))) !== 0) n++;
  check('heap fills with in-cap chunks then returns NULL', n >= 8 && p === 0, 'n=' + n);
  check('genuine exhaustion logs exactly one fatal heapFull',
    fatal(palm).length === 1 &&
    fatal(palm)[0].detail.id === 'os.errorLog.heapFull' &&
    fatal(palm)[0].detail.params.detail.includes('dynamic heap'),
    JSON.stringify(palm.errorLog));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
