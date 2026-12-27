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
