'use strict';
/* ToDo 497 (Abroad! callback errors, user report 2026-12-21):
 * PrefGetPreferences / PrefSetPreferences exchange the 18-byte
 * SystemPreferencesTypeV10 struct, NOT the 78/86-byte current
 * SystemPreferencesType. Measured on the reference emulator
 * (CloudpilotEmu, Palm OS 3.5 ROM, PalmVx) with a probe app that
 * pre-fills a 128-byte buffer with $EE: PrefGetPreferences changed
 * exactly bytes 0..17 (version 8, country, date/longDate/weekStart/
 * time/number formats, autoOffDuration, sys/alarm sound levels,
 * hideSecretRecords, deviceLocked, reserved, sysPrefFlags,
 * sysBatteryKind, reserved) and left byte 18 onward untouched.
 * PrefSetPreferences likewise round-trips those V10 fields.
 * SDK header (Preferences.h, Palm OS 3.5 SDK) declares:
 *   void PrefGetPreferences(SystemPreferencesPtr p)  $A22C
 *   void PrefSetPreferences(SystemPreferencesPtr p)  $A22D
 * and defines SystemPreferencesTypeV10 as the 18-byte layout above.
 * Abroad! (built with an old SDK) reserves exactly 18 bytes on the
 * stack; Parm's old 78-byte copy smashed its saved A6 (time-zone
 * bytes at image 18..19) and return address (zeroed private
 * region), so its RTS jumped to address 0 and the CPU slid through
 * zeroed memory into stack data -- the reported callback errors
 * (illegal opcode / immediate op to An in the stack region). */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000;
function makeOs() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(8, true);
  palm.drawTarget = palm._screenTarget();
  const call = (trap, setup) => {
    cpu.a[7] = SP;
    for (let i = 0; i < 256; i++) cpu.w8(SP + i, 0);
    if (setup) setup();
    palm.traps[trap](palm);
    return cpu.d[0] >>> 0;
  };
  return { cpu, palm, call };
}

// PrefGetPreferences writes exactly the 18-byte V10 struct.
{
  const { cpu, palm, call } = makeOs();
  const buf = 0x2D0000;
  for (let i = 0; i < 128; i++) cpu.w8(buf + i, 0xEE);
  call(0xA22C, () => cpu.w32(SP, buf)); // PrefGetPreferences
  let guardsOk = true;
  for (let i = 18; i < 128; i++) if (cpu.mem[buf + i] !== 0xEE) guardsOk = false;
  check('PrefGetPreferences writes exactly 18 bytes (V10 struct)', guardsOk,
    'byte18=0x' + cpu.mem[buf + 18].toString(16) +
    ' byte22=0x' + cpu.mem[buf + 22].toString(16));
  const img = palm.sysPrefsBytes();
  check('V10 fields match the store (version/country/formats/autoOff)',
    cpu.mem[buf] === img[0] && cpu.mem[buf + 1] === img[1] &&
    cpu.mem[buf + 2] === img[2] && cpu.mem[buf + 3] === img[3] &&
    cpu.mem[buf + 4] === img[4] && cpu.mem[buf + 5] === img[5] &&
    cpu.mem[buf + 6] === img[6] && cpu.mem[buf + 7] === img[7] &&
    cpu.mem[buf + 8] === img[8],
    [...cpu.mem.slice(buf, buf + 18)].join(','));
  check('V10 sound levels are slOn (0) at default volume',
    cpu.mem[buf + 9] === 0 && cpu.mem[buf + 10] === 0,
    cpu.mem[buf + 9] + '/' + cpu.mem[buf + 10]);
  check('V10 tail (hide/locked/reserved/flags/battery/reserved) is zero by default',
    [...cpu.mem.slice(buf + 11, buf + 18)].every(v => v === 0),
    [...cpu.mem.slice(buf + 11, buf + 18)].join(','));
}

// An 18-byte stack buffer keeps its saved A6 / return address.
{
  const { cpu, call } = makeOs();
  const frame = 0x2D1000; // buffer at frame, saved A6 at +18, return at +22
  for (let i = 0; i < 64; i++) cpu.w8(frame + i, 0xEE);
  cpu.w32(frame + 18, 0x00112233); // saved A6
  cpu.w32(frame + 22, 0x00104444); // return address
  call(0xA22C, () => cpu.w32(SP, frame));
  check('saved A6 behind an 18-byte buffer survives',
    cpu.r32(frame + 18) === 0x00112233,
    '0x' + cpu.r32(frame + 18).toString(16));
  check('return address behind an 18-byte buffer survives',
    cpu.r32(frame + 22) === 0x00104444,
    '0x' + cpu.r32(frame + 22).toString(16));
}

// PrefSetPreferences reads only the V10 fields and round-trips them;
// bytes past 18 in the caller's buffer are not consumed.
{
  const { cpu, palm, call } = makeOs();
  const buf = 0x2D2000;
  for (let i = 0; i < 128; i++) cpu.w8(buf + i, 0xEE);
  const v10 = [0, 8, 13, 3, 5, 1, 0, 2, 5, 1, 1, 1, 0, 0, 0, 0, 0, 0];
  v10.forEach((v, i) => cpu.w8(buf + i, v));
  call(0xA22D, () => cpu.w32(SP, buf)); // PrefSetPreferences
  const img = palm.sysPrefsBytes();
  check('PrefSetPreferences stores V10 format fields',
    img[2] === 13 && img[3] === 3 && img[4] === 5 && img[5] === 1 &&
    img[6] === 0 && img[7] === 2 && img[8] === 5,
    [2, 3, 4, 5, 6, 7, 8].map(i => img[i]).join(','));
  check('PrefSetPreferences does not consume bytes past the V10 struct',
    img[9] !== 0xEE && img[10] !== 0xEE && img[18] !== 0xEE && img[19] !== 0xEE,
    'img9=' + img[9] + ' img10=' + img[10] +
    ' img18=' + img[18] + ' img19=' + img[19]);
  // Round-trip through PrefGetPreferences.
  const out = 0x2D3000;
  for (let i = 0; i < 128; i++) cpu.w8(out + i, 0xEE);
  call(0xA22C, () => cpu.w32(SP, out));
  check('V10 round-trip (formats, autoOff, sound levels, hide)',
    [...cpu.mem.slice(out, out + 12)].join(',') ===
    v10.slice(0, 12).join(','),
    [...cpu.mem.slice(out, out + 18)].join(','));
  check('round-trip still writes exactly 18 bytes',
    cpu.mem[out + 18] === 0xEE && cpu.mem[out + 77] === 0xEE);
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
