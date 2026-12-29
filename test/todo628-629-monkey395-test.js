'use strict';
/* ToDo 628/629 (internal 395 Dudes monkey): inline custom-draw
 * list itemsText verbatim (GraffitiRush $AA00/callback faults),
 * Japanese missing-data and agreement-declined exit
 * classification (HyperDia/Greeting abnormal exits). */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { classifyNormalExit } = require('./monkey-exit-classify.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const seen = [];
palm.call68kArgs = (addr, args) => { seen.push(args[2].v); return 0; };
const base = { bounds: { x: 0, y: 0, w: 100, h: 22 }, items: ['a', 'b'],
  selection: -1, topItem: 0, font: 0, drawFn: 0x1234 };
// Choices set: the exact array pointer (here a struct array,
// not strings) must reach the callback verbatim.
palm._drawListItems({ ...base, _choicesSet: true, itemsArrP: 0x2ABCDE });
check('628 itemsText verbatim when choices set',
  seen.length > 0 && seen.every(v => v === 0x2ABCDE), seen.join(','));
seen.length = 0;
// Choices set to NULL (Date Book alarm-sound shape): NULL verbatim.
palm._drawListItems({ ...base, _choicesSet: true, itemsArrP: 0 });
check('628 NULL itemsText verbatim',
  seen.length > 0 && seen.every(v => v === 0), seen.join(','));
seen.length = 0;
// Resource list, choices never set: reconstructed array of copies.
palm._drawListItems({ ...base });
check('628 resource list gets reconstructed array',
  seen.length > 0 && seen.every(v => v !== 0 && v !== 0x2ABCDE),
  seen.join(','));

check('629 HyperDia missing database',
  classifyNormalExit(String.fromCharCode(
    0x83,0x66,0x81,0x5b,0x83,0x5e,0x83,0x78,0x81,0x5b,0x83,0x58,
    0x82,0xaa,0x83,0x43,0x83,0x93,0x83,0x58,0x83,0x67,0x81,0x5b,
    0x83,0x8b,0x82,0xb3,0x82,0xea,0x82,0xc4,0x82,0xa2,0x82,0xdc,
    0x82,0xb9,0x82,0xf1,0x81,0x42), 1) === 'missing-data');
check('629 Greeting agreement declined',
  classifyNormalExit('Agreement\nI Accept\nI Do Not Accept', 1) ===
    'license-declined');
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
