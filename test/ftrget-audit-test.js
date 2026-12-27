'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * §4-110 (ToDo 65): FtrGet full audit against Palm IIIc + OS 3.5.
 *
 * Parm's FtrGet answers were compared with the real OS 3.5, measured
 * 2026-12-01 on the reference emulator (Palm Vx profile; the OS 3.5
 * ROM there self-reports 3.5.1) with a probe app calling the Feature
 * Manager traps in TRAP #15 form, plus the public SDK semantics.
 * Divergences fixed in the general path:
 *   - ftrErrNoSuchFeature is 0x0C02, not 0x0A01 (Feature Manager
 *     error class 0x0C00 + 2), and a failed FtrGet zeroes the value
 *     slot (Parm left the caller's poison untouched).
 *   - 'psys'/4 (sysFtrNumEncryption, DES present) -> 1 and
 *     'psys'/6 (sysFtrNumLanguage, English) -> 0 were missing
 *     (error). (Phase 1 first read /4 as greyscale capability and
 *     /6 as the character encoding; the SDK's SystemMgr.h names
 *     them as above — the encoding is /11. Values unchanged.)
 *   - 'psys'/13 (sysFtrDefaultBoldFont) returned 1 by analogy to
 *     boldFont; the real OS 3.5 returns 7.
 *   - 'psys'/20 (sysFtrNumOEMCompanyID) -> 'palm' was missing.
 *   - FtrUnregister of a FtrSet-shadowed built-in restored the
 *     built-in value; the real OS removes the feature outright.
 * Judged appropriate and unchanged: /1 = 0x03503000 (IIIc stock OS
 * 3.5.0; the reference ROM is 3.5.1), /2 = 0x00020000 (68EZ328,
 * §4-109), /3 = 1 (backlight), /7 = current depth (IIIc default 8;
 * the Vx measurement of 1 is that device's default), /12 = 0
 * (stdFont, §4-80).
 * The ten features phase 1 could not identify were identified from
 * the Palm OS SDK headers (SystemMgr.h sysFtrNum* list and
 * HwrMiscFlags.h, SDK 4.0 header set whose per-constant version
 * annotations place every number <= 23 in the 3.5 era) and, where
 * the value is HAL/board-specific, measured on the IIIc itself
 * (the user's Palm IIIc OS 4.0 ROM on the reference emulator — the
 * Austin HAL sets these flags; WinDrawPixel-encoded probe results
 * read back from the emulated frame, 2026-12-01):
 *   /5 sysFtrNumCountry = 23 (cUnitedStates; both ROMs agree),
 *   /8 sysFtrNumHwrMiscFlags = 0x980A (Austin ID $9000 | MiscFlagExt
 *     | BurrBrown | MbdIrDA; IIIc HAL measured),
 *   /9 sysFtrNumHwrMiscFlagsExt = 0x0717 (SWBright | ExtLCD |
 *     115KIrOK | LiIon | SubID 7; IIIc HAL measured),
 *   /10 sysFtrNumIntlMgr = 1, /11 sysFtrNumEncoding = 3,
 *   /16 sysFtrNumCharEncodingFlags = 1, /17 sysFtrNumNotifyMgrVersion
 *     = 1, /19 sysFtrNumErrorCheckLevel = 1 (ERROR_CHECK_PARTIAL) —
 *     OS/ROM properties, identical on both measured ROMs,
 *   /21 sysFtrNumOEMDeviceID = 0 (exists; hwrOEMDeviceIDUnspecified
 *     on both HALs),
 *   /22 sysFtrNumOEMHALID = 'astn' (hwrOEMHALIDEZAustin, "Palm
 *     IIIc", per HwrMiscFlags.h; IIIc HAL measured 'astn', the Vx
 *     HAL 'sumo' = hwrOEMHALIDEZSumo, cross-checking the mechanism).
 * Correctly absent (error on the real OS too): /0, /14
 * (GremlinsSupportGlobals, debug builds only), /15 (sysFtrNumVendor),
 * /18 (sysFtrNumOEMROMVersion — Palm-branded devices don't provide
 * it), /23 (sysFtrNumDefaultCompression — registered by the Clipper
 * component, not the base OS), /24+ (OS 4.0 and later).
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

const src = fs.readFileSync(path.join(__dirname, '../testapp/ftrgettest.asm'), 'utf8');
const { bytes, symbols } = assembleWithSymbols(src);
check('PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
const prcBytes = wrapPrc('FtrGetTest', 'FGTT', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
]);

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
check('implemented trap count matches source definitions', Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT,
  'count=' + Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length);

// This audit compares against the enUS ROM, so pin the unit to a
// stored English preference (language byte 0 + country byte 23,
// exactly what choosing English in Prefs writes). Since the user's
// 2026-12-03 order the factory default is Japanese; a stored image
// is honored verbatim, so the audit still measures the English unit.
{ const img = palm.sysPrefsBytes(); img[10] = 0; img[2] = 23; palm.setSysPrefsBytes(img); }

launchApp(cpu, palm, prcBytes);
let steps = 0;
while (!cpu.halted && steps < 2000000) { cpu.step(); steps++; }
check('app exits cleanly', palm.appExited === true && !cpu.error, cpu.error || '');
check('app completed (FTRO magic)', cpu.r32(0x50400) === 0x4654524F,
  'magic=0x' + cpu.r32(0x50400).toString(16));
check('no unimplemented traps logged', palm.trapLog.length === 0, JSON.stringify(palm.trapLog));
check('no errors logged', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));

const rec = (base, i) => [cpu.r32(base + i * 8), cpu.r32(base + i * 8 + 4)];
const hex = (v) => '0x' + v.toString(16).padStart(8, '0');
function expectRec(name, base, i, err, val) {
  const [e, v] = rec(base, i);
  check(name, e === err && (val === undefined || v === val), `err=${hex(e)} val=${hex(v)}`);
}

// Section A: direct FtrGet('psys', n), nums in probe order
const A = 0x50000;
const nums = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 20, 21, 22];
const expectA = {
  0: [0x0C02, 0], 1: [0, 0x03503000], 2: [0, 0x00020000], 3: [0, 1],
  4: [0, 1], 5: [0, 23], 6: [0, 0], 7: [0, 8], 8: [0, 0x0000980A],
  9: [0, 0x00000717], 10: [0, 1], 11: [0, 3],
  12: [0, 0], 13: [0, 7], 14: [0x0C02, 0], 16: [0, 1], 17: [0, 1],
  19: [0, 1], 20: [0, 0x70616C6D], 21: [0, 0], 22: [0, 0x6173746E],
};
nums.forEach((n, i) => expectRec(`A psys/${n}`, A, i, expectA[n][0], expectA[n][1]));

