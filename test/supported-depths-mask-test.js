'use strict';
/*
 * WinScreenMode winScreenModeGetSupportedDepths mask (user report
 * 2026-12-03): Bang! (Astraware, 'AsBC') refused to run with
 * "This version of Bang! Bang! requires Colour to work!" even though
 * Parm is a colour (8bpp) machine, and Zap!2000 colour refused with
 * "Wrong display type" (ToDo 18). Both apps call WinScreenMode
 * (op 4) and test the returned depth mask.
 *
 * Documented convention (Palm OS API Reference, WinScreenMode):
 * "The position representing a particular bit depth corresponds to
 * the value 2^(bitDepth-1)" — depth d is bit (d-1). A Palm IIIc
 * supports depths {1, 2, 4, 8}, so the mask must be
 * 0x01|0x02|0x08|0x80 = 0x8B. Parm returned 0x0F, which under that
 * convention claims depths {1,2,3,4} — no depth 8 — so the apps
 * correctly concluded "no colour" from the value they were given.
 * Bang! tests bit 7 (0x80) directly (tst.b / blt in its code 1).
 *
 * This test drives the $A33E trap directly (the stack idiom of
 * japanese-display-test) and pins the mask, plus two companion
 * behaviours that must not move: GetSupportsColor = 1 and the
 * boot-time current depth = 8.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const hex = (v) => '0x' + (v >>> 0).toString(16).padStart(8, '0');

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const SP = 0x3000;
const WP = 0x3100, HP = 0x3104, DP = 0x3108, CP = 0x310C;

function screenMode(op, withPtrs) {
  cpu.a[7] = SP;
  cpu.w16(SP, op);                    // operation (word enum)
  cpu.w32(SP + 2, withPtrs ? WP : 0); // widthP
  cpu.w32(SP + 6, withPtrs ? HP : 0); // heightP
  cpu.w32(SP + 10, withPtrs ? DP : 0);// depthP
  cpu.w32(SP + 14, withPtrs ? CP : 0);// colorP
  cpu.w32(WP, 0xDEADBEEF); cpu.w32(HP, 0xDEADBEEF);
  cpu.w32(DP, 0xDEADBEEF); cpu.w8(CP, 0xEE);
  palm.traps[0xA33E](palm);
  return cpu.d[0];
}

// --- op 4: GetSupportedDepths -------------------------------------
const err4 = screenMode(4, true);
const mask = cpu.r32(DP);
check('op 4 returns errNone', err4 === 0, 'err=' + hex(err4));
check('supported-depths mask is 0x8B (depths {1,2,4,8} at bits 0,1,3,7)', mask === 0x0000008B, 'mask=' + hex(mask));
check('bit 7 set (depth 8 — the bit Bang! tests)', (mask & 0x80) !== 0, 'mask=' + hex(mask));
check('bits 0/1/3 set (depths 1/2/4)', (mask & 0x0B) === 0x0B, 'mask=' + hex(mask));
check('bit 2 clear (no nonexistent depth 3)', (mask & 0x04) === 0, 'mask=' + hex(mask));

// --- op 5: GetSupportsColor (companion, unchanged) ----------------
const err5 = screenMode(5, true);
check('op 5 returns errNone and writes color=1', err5 === 0 && cpu.r8(CP) === 1,
  'err=' + hex(err5) + ' color=' + cpu.r8(CP));

// --- op 0: Get — boot depth is 8 (companion, unchanged) -----------
const err0 = screenMode(0, true);
check('op 0 returns errNone, current depth 8, 160x160', err0 === 0 && cpu.r32(DP) === 8 && cpu.r32(WP) === 160 && cpu.r32(HP) === 160,
  'err=' + hex(err0) + ' depth=' + cpu.r32(DP) + ' w=' + cpu.r32(WP) + ' h=' + cpu.r32(HP));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
