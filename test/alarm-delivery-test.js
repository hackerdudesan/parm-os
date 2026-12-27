'use strict';
/*
 * Plan C alarm-delivery ownership (ToDo 168).
 *
 * Official semantics (Palm OS SDK Reference, Document Number
 * 3003-002, Alarm Manager / Application Startup and Stop; SDK 3.5
 * AlarmMgr.h / SystemMgr.h):
 *   Err AlmSetAlarm(UInt16 cardNo, LocalID dbID, UInt32 ref,
 *                   UInt32 alarmSeconds, Boolean quiet)
 *   UInt32 AlmGetAlarm(UInt16 cardNo, LocalID dbID, UInt32 *refP)
 * One alarm per application, zero seconds cancels, quiet is
 * reserved/unused. At the alarm time the owner PilotMain is called
 * directly with sysAppLaunchCmdAlarmTriggered (6), then with
 * sysAppLaunchCmdDisplayAlarm (7) unless purgeAlarm was set.
 * Parameter blocks are {ref, alarmSeconds, Boolean, padding}.
 * DisplayAlarm calls are chronological and do not overlap.
 * sysAppLaunchFlagSubCall (0x0010) marks the current UI app (globals
 * accessible); a foreign owner must not receive it. Procedure
 * alarms use cardNo 0x8000 with dbID = procP and call the proc with
 * almProcCmdTriggered (0).
 *
 * Synthetic owner apps log every entry (tag/cmd/flags/ref/secs/
 * parameter byte/A5/global marker) at $54000. Ref 101 purges, ref
 * 102 schedules its next alarm from AlarmTriggered, and ref 103
 * blocks in EvtGetEvent during DisplayAlarm so the parameter-block
 * lifetime and non-overlap queue are observable.
 */
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp, APP_BASE } = require(path.join(BASE, 'prcloader.js'));
const { assembleWithSymbols } = require(path.join(BASE, 'asm68k.js'));
const { wrapPrc } = require(path.join(BASE, 'testapp', 'make-prc.js'));

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const LOGN = 0x54000;
const LOGBUF = 0x54010;
const ENTRY = 40;
const NOWSECS = 3900000000;
const NOWMS = (NOWSECS - 2082844800) * 1000;

