'use strict';
/* ToDo 599-19: SDK string-length budgets for localized
 * date/time strings.
 *
 * Apps reserve stack buffers sized by the SDK DateTime.h
 * constants (timeStrLength 9, dateStringLength 9,
 * longDateStrLength 15, dowDateStringLength 15 -- all including
 * the terminating NUL). The 599-3 Japanese AM/PM suffix
 * (4 SJIS bytes) made TimeToAscii write 11 bytes into Date2's
 * 9-byte week-view buffer, smashing adjacent locals and
 * faulting inside the form handler (callback errors in the
 * 389 monkey run; 388 was clean). Pin every language's
 * TimeToAscii/DateToAscii output to the SDK budgets so a
 * future translation cannot reintroduce the overflow. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { parmI18nSetLang } = require('../i18n/packs.js');

let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) failures++;
}

const palm = new PalmOS(new CPU68K());
for (const lang of ['en', 'ja']) {
  parmI18nSetLang(lang);
  let worst = '';
  for (let fmt = 0; fmt <= 8; fmt++)
    for (const h of [0, 9, 10, 12, 13, 23])
      for (const m of [0, 59]) {
        const s = palm._timeToAscii(h, m, fmt);
        if (s.length > worst.length) worst = s;
      }
  check(lang + ': TimeToAscii fits timeStrLength (9 incl. NUL)',
    worst.length + 1 <= 9, JSON.stringify(worst) + ' ' + worst.length + ' bytes');
  let worstDate = '', worstLong = '';
  for (let fmt = 0; fmt <= 15; fmt++)
    for (const [mo, d, y] of [[1, 1, 2026], [12, 31, 1995], [9, 30, 2026]]) {
      const s = palm._dateToAsciiStr(mo, d, y, fmt);
      if (fmt <= 6) { if (s.length > worstDate.length) worstDate = s; }
      else if (s.length > worstLong.length) worstLong = s;
    }
  check(lang + ': short DateToAscii fits dateStringLength (9 incl. NUL)',
    worstDate.length + 1 <= 9,
    JSON.stringify(worstDate) + ' ' + worstDate.length + ' bytes');
  check(lang + ': long DateToAscii fits longDateStrLength (15 incl. NUL)',
    worstLong.length + 1 <= 15,
    JSON.stringify(worstLong) + ' ' + worstLong.length + ' bytes');
}
parmI18nSetLang('ja');
check('ja: AM/PM suffix stays the 2-byte form',
  palm._timeToAscii(10, 0, 1) === '10:00 AM' &&
  palm._timeToAscii(13, 0, 1) === '1:00 PM',
  palm._timeToAscii(10, 0, 1) + ' / ' + palm._timeToAscii(13, 0, 1));

console.log(failures ? 'FAILURES: ' + failures : 'ALL PASS');
process.exit(failures ? 1 : 0);