// Section C: depth tracking
const C = 0x50300;
expectRec('C boot depth is 8 (IIIc default)', C, 0, 0, 8);
expectRec('C WinScreenMode(Set,1) err 0', C, 1, 0);
expectRec('C depth after Set(1) is 1', C, 2, 0, 1);
expectRec('C WinScreenMode(SetToDefaults) err 0', C, 3, 0);
expectRec('C depth after defaults is 8', C, 4, 0, 8);

// Section B: set/get/unregister sequence
const B = 0x50200;
expectRec('B0 FtrSet(test,7) err 0', B, 0, 0);
expectRec('B1 FtrGet(test,7) reads back', B, 1, 0, 0x12345678);
expectRec('B2 FtrUnregister(test,7) err 0', B, 2, 0);
expectRec('B3 FtrGet after unregister: 0x0C02 + slot zeroed', B, 3, 0x0C02, 0);
expectRec('B4 second unregister errs 0x0C02', B, 4, 0x0C02);
expectRec('B5 FtrSet(psys,1) shadow err 0', B, 5, 0);
expectRec('B6 shadow value reads back', B, 6, 0, 0x0BADF00D);
expectRec('B7 FtrUnregister(psys,1) err 0', B, 7, 0);
expectRec('B8 built-in does NOT come back after unregister', B, 8, 0x0C02, 0);
expectRec('B9 FtrGet(psys,1,NULL) errs 0x0C02', B, 9, 0x0C02);
expectRec('B10 unregister of never-set built-in errs 0x0C02', B, 10, 0x0C02);
expectRec('B11 unknown creator: 0x0C02 + slot zeroed', B, 11, 0x0C02, 0);

// §4-233 (ToDo 162): RAM features are resident across an app
// switch. The host harvests exportFeatures() from the outgoing
// PalmOS instance and seeds the next with importFeatures()
// before startup; a reset/reload drops them. Pointer-feature
// contents move to a fresh block and the feature value is
// remapped to it.
{
  const scratch = 0x60000;
  cpu.a[7] = scratch;
  cpu.w32(scratch, 0x54455354); // 'TEST'
  cpu.w16(scratch + 4, 42);
  cpu.w32(scratch + 6, 8);
  cpu.w32(scratch + 10, scratch + 32);
  palm.traps[0xA35A](palm); // FtrPtrNew('TEST', 42, 8, &ptr)
  const ptr = cpu.r32(scratch + 32);
  check('FtrPtrNew creates a pointer feature readable via the table',
    cpu.d[0] === 0 && ptr !== 0 &&
    palm.features.get('1413829460/42') === ptr,
    'ptr=0x' + ptr.toString(16));
  for (let i = 0; i < 8; i++) cpu.w8(ptr + i, 0xA0 + i);
  palm.features.set('1413829460/7', 0x12345678);
  const cpu2 = new CPU68K();
  const palm2 = new PalmOS(cpu2);
  palm2.importFeatures(palm.exportFeatures());
  const ptr2 = palm2.features.get('1413829460/42');
  check('features carry across an app switch (value + deleted built-in)',
    palm2.features.get('1413829460/7') === 0x12345678 &&
    palm2.ftrDeleted.has(String(0x70737973) + '/1'), // 'psys'/1
    JSON.stringify([...palm2.features]));
  check('pointer-feature contents carry and the value is remapped',
    !!ptr2 && palm2.ftrPtrs.get('1413829460/42').addr === ptr2 &&
    [...cpu2.mem.slice(ptr2, ptr2 + 8)].join(',') ===
      '160,161,162,163,164,165,166,167',
    'ptr2=0x' + (ptr2 || 0).toString(16));
}

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);
