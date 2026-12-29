'use strict';
/*
 * ToDo 619: resident sentinel after SysReset (internal 393
 * monkey, 1,633 residentIssues). A soft reset drops resident
 * state by design (ToDo 243); ToDo 614's halt-without-
 * appExited sys-reset path first exercised it, and the harness
 * never re-armed its feature sentinel / DA expectation, so
 * every 100-input residentCheck re-recorded the same loss
 * (feature sentinel lost 1,631 + notification lost 2, first
 * at chunk0 shard3 input 5,399 after a FlexButton sys-reset).
 * Pin: both dropResident sites re-arm, and residentCheck
 * records each issue once until it clears.
 */
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(
  path.join(__dirname, 'monkey-multi-app.js'), 'utf8');

let failures = 0;
const check = (name, cond) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name);
  if (!cond) failures++;
};

check('619 rearm helper defined',
  /function rearmResidentAfterReset\(\)/.test(src));
check('619 rearm restores sentinel',
  /rearmResidentAfterReset[\s\S]{0,400}features\.set\(SENTINEL_KEY, SENTINEL_VALUE\)/.test(src));
check('619 rearm drops DA expectation',
  /rearmResidentAfterReset[\s\S]{0,600}daExpectedOn = false/.test(src));
const dropSites = src.match(/dropResident: true/g) || [];
const rearmCalls = src.match(/rearmResidentAfterReset\(\);/g) || [];
check('619 every dropResident site re-arms',
  dropSites.length >= 2 && rearmCalls.length === dropSites.length);
check('619 residentCheck dedupes active issues',
  /residentIssueActive\.has\(issue\)/.test(src) &&
  /residentIssueActive\.delete\(issue\)/.test(src));

console.log(failures ? failures + ' FAIL' : 'ALL PASS');
process.exit(failures ? 1 : 0);
