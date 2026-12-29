'use strict';
/*
 * Normal-exit classification for the monkey driver (user
 * instruction 2026-12-11: app-side refusals -- expired trial,
 * unsupported device, missing data, unavailable library -- are
 * normal exits, classified by the displayed notice text, not by
 * app name). Pins the exact notices measured in ToDo 198 plus
 * negatives that must stay abnormal.
 */
const { classifyNormalExit } = require('./monkey-exit-classify.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

check('Bejeweled trial expiry',
  classifyNormalExit('Application Expired\nThis version of the ' +
    'game was built to expire after a time') === 'trial-expired');
check('MiniGolf unsupported device (app spelling)',
  classifyNormalExit("It's impossible to initialize the\n" +
    'game. Unsuported device') === 'unsupported-device');
check('Planetarium missing star data',
  classifyNormalExit('Could not open the library\n' +
    'PlnStarData.lib. Please install the\nfile') === 'missing-data');
check('Napalm Racing missing tracks',
  classifyNormalExit('Tracks is not found.') === 'missing-data');
check('Weasel unavailable library',
  classifyNormalExit('Error loading ZLib\nCould not load ' +
    'PalmZlib. Weasel requires this library.') ===
    'library-unavailable');

check('Cool Curling language refusal (599-37)',
  classifyNormalExit('Language Error\nThis device is not\n' +
    'implemented the\nJapanese feature set.\n' +
    'Please install Cool Curling\nEnglish version.', 3074) ===
    'unsupported-language');

// ToDo 629: HyperDia Japanese missing-database notice, as it
// arrives (Shift_JIS bytes in a latin1 string), exit 1.
check('HyperDia missing database (629)',
  classifyNormalExit(String.fromCharCode(
    0x83,0x66,0x81,0x5b,0x83,0x5e,0x83,0x78,0x81,0x5b,0x83,0x58,0x82,0xaa,0x83,0x43,0x83,0x93,0x83,0x58,0x83,0x67,0x81,0x5b,0x83,0x8b,0x82,0xb3,0x82,0xea,0x82,0xc4,0x82,0xa2,0x82,0xdc,0x82,0xb9,0x82,0xf1,0x81,0x42), 1) === 'missing-data');
check('Greeting agreement declined (629)',
  classifyNormalExit('Agreement\nTHIS SOFTWARE AND\n' +
    'DOCUMENT ARE\nPROVIDED "AS IS"\nI Accept\n' +
    'I Do Not Accept', 1) === 'license-declined');
check('agreement text with other exit code stays abnormal (629)',
  classifyNormalExit('Agreement\nI Do Not Accept', 2) === null);

check('generic app error stays abnormal',
  classifyNormalExit('Main.c:1295 error') === null);
check('record-not-found stays abnormal',
  classifyNormalExit('Record not found') === null);
check('out of memory stays abnormal',
  classifyNormalExit('Out of memory') === null);
check('empty notice stays abnormal',
  classifyNormalExit('') === null && classifyNormalExit(null) === null);

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