function ownerSource(tag) {
  return `
        .org $100000
PilotMain:
        move.l  #0, -(sp)
        move.l  #0, -(sp)
        move.l  #0, -(sp)
        sys     #$33C
        lea     12(sp), sp
        movea.l d0, a2
        tst.l   d0
        beq     startup
        move.w  (a2), d2
        cmpi.w  #6, d2
        beq     have_info
        cmpi.w  #7, d2
        beq     have_info
startup:
        pea     $53808
        pea     $53804
        pea     $53800
        sys     #$8F
        lea     12(sp), sp
        movea.l $53800, a2
have_info:
        move.w  (a2), d2
        movea.l 2(a2), a3
        move.w  6(a2), d3
        bsr     log_entry
        cmpi.w  #0, d2
        bne     not_normal
        move.l  #$4D41524B, -4(a5)
        move.l  -4(a5), 36(a4)
normal_loop:
        move.l  #-1, -(sp)
        pea     $53820
        sys     #$11D
        lea     8(sp), sp
        bra     normal_loop
not_normal:
        cmpi.w  #6, d2
        bne     check_display
        cmpi.l  #101, 16(a4)
        bne     not_purge
        move.b  #1, 8(a3)
not_purge:
        cmpi.l  #102, 16(a4)
        bne     done
        pea     $53810
        pea     $5380C
        sys     #$AC
        lea     8(sp), sp
        move.w  #0, -(sp)
        move.l  20(a4), d0
        addi.l  #100, d0
        move.l  d0, -(sp)
        move.l  #1102, -(sp)
        move.l  $53810, -(sp)
        move.w  #0, -(sp)
        sys     #$238
        lea     16(sp), sp
        bra     done
check_display:
        cmpi.w  #7, d2
        bne     done
        cmpi.l  #103, 16(a4)
        bne     done
        move.l  #-1, -(sp)
        pea     $53820
        sys     #$11D
        lea     8(sp), sp
        move.l  #$444F4E45, 36(a4)
done:
        moveq   #0, d0
        rts
AlarmProc:
        move.w  4(sp), d2
        addi.w  #1000, d2
        movea.l 6(sp), a3
        moveq   #0, d3
        bsr     log_entry
        rts
log_entry:
        move.l  $54000, d4
        move.l  d4, d5
        lsl.l   #5, d5
        move.l  d4, d6
        lsl.l   #3, d6
        add.l   d6, d5
        lea     $54010, a4
        adda.l  d5, a4
        addq.l  #1, $54000
        move.l  #${tag}, (a4)
        moveq   #0, d0
        move.w  d2, d0
        move.l  d0, 4(a4)
        moveq   #0, d0
        move.w  d3, d0
        move.l  d0, 8(a4)
        move.l  a3, 12(a4)
        move.l  #0, 16(a4)
        move.l  #0, 20(a4)
        move.l  #0, 24(a4)
        tst.l   a3
        beq     no_param
        move.l  (a3), 16(a4)
        move.l  4(a3), 20(a4)
        moveq   #0, d0
        move.b  8(a3), d0
        move.l  d0, 24(a4)
no_param:
        move.l  a5, 28(a4)
        move.l  #0, 32(a4)
        tst.l   a5
        beq     no_marker
        move.l  -4(a5), 32(a4)
no_marker:
        move.l  #0, 36(a4)
        rts
`;
}

function makeOwner(name, creator, tag) {
  const { bytes, symbols } = assembleWithSymbols(ownerSource(tag));
  const code0 = new Uint8Array(16);
  code0[3] = 16; // space above A5 (appInfo pointer lives at A5+0)
  code0[7] = 16; // globals below A5; jump table is empty
  const prc = wrapPrc(name, creator, [
    { type: 'code', id: 0, data: code0 },
    { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
    { type: 'data', id: 0, data: new Uint8Array(0) },
  ]);
  return { prc, proc: symbols.get('AlarmProc') };
}

const FG = makeOwner('AlarmForeground', 'ALFG', 99);
const A = makeOwner('AlarmA', 'ALAA', 1);
const B = makeOwner('AlarmB', 'ALBB', 2);
const C = makeOwner('AlarmC', 'ALCC', 3);
const D = makeOwner('AlarmD', 'ALDD', 4);
const ALL = [FG.prc, A.prc, B.prc, C.prc, D.prc];

function boot(foreground, installed = ALL) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  // Pin UTC: NOWSECS/NOWMS are absolute Palm-epoch seconds, and
  // the factory-default time zone is UTC+09:00 since ToDo 272
  // (internal 288), which shifted the alarm due-time premise.
  { const img = palm.sysPrefsBytes(); img[18] = 0; img[19] = 0;
    palm.setSysPrefsBytes(img); }
  let vnow = NOWMS;
  palm.nowFn = () => vnow;
  launchApp(cpu, palm, foreground, { installedApps: installed });
  const s = {
    cpu, palm,
    get vnow() { return vnow; },
    set vnow(v) { vnow = v; },
    run(n = 2000000) {
      for (let i = 0; i < n && !cpu.halted && !palm.appExited &&
           !cpu.error; i++) {
        cpu.step();
        if (cpu.suspended) break;
      }
    },
    db(name) { return palm.databases.find(d => d.name === name); },
    log() {
      const n = cpu.r32(LOGN);
      const out = [];
      for (let i = 0; i < n; i++) {
        const b = LOGBUF + i * ENTRY;
        out.push({
          tag: cpu.r32(b) >>> 0, cmd: cpu.r32(b + 4) >>> 0,
          flags: cpu.r32(b + 8) >>> 0, pbp: cpu.r32(b + 12) >>> 0,
          ref: cpu.r32(b + 16) >>> 0, secs: cpu.r32(b + 20) >>> 0,
          byte: cpu.r32(b + 24) >>> 0, a5: cpu.r32(b + 28) >>> 0,
          marker: cpu.r32(b + 32) >>> 0, extra: cpu.r32(b + 36) >>> 0,
        });
      }
      return out;
    },
  };
  s.run();
  return s;
}

