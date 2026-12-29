'use strict';
/*
 * ToDo 611 (rotation40 comparison test, DblTrouble2): the generic
 * system alerts Talt 10021-10033 (Error/Information/Confirmation/
 * Warning) are FrmCustomAlert templates pruned from System.prc.
 * With substitution strings the placeholder must show the caller's
 * message under the template title (reference ROM behaviour), not
 * the pruned-resource notice; without substitution the placeholder
 * wording stays. Also pins that the compare/monkey harnesses hand
 * the pruned-resource list to launchApp like template.html does.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const removedSysRes = JSON.parse(fs.readFileSync(
  path.join(__dirname, '../testapp/real/NotIncludedResources.json'), 'utf8'));
const palm = new PalmOS(new CPU68K());
palm.removedSysRes = removedSysRes;

const info = palm._removedAlertTemplate(10024, ['We are sorry', '', '']);
check('611: Talt 10024 with subst shows Information title',
  !!info && info.title === 'Information', info && info.title);
check('611: Talt 10024 message is the caller string (^1)',
  !!info && info.message === '^1', info && info.message);
check('611: Talt 10024 buttons/default from the list',
  !!info && JSON.stringify(info.buttons) === '["OK"]' && info.defaultButton === 0 && info.type === 0,
  info && JSON.stringify(info.buttons));

const err = palm._removedAlertTemplate(10022, ['boom', '', '']);
check('611: Talt 10022 is Error type with OK/Cancel',
  !!err && err.title === 'Error' && err.type === 3 &&
  JSON.stringify(err.buttons) === '["OK","Cancel"]',
  err && (err.title + ' ' + JSON.stringify(err.buttons)));

const plain = palm._removedAlertTemplate(10024, null);
check('611: FrmAlert (no subst) keeps the placeholder wording',
  !!plain && plain.message !== '^1' && plain.title !== 'Information',
  plain && plain.title);

const empty = palm._removedAlertTemplate(10024, ['', '', '']);
check('611: empty subst keeps the placeholder wording',
  !!empty && empty.message !== '^1', empty && empty.title);

check('611: unlisted alert id stays null',
  palm._removedAlertTemplate(9999, ['x', '', '']) === null);

// Harness wiring: compare driver and monkey harness pass the list.
const driver = fs.readFileSync(path.join(__dirname, '../tools/compare/parm-driver.js'), 'utf8');
check('611: compare parm-driver passes removedSysRes',
  /removedSysRes/.test(driver) && /NotIncludedResources\.json/.test(driver));
const monkey = fs.readFileSync(path.join(__dirname, 'monkey-multi-app.js'), 'utf8');
check('611: monkey harness passes removedSysRes at both launch sites',
  (monkey.match(/removedSysRes: REMOVED_SYS_RES/g) || []).length === 2);

console.log(fails === 0 ? 'TODO611 ALL PASS' : ('TODO611 FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
