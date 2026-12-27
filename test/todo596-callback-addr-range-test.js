'use strict';
/* ToDo 596 (2026-12-25): callback entry address range.
 * Dudes monkey internal 374-376 shard 0: after input 240,787,
 * corrupted handler entries above the synthetic trap window
 * (0x20C00000, 0x20F0007E, ...) passed _cbAddrPlausible and
 * faulted inside the callback (77 callback errors + 1 CPU
 * fault). RAM is 16 MiB and FB..TRAP_SYNTH_BASE was already
 * refused; entries at/above TRAP_SYNTH_BASE+0x4000 must be
 * refused too, while code-segment and synthetic-trap entries
 * stay plausible. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
check('code segment plausible', palm._cbAddrPlausible(0x100000) === true);
check('heap thunk plausible', palm._cbAddrPlausible(0x200000) === true);
check('synthetic trap plausible',
  palm._cbAddrPlausible(0x10000000) === true &&
  palm._cbAddrPlausible(0x10003FFC) === true);
// Internal 377 follow-up: the UDA stub block sits exactly at
// TRAP_SYNTH_BASE+0x4000 (5 slots x 4 bytes). Refusing it broke
// UDA/Exg paths (OS-internal reads call readF via call68kArgs).
check('UDA stub slots plausible',
  [0,1,2,3,4].every(k => palm._cbAddrPlausible(0x10004000 + k * 4) === true));
check('above UDA stub block refused',
  palm._cbAddrPlausible(0x10004014) === false &&
  palm._cbAddrPlausible(0x10005000) === false);
check('monkey wild entries refused',
  palm._cbAddrPlausible(0x20C00000) === false &&
  palm._cbAddrPlausible(0x20F0007E) === false &&
  palm._cbAddrPlausible(0xFFFF0006) === false);
check('odd/low/stack/fb still refused',
  palm._cbAddrPlausible(0x100001) === false &&
  palm._cbAddrPlausible(0x1000) === false &&
  palm._cbAddrPlausible(0xEF000) === false &&
  palm._cbAddrPlausible(0xF00000) === false);
// call68k on a wild entry returns 0 (unhandled), no CPU fault.
cpu.a[7] = 0x2F0000;
const r = palm.call68k(0x20C00000, 0);
check('call68k wild entry returns 0 without fault',
  r === 0 && !cpu.error, 'r=' + r + ' err=' + cpu.error);
console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
