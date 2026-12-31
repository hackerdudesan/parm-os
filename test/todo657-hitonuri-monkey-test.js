'use strict';
/*
 * ToDo 657 (internal 411 monkey, HitoNuri appError 147 of
 * 500,000 confirmed inputs; formal 409, candidate 411).
 *
 * Not a Parm defect and not an app defect: three monkey-driver
 * fidelity gaps truncated HitoNuri's exit-time MemoDB save,
 * leaving the heading-only "hitoNuri" record its next launch
 * parses into StringIndexOutOfBoundsException at startup.
 *
 * (1) Repeated SysTaskDelay: the ToDo 655 appStop wait capped
 * at 8 iterations, but the save chains ~22 SysTaskDelay(20)
 * slices (~4.4 s virtual). Chunk9 shard1 (seed 0xda661000)
 * first errored at input 564 after the input-476 switch.
 * The wait is now bounded by 30 s of virtual time instead.
 *
 * (2) DA left open: SimpleClock DA (form 9950) does not set
 * palm.doDialog, so daAction judged it closed while it was
 * still up; the next host switch discarded the parked
 * outgoing handler. Chunk9 shard2 (seed 0xda671000) first
 * errored at input 134 after a DA action at 122 and the
 * input-123 switch. daAction now judges by DA form too, and
 * the appStop handshake taps a left-open DA's OK first.
 * A FrmHelp opened by a random tap on the DA's (i) icon is
 * modal over it, so the handshake and daAction dismiss the
 * help before tapping OK.
 *
 * (3) Modal during exit save: chunk4 shard1 (seed
 * 0xda521000, 46 errors, first at 2019) raised an alert
 * after appStop delivery, mid-save; the handshake now
 * dismisses modals that appear during the wait and keeps
 * waiting instead of force-switching.
 *
 * This test replays the shard prefixes with the run's
 * focus-40 list and asserts HitoNuri is visited and no
 * appError occurs.
 */
const FOCUS = [
  'Animator.prc', 'AudioPlayer.prc', 'BrainForest.prc',
  'Calculator.prc', 'DKungJr.prc', 'F1Sprint.prc',
  'Fahrplan.prc', 'FantasyRealms.prc', 'FantasyRealms2.prc',
  'FiveChess.prc', 'FiveSeeds.prc', 'Fractions.prc',
  'FranceMap.prc', 'FreeDigitalCam.prc', 'FullRecall.prc',
  'GTA.prc', 'HeliRescue.prc', 'HitoNuri.prc',
  'HomerSays.prc', 'LifeGame.prc', 'Lines.prc',
  'LuckyStar.prc', 'M-Tools.prc', 'MSCalculator.prc',
  'Mankind.prc', 'MathTime.prc', 'McRazor.prc', 'Monkey.prc',
  'MusicInHand.prc', 'NetTime.prc', 'PalmConv.prc',
  'PalmSource.prc', 'ProjecTrak.prc', 'ScoreKeeper.prc',
  'SnowBob.prc', 'SuperUtil.prc', 'UnDupe.prc', 'Wdic.prc',
  'WiFi-Where.prc', 'yLaunch.prc',
];
require('./fixture-guard').need(
  ...FOCUS.map(f => 'testapp/' + f));
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const BASE = path.join(__dirname, '..');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
function replay(inputs, seed) {
  const out = path.join(os.tmpdir(),
    'monkey-todo657-' + seed + '.json');
  execFileSync(process.execPath, [
    path.join(BASE, 'test/monkey-multi-app.js'),
    '--inputs', String(inputs), '--seed', seed, '--all-apps',
    '--focus-apps=' + FOCUS.join(','), '--out', out,
  ], { cwd: BASE, stdio: 'pipe', timeout: 170000 });
  return JSON.parse(fs.readFileSync(out, 'utf8'));
}
{
  const d = replay(600, '0xda661000');
  check('chunk9 shard1: HitoNuri visited',
    (d.appVisits.HitoNuri || 0) >= 2,
    JSON.stringify(d.appVisits.HitoNuri));
  check('chunk9 shard1: no appError (was HitoNuri at 564)',
    Object.keys(d.appErrors).length === 0,
    JSON.stringify(d.appErrors));
  check('chunk9 shard1: appStop wait ran past 8 iterations',
    (d.switches.appStopWaited || 0) > 8,
    JSON.stringify(d.switches));
}
{
  const d = replay(200, '0xda671000');
  check('chunk9 shard2: HitoNuri visited',
    (d.appVisits.HitoNuri || 0) >= 2,
    JSON.stringify(d.appVisits.HitoNuri));
  check('chunk9 shard2: no appError (was HitoNuri at 134)',
    Object.keys(d.appErrors).length === 0,
    JSON.stringify(d.appErrors));
}
{
  const d = replay(2100, '0xda521000');
  check('chunk4 shard1: HitoNuri visited',
    (d.appVisits.HitoNuri || 0) >= 2,
    JSON.stringify(d.appVisits.HitoNuri));
  check('chunk4 shard1: no appError (was HitoNuri at 2019)',
    Object.keys(d.appErrors).length === 0,
    JSON.stringify(d.appErrors));
}
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
