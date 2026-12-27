'use strict';
/*
 * ToDo 273/274 (user instruction 2026-12-18: investigate the Rummy
 * CPU faults / abnormal exits and the Yahdice abnormal exits of
 * the internal-287 focus-30 1,000,000-input monkey run).
 *
 * Neither was a Parm defect; both were monkey-driver fidelity:
 *
 * ToDo 273 (Rummy, 10 CPU faults + 5 abnormal exits / 4,394
 * visits): the driver's focus-host switch reset/recreated the
 * session without delivering appStopEvent to the outgoing app,
 * which a real switch always does. Rummy saves its state only on
 * appStop, so its freshly created DB record stayed uninitialized
 * (reused-chunk residue); the next launch restored that garbage
 * and the card-count field (0x5858) drove a bubble sort across
 * the stack into code1. Fix: startApp delivers the HOME edge and
 * runs bounded until the app exits or parks again before
 * reset/recreate.
 *
 * ToDo 274 (Yahdice, 7 abnormal exits / 4,347 visits): Yahdice
 * returns 1 from PilotMain even on a normal HOME exit, and while
 * it blocks in SysTaskDelay (player-change pause) a HOME press
 * queues appStopEvent that only lands several inputs later,
 * during an ordinary tap -- classified abnormal. Fix: the
 * driver records the stop request and classifies the delayed
 * exit as normal ('delayed-app-stop').
 *
 * This test replays the original monkey shards that produced a
 * Rummy fault (chunk02 shard1, atInput 983) and a Yahdice
 * abnormal exit (chunk24 shard0, atInput 4899) and asserts both
 * are gone. The focus list must match the run's run-chunks.sh.
 * Rummy / Yahdice / Crazy 8's were rotated out of the default
 * monkey target set later on 2026-12-18, so the driver installs
 * explicitly named focus apps even when MONKEY_EXCLUDED matches
 * them; the visit-count checks below pin that the replay really
 * reaches each app (without them the Yahdice delayed-app-stop
 * count was 0 because Yahdice was never visited, and the
 * no-fault / no-abnormal-exit checks passed vacuously).
 *
 * ToDo 275 (user instruction 2026-12-18: investigate Crazy 8's --
 * 2 CPU faults + 1 abnormal exit / 4,437 visits in the same run):
 * same driver defect as Rummy. Crazy 8's creates its CrzDB state
 * record (3,267 bytes) on first launch writing only the 4-byte
 * header; the rest is saved on appStop / during play. The first
 * monkey visit left from the About form via a focus-host switch
 * without appStop, so the record stayed uninitialized (2,702 of
 * 3,267 bytes were reused-chunk residue); later launches restored
 * that garbage as game state and faulted into the heap
 * (PC=0x21e25e / 0x213d98) or exited with code 1. The ToDo 273
 * appStop handshake already fixes it; the chunk01 shard2 replay
 * below (fault atInput 1916 in the original run, reproduced with
 * the pre-fix driver) pins that.
 */
const FOCUS = [
  '2048.prc', 'BricksAhoy.prc', 'BugTrap.prc', 'PokerAttack.prc',
  'HexCon.prc', 'Ohana.prc', 'SlideEm.prc', 'TheVault.prc',
  'Wumpus.prc', 'Joggle.prc', 'AcidSolitaire.prc', 'Blackjack.prc',
  'Crazy8s.prc', 'Yahdice.prc', 'Pokerzee.prc',
  'MontanaSolitaire.prc', 'RobotAttack.prc', 'Railroad.prc',
  'RevMaster.prc', 'Rummy.prc', 'PocketCiv.prc', 'FlySnake.prc',
  'Mazera.prc', 'HardBall.prc', 'Salvo.prc', 'Zeppelin.prc',
  'Converter.prc', 'List.prc', 'Remember.prc', 'TodoPlus.prc',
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
    'monkey-appstop-' + seed + '.json');
  execFileSync(process.execPath, [
    path.join(BASE, 'test/monkey-multi-app.js'),
    '--inputs', String(inputs), '--seed', seed, '--all-apps',
    '--focus-apps=' + FOCUS.join(','), '--out', out,
  ], { cwd: BASE, stdio: 'pipe', timeout: 170000 });
  return JSON.parse(fs.readFileSync(out, 'utf8'));
}

{
  const d = replay(1100, '0xda260201');
  check('Rummy shard: Rummy actually visited',
    (d.appVisits.Rummy || 0) > 0, JSON.stringify(d.appVisits.Rummy));
  check('Rummy shard: no CPU faults',
    d.cpuFaults.length === 0, JSON.stringify(d.cpuFaults));
  check('Rummy shard: no abnormal exits',
    d.abnormalExits.length === 0, JSON.stringify(d.abnormalExits));
  check('appStop handshake delivered on host switches',
    (d.switches.appStopDelivered || 0) > 0,
    JSON.stringify(d.switches));
}
{
  const d = replay(4905, '0xda261800');
  check('Yahdice shard: Yahdice actually visited',
    (d.appVisits.Yahdice || 0) > 0,
    JSON.stringify(d.appVisits.Yahdice));
  check('Yahdice shard: no Yahdice abnormal exits',
    !d.abnormalExits.some(e => e.app === 'Yahdice'),
    JSON.stringify(d.abnormalExits));
  check('delayed appStop exits classified normal',
    (d.normalExitCounts['delayed-app-stop'] || 0) >= 1,
    JSON.stringify(d.normalExitCounts));
}

{
  const d = replay(1950, '0xda260102');
  check('Crazy 8\'s shard: Crazy 8\'s actually visited',
    (d.appVisits["Crazy 8's"] || 0) > 0,
    JSON.stringify(d.appVisits["Crazy 8's"]));
  check('Crazy 8\'s shard: no CPU faults',
    d.cpuFaults.length === 0, JSON.stringify(d.cpuFaults));
  check('Crazy 8\'s shard: no abnormal exits',
    d.abnormalExits.length === 0, JSON.stringify(d.abnormalExits));
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
