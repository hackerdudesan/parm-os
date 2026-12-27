'use strict';
/*
 * ToDo 240: Memo2 Send/Beam froze sending 512-byte zero
 * chunks (5,447 ExgSends per operation, 49 times in the
 * PIM 1M monkey run) whenever the memo's final line had
 * no trailing newline.
 *
 * Cause (Parm, general path): StrChr(str, '\0') returned
 * NULL. The SDK Reference (String Manager) declares
 *   Char* StrChr(const Char* str, WChar chr)
 * and notes it "does not correctly find a '\0' character
 * on Palm OS version 1.0" -- on 3.5 it returns the
 * terminator pointer, like standard strchr. Memo Pad's
 * beam writer computes the final line's length as
 * StrChr(p, '\0') - p; with NULL that is -p, so its
 * send helper looped min(512, remaining) forever.
 */
// The internal 292 bundled Memo2 has no Beam Memo item, so the
// integration path below drives the preserved pre-292 Memo Pad
// (fallback-exported rollback set), which still has it. The
// StrChr unit checks above are fixture-independent.
require('./fixture-guard').need(
  process.env.HOME + '/workspace/goals/neiro-os-3-5-palm-emulator/files/replacement-pim-prc/fallback-exported/MemoPad.prc',
  'bundleApp/System.prc');
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { virtualRun } = require('./vclock.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// --- unit: StrChr semantics ---
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const SP = 0x8000, STR = 0x9000;
  cpu.a[7] = SP;
  const strChr = (str, chr) => {
    for (let i = 0; i <= str.length; i++) cpu.w8(STR + i, str.charCodeAt(i) || 0);
    cpu.w32(SP, STR); cpu.w16(SP + 4, chr);
    palm.traps[0xA0CC](palm);
    return cpu.d[0] >>> 0;
  };
  check("StrChr(\"abc\",'\\0') is terminator", strChr('abc', 0) === STR + 3);
  check("StrChr(\"\",'\\0') is start", strChr('', 0) === STR);
  check("StrChr(\"abc\",'b') finds b", strChr('abc', 0x62) === STR + 1);
  check("StrChr(\"abc\",'x') is NULL", strChr('abc', 0x78) === 0);
}

// --- integration: Memo2 Beam Memo, final line no newline ---
const EMU = path.join(__dirname, '..');
const D = path.join(EMU, 'bundleApp/');
const PEN = 0xFF0000;
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
const OLD_MEMO = process.env.HOME +
  '/workspace/goals/neiro-os-3-5-palm-emulator/files/replacement-pim-prc/fallback-exported/MemoPad.prc';
launchApp(cpu, palm, fs.readFileSync(OLD_MEMO),
  { systemBytes: fs.readFileSync(D + 'System.prc') });
const run = virtualRun(cpu, palm, { base: 0 });
const sends = [];
let disconnectErr = null;
const origSend = palm.traps[0xA30D];
palm.traps[0xA30D] = (os) => {
  const bufP = os.a32(4), len = os.a32(8);
  sends.push({ len, bytes: Array.from(cpu.mem.subarray(bufP, bufP + Math.min(len, 600))) });
  return origSend(os);
};
const origDisc = palm.traps[0xA30C];
palm.traps[0xA30C] = (os) => { disconnectErr = os.a16(4); return origDisc(os); };
const tap = (x, y, n = 300000) => {
  cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(n);
  cpu.mem[PEN] = 0; run(n);
};
const ctl = (t) => palm.activeForm.objects.find(o => o.type === 1 && (o.text || '') === t);
run(20000000);
const newBtn = ctl('New');
tap(newBtn.bounds.x + (newBtn.bounds.w >> 1), newBtn.bounds.y + (newBtn.bounds.h >> 1), 400000);
run(1000000);
const fld = palm.activeForm.objects.find(o => o.type === 0);
tap(fld.bounds.x + 20, fld.bounds.y + 5);
for (const ch of 'Hello\nWorld body text') {
  palm.queueKey(ch === '\n' ? 10 : ch.charCodeAt(0)); run(120000);
}
run(500000);
// Record menu -> Beam Memo
const bar = palm._currentMenu();
let pdIdx = -1, j = -1;
bar.bar.pulldowns.forEach((pd, i) => {
  const k = pd.items.findIndex(it => it.text === 'Beam Memo');
  if (k >= 0) { pdIdx = i; j = k; }
});
check('Beam Memo menu item found', pdIdx >= 0);
if (pdIdx >= 0) {
palm.pressMenuButton(); run(200000);
if (palm.menuUI.open !== pdIdx) {
  const t = palm.menuUI.titleXs[pdIdx];
  tap(t.x + (t.w >> 1), 5);
}
const pull = palm.menuUI.pull;
cpu.mem[PEN] = 1; cpu.w16(PEN + 2, pull.x + 12);
cpu.w16(PEN + 4, pull.y + 1 + j * 11 + 5); run(300000);
cpu.mem[PEN] = 0; run(2000000);
}

check('Beam Memo completes in one ExgSend', sends.length === 1,
  'calls=' + sends.length);
const payload = sends.length
  ? Buffer.from(sends[0].bytes.slice(0, sends[0].len)).toString('latin1') : '';
check('payload is CRLF-converted memo',
  payload === 'Hello\r\nWorld body text\r\n', JSON.stringify(payload));
check('ExgDisconnect errNone', disconnectErr === 0);
check('no errors logged', palm.errorLog.length === 0,
  JSON.stringify(palm.errorLog.map(e => e.detail)));

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