const SCR = 0x60000;
function call(palm, trap, setup) {
  const cpu = palm.cpu;
  cpu.a[7] = SCR;
  for (let i = 0; i < 32; i++) cpu.w8(SCR + i, 0);
  if (setup) setup(cpu);
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
function setAlarm(palm, cardNo, dbID, ref, secs, quiet = false) {
  return call(palm, 0xA238, (cpu) => {
    cpu.w16(SCR, cardNo);
    cpu.w32(SCR + 2, dbID);
    cpu.w32(SCR + 6, ref);
    cpu.w32(SCR + 10, secs);
    cpu.w16(SCR + 14, quiet ? 0x0100 : 0);
  });
}
function getAlarm(palm, cardNo, dbID) {
  const secs = call(palm, 0xA239, (cpu) => {
    cpu.w16(SCR, cardNo);
    cpu.w32(SCR + 2, dbID);
    cpu.w32(SCR + 6, SCR + 64);
  });
  return { secs, ref: palm.cpu.r32(SCR + 64) };
}
function alarmParams(palm) {
  return palm.heap.blocks.filter(b => b.used &&
    palm.heap.tagsOf(b.addr) &&
    palm.heap.tagsOf(b.addr).provenance === 'alarm-param');
}

// ---- foreign owners: order, purge, next alarm, modal display ----
{
  const s = boot(FG.prc);
  check('foreground app waits in EvtGetEvent',
    s.palm.appDb.name === 'AlarmForeground' && s.cpu.suspended);
  setAlarm(s.palm, 0, s.db('AlarmD').localId, 104, NOWSECS - 10);
  setAlarm(s.palm, 0, s.db('AlarmB').localId, 101, NOWSECS - 30);
  setAlarm(s.palm, 0, s.db('AlarmC').localId, 103, NOWSECS - 20);
  setAlarm(s.palm, 0, s.db('AlarmA').localId, 102, NOWSECS - 40);

  call(s.palm, 0xA23B, (cpu) => cpu.w16(SCR, 0)); // disable
  check('AlmEnableNotification(false) defers delivery',
    s.palm._fireDueAlarms().deferred && s.log().length === 1);
  call(s.palm, 0xA23B, (cpu) => cpu.w16(SCR, 0x0100)); // enable

  s.palm._alarmPollFrame(); // wakes the idle EvtGetEvent wait
  s.run();
  let log = s.log().slice(1); // drop foreground normal entry
  check('foreign AlarmTriggered calls are chronological',
    JSON.stringify(log.filter(e => e.cmd === 6).map(e => e.tag)) ===
      '[1,2,3,4]',
    JSON.stringify(log));
  check('foreign owners do not receive SubCall',
    log.every(e => e.flags === 0x0002),
    JSON.stringify(log.map(e => e.flags)));
  check('triggered parameter blocks carry ref/secs/purge=0',
    log.filter(e => e.cmd === 6).every(e =>
      e.byte === 0 && e.secs === NOWSECS - (50 - e.tag * 10)),
    JSON.stringify(log.filter(e => e.cmd === 6)));
  check('purgeAlarm suppresses only that DisplayAlarm',
    !log.some(e => e.cmd === 7 && e.tag === 2) &&
    log.some(e => e.cmd === 7 && e.tag === 1));
  check('next alarm set in AlarmTriggered is preserved',
    JSON.stringify(getAlarm(s.palm, 0, s.db('AlarmA').localId)) ===
      JSON.stringify({ secs: NOWSECS + 60, ref: 1102 }));
  check('blocking DisplayAlarm parks with its parameter alive',
    !!s.palm._alarmInFlight &&
    s.palm._alarmInFlight.kind === 'display' &&
    alarmParams(s.palm).length === 1 &&
    s.palm._alarmDisplayQueue.length === 1 &&
    !log.some(e => e.cmd === 7 && e.tag === 4),
    JSON.stringify({ log, queue: s.palm._alarmDisplayQueue.length }));

  s.vnow += 1000;
  s.palm._pollTimedWait();
  s.run();
  log = s.log().slice(1);
  check('DisplayAlarm calls resume chronologically without overlap',
    JSON.stringify(log.filter(e => e.cmd === 7).map(e => e.tag)) ===
      '[1,3,4]',
    JSON.stringify(log));
  check('display parameter blocks carry soundAlarm=1',
    log.filter(e => e.cmd === 7).every(e => e.byte === 1));
  check('blocking display handler completed after its wait',
    log.find(e => e.cmd === 7 && e.tag === 3).extra === 0x444F4E45);
  check('alarm parameter blocks are freed after completion',
    alarmParams(s.palm).length === 0 && !s.palm._alarmInFlight);
  check('foreground context survives foreign delivery',
    s.palm.appDb.name === 'AlarmForeground' &&
    s.palm.errorLog.length === 0 && s.palm.trapLog.length === 0,
    JSON.stringify(s.palm.errorLog));
}

// ---- foreground owner: SubCall and globals ----
{
  const s = boot(A.prc);
  setAlarm(s.palm, 0, s.db('AlarmA').localId, 201, NOWSECS - 1);
  s.palm._alarmPollFrame();
  s.run();
  const log = s.log().filter(e => e.cmd === 6 || e.cmd === 7);
  check('foreground owner receives Triggered then Display',
    JSON.stringify(log.map(e => e.cmd)) === '[6,7]',
    JSON.stringify(s.log()));
  check('foreground owner receives SubCall with globals accessible',
    log.every(e => e.flags === 0x0010 && e.marker === 0x4D41524B),
    JSON.stringify(log));
  check('foreground appInfo launch context is restored',
    s.cpu.r16(s.palm.appInfoAddr) === 0 &&
    s.cpu.r16(s.palm.appInfoAddr + 6) === 0x000E);
}

// ---- AlmDisplayAlarm / AlmCancelAll / trap-patch conflict ----
{
  const s = boot(FG.prc);
  s.cpu.suspended = false; // direct trap calls run on the app thread
  setAlarm(s.palm, 0, s.db('AlarmA').localId, 201, NOWSECS - 1);
  const no = call(s.palm, 0xA23A, (cpu) => cpu.w16(SCR, 0));
  check('AlmDisplayAlarm(false) displays nothing',
    no === 0 && s.log().length === 1);
  const yes = call(s.palm, 0xA23A, (cpu) => cpu.w16(SCR, 0x0100));
  check('AlmDisplayAlarm(true) runs the display queue',
    yes === 1 && s.log().filter(e => e.cmd === 7).length === 1);

  setAlarm(s.palm, 0, s.db('AlarmB').localId, 202, NOWSECS - 1);
  call(s.palm, 0xA236, () => {}); // AlmCancelAll
  const before = s.log().length;
  s.palm._fireDueAlarms();
  check('AlmCancelAll cancels scheduled alarms',
    s.palm.alarms.size === 0 && s.log().length === before);

  call(s.palm, 0xA092, (cpu) => { // patch owned by foreground app
    cpu.w16(SCR, 0xA000); cpu.w32(SCR + 2, APP_BASE);
  });
  check('code-segment patch body is copied resident (ToDo 218)',
    s.palm._trapOverrides.get(0xA000) !== APP_BASE &&
    s.palm._trapPatchOwners.get(0xA000).source.kind === 'code');
  setAlarm(s.palm, 0, s.db('AlarmA').localId, 203, NOWSECS - 1);
  s.palm._fireDueAlarms();
  check('foreign delivery proceeds under a resident-copy trap patch',
    s.log().some(e => e.cmd === 7 && e.ref === 203));
  // A raw patch proc still inside the shared code area does
  // conflict with the foreign code swap and defers delivery.
  s.palm._trapOverrides.set(0xA000, APP_BASE);
  setAlarm(s.palm, 0, s.db('AlarmA').localId, 204, NOWSECS - 1);
  const beforeRaw = s.log().length;
  check('foreign delivery defers under a raw code-area trap patch',
    s.palm._fireDueAlarms().deferred && s.log().length === beforeRaw);
  call(s.palm, 0xA092, (cpu) => {
    cpu.w16(SCR, 0xA000);
    cpu.w32(SCR + 2, s.palm._syntheticTrapAddr(0xA000));
  });
  s.palm._fireDueAlarms();
  check('delivery resumes after the patch is restored',
    s.log().some(e => e.cmd === 7 && e.ref === 204));
}

// ---- procedure alarm owner identity across ResidentState ----
{
  const owner = boot(A.prc);
  setAlarm(owner.palm, 0x8000, A.proc, 301, NOWSECS - 1, true);
  const resident = owner.palm.exportResidentState();
  const s = boot(FG.prc);
  s.palm.importResidentStateAfterLaunch(resident);
  s.cpu.suspended = false;
  s.palm._fireDueAlarms();
  const log = s.log().filter(e => e.cmd === 1000);
  check('procedure alarm rebinds to its code owner and fires',
    log.length === 1 && log[0].tag === 1 && log[0].ref === 301 &&
    log[0].secs === NOWSECS - 1,
    JSON.stringify(s.log()));
  check('procedure alarm has no DisplayAlarm phase',
    !s.log().some(e => e.cmd === 7 && e.ref === 301) &&
    alarmParams(s.palm).length === 0);
}

// ---- DB deletion, live session reset, reset defaults ----
{
  const s = boot(FG.prc);
  setAlarm(s.palm, 0, s.db('AlarmA').localId, 401, NOWSECS + 100);
  setAlarm(s.palm, 0, s.db('AlarmB').localId, 402, NOWSECS + 100);
  s.palm._alarmQueueDisplay(
    [...s.palm.alarms.values()].find(a => a.ref === 402));
  const sync = s.palm.syncInstalledDatabases(
    [require('../prcloader.js').parsePrc(new Uint8Array(FG.prc))]);
  check('installed-DB deletion drops alarms and display queue',
    sync.removed.length === 4 && s.palm.alarms.size === 0 &&
    s.palm._alarmDisplayQueue.length === 0,
    JSON.stringify(sync.removed.map(d => d.name)));
}
{
  const s = boot(FG.prc);
  setAlarm(s.palm, 0, s.db('AlarmA').localId, 501, NOWSECS - 1);
  const reset = s.palm.resetAppSession();
  check('live resetAppSession keeps the resident alarm table',
    reset.ok && s.palm.alarms.size === 1,
    JSON.stringify(reset.reasons));
  launchApp(s.cpu, s.palm, A.prc, { installedApps: ALL });
  s.run();
  s.palm._alarmPollFrame();
  s.run();
  check('alarm delivers after a live app switch',
    s.log().some(e => e.cmd === 6 && e.ref === 501) &&
    s.log().some(e => e.cmd === 7 && e.ref === 501),
    JSON.stringify(s.log()));
}
{
  const palm = new PalmOS(new CPU68K());
  check('reset defaults clear alarms, queue, and disable state',
    palm.alarms.size === 0 && palm._alarmDisplayQueue.length === 0 &&
    palm._alarmNotificationsEnabled === true && !palm._alarmInFlight);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
