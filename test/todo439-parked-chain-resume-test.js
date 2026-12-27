'use strict';
/* ToDo 439: parked-callback resume vs. a live trap-chain frame.
 *
 * ClockHack (ToDo 436) is resident, so the foreground app's
 * EvtGetEvent runs through the patch body and chains to the HLE
 * original on a trampoline (§4-201). Inside that chained call a
 * deferred notification launches the app with
 * sysAppLaunchCmdNotify (51); the handler queues a key event,
 * parks on FrmAlert, and -- once the alert is tapped -- parks
 * again on EvtGetEvent(50), a timed wait. The foreground
 * EvtGetEvent meanwhile delivers the queued key and completes
 * while the CPU is suspended on the handler's wait, so dispatch()
 * keeps the chain frame and leaves the foreground PC at
 * tramp+2. When the handler's wait expires and it completes,
 * _resumeParkedCbs used to restore that PC verbatim: execution
 * landed on the next trampoline slot's stale A-line word, ran
 * the patch body on the foreground stack, and faulted
 * ("immediate op to An") with the main loop never resuming.
 * The fix rewinds the restored PC to the trampoline head when
 * it points at tramp+2 of the live chain frame (and the handler
 * did not re-park), so the chain re-dispatches the HLE original
 * and returns through the parked return address.
 *
 * Double-fire check for the re-dispatched EvtGetEvent: alarm
 * delivery stays deferred while a chain frame is alive
 * (_alarmContextSafe), the pending-notification list is drained
 * before its first delivery, pen sampling is edge-triggered and
 * the repeater pump is cadence-gated. Pinned below: the
 * notification handler runs exactly once across the
 * re-dispatch, and a due alarm's DisplayAlarm runs exactly once
 * when delivery is polled twice.
 *
 * Documented prototypes used by the fixture app (Palm OS SDK
 * Reference / SDK 3.5 headers): SysAppStartup $A08F,
 * SysCurAppDatabase $A0AC, TimGetSeconds $A0F5,
 * EvtGetEvent $A11D, EvtAddEventToQueue $A11B, FrmAlert $A192,
 * AlmSetAlarm $A238, SysNotifyRegister $A353 (NULL callbackP
 * launches the app with sysAppLaunchCmdNotify).
 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
const { launchApp, beginAppSession, parsePrc, parseDbImage, APP_BASE } =
  require(path.join(BASE, 'prcloader.js'));
const { buildClockHackPrc, CLOCKHACK_UI, buildFormPrc, buildLauncherPrc, wrapPrc } =
  require(path.join(BASE, 'testapp', 'make-prc.js'));
const { assembleWithSymbols } = require(path.join(BASE, 'asm68k.js'));
const { virtualRun } = require('./vclock.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// Fixture app: formapp (COUNT/QUIT form + event loop) whose
// PilotMain reads the launch cmd from the SysAppInfoType, as the
// CodeWarrior startup does. Normal launch registers a NULL-
// callback notification and a +2s alarm; the notify handler
// queues a key event, shows an alert, then waits in
// EvtGetEvent(50) before counting itself.
let src = fs.readFileSync(path.join(BASE, 'testapp', 'formapp.asm'), 'utf8');
src = src.replace(`PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_main
        moveq   #0, d0
        rts`,
`PilotMain:
        pea     $52318          ; SysAppStartup(&info, &prev, &glob)
        pea     $52314
        pea     $52310
        sys     #$8F
        lea     12(sp), sp
        movea.l $52310, a2      ; SysAppInfoType*
        move.w  (a2), d0        ; cmd
        beq     pm_main
        cmp.w   #51, d0         ; sysAppLaunchCmdNotify
        beq     pm_notify
        cmp.w   #7, d0          ; sysAppLaunchCmdDisplayAlarm
        beq     pm_alarm
        moveq   #0, d0
        rts
pm_notify:
        move.w  #4, $52400      ; keyDownEvent for the foreground
        move.w  #$78, $52408    ; chr 'x'
        move.l  #$52400, -(sp)
        sys     #$11B           ; EvtAddEventToQueue
        addq.l  #4, sp
        move.w  #1000, -(sp)    ; FrmAlert(1000): park #1 (modal)
        sys     #$192
        addq.l  #2, sp
        move.l  #50, -(sp)      ; EvtGetEvent(buf, 50): park #2 (wait)
        move.l  #$52200, -(sp)
        sys     #$11D
        lea     8(sp), sp
        move.w  $52200, $52042  ; event type the handler received
        addq.w  #1, $52046      ; notify counter
        moveq   #0, d0
        rts
pm_alarm:
        addq.w  #1, $52048      ; display-alarm counter
        moveq   #0, d0
        rts`);
src = src.replace(`pm_main:
        move.w  #70, $52070`,
`pm_main:
        move.l  #$52304, -(sp)  ; SysCurAppDatabase(&card, &dbID)
        move.l  #$52300, -(sp)
        sys     #$AC
        lea     8(sp), sp
        move.l  #0, -(sp)       ; userData
        move.w  #0, -(sp)       ; priority + pad
        move.l  #0, -(sp)       ; callbackP = NULL -> cmd 51
        move.l  #$54343339, -(sp) ; 'T439'
        move.l  $52304, -(sp)   ; dbID
        move.w  $52300, -(sp)   ; cardNo
        sys     #$353            ; SysNotifyRegister
        lea     20(sp), sp
        sys     #$F5            ; TimGetSeconds
        addq.l  #2, d0
        move.w  #0, -(sp)       ; quiet + pad
        move.l  d0, -(sp)       ; alarmSeconds = now + 2
        move.l  #1, -(sp)       ; ref
        move.l  $52304, -(sp)   ; dbID
        move.w  $52300, -(sp)   ; cardNo
        sys     #$238           ; AlmSetAlarm
        lea     16(sp), sp
        move.w  #70, $52070`);
const { bytes } = assembleWithSymbols(src);
const formBytes = new Uint8Array(buildFormPrc());
const tfrmRes = parsePrc(formBytes).find('tFRM', 1000);
const launcherBytes = new Uint8Array(buildLauncherPrc());
const taltRes = parsePrc(launcherBytes).find('Talt', 1000);
const app = wrapPrc('EvtWaitApp', 'EVTW', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
  { type: 'tFRM', id: 1000,
    data: formBytes.slice(tfrmRes.offset, tfrmRes.offset + tfrmRes.size) },
  { type: 'Talt', id: 1000,
    data: launcherBytes.slice(taltRes.offset, taltRes.offset + taltRes.size) },
]);

const D = path.join(BASE, 'bundleApp') + '/';
const hack = buildClockHackPrc();
const sys = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const cpu = new CPU68K(), palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, hack, {
  systemBytes: sys, installedApps: [hack, app], embeddedApps: [app],
});
const run = virtualRun(cpu, palm);
run(1000000);
// ToDo 476: launch alone installs nothing; tap the settings
// form's checkbox on, then Done, to make the patch resident.
{
  const tap = (b) => {
    const x = b.x + (b.w >> 1), y = b.y + (b.h >> 1);
    cpu.mem[0xFF0000] = 1; cpu.w16(0xFF0002, x); cpu.w16(0xFF0004, y);
    run(400000);
    cpu.mem[0xFF0000] = 0; cpu.w16(0xFF0002, x); cpu.w16(0xFF0004, y);
    run(1000000);
  };
  tap(CLOCKHACK_UI.checkbox);
  tap(CLOCKHACK_UI.done);
}
check('439: ClockHack patch resident', palm._trapOverrides.has(0xA11D));
const reset = palm.resetAppSession({
  installedPrCs: [hack, app].map(b => parseDbImage(new Uint8Array(b))),
  nextPrc: parsePrc(new Uint8Array(app)),
  systemPrc: parsePrc(new Uint8Array(sys)),
});
check('439: patch survives the app switch',
  reset.ok === true && palm._trapOverrides.has(0xA11D));
beginAppSession(cpu, palm, parsePrc(new Uint8Array(app)), {
  systemBytes: sys, installedApps: [hack, app], embeddedApps: [app],
});
run(1000000);
check('439: fixture app up, no fault', !cpu.error && !palm.appExited,
  cpu.error || '');

// Deferred notification: delivered inside the foreground chained
// EvtGetEvent; the handler parks on the alert while the
// foreground call delivers the queued key (PC left at tramp+2).
palm.pendingNotifications.push({ type: 0x54343339 });
run(2000000);
check('439: handler parked on its alert',
  !!palm.alert && palm._parkedCbs.length === 1 && !cpu.error,
  'parked=' + palm._parkedCbs.length + ' err=' + (cpu.error || ''));
const PEN = 0xFF0000;
const setPen = (x, y, down) => {
  cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
};
if (palm.alert) {
  const b = palm.alert.buttons[0];
  setPen(b.x + (b.w >> 1), b.y + (b.h >> 1), true); run(400000);
  setPen(b.x + (b.w >> 1), b.y + (b.h >> 1), false); run(400000);
}
// The handler re-parks on EvtGetEvent(50); the wait expires, it
// completes, and the foreground chain must re-dispatch instead
// of executing the stale trampoline slot (pre-fix: CPU fault,
// main loop dead).
run(6000000);
check('439: handler completed exactly once (no notify double-fire)',
  cpu.r16(0x52046) === 1, 'notify=' + cpu.r16(0x52046));
check('439: handler EvtGetEvent returned nilEvent after its wait',
  cpu.r16(0x52042) === 0, 'eType=' + cpu.r16(0x52042));
check('439: no fault, nothing left parked',
  !cpu.error && palm._parkedCbs.length === 0 && !palm.appExited,
  'err=' + (cpu.error || '') + ' parked=' + palm._parkedCbs.length);

// Main loop alive again: COUNT tap increments the counter.
setPen(43, 150, true); run(400000);
setPen(43, 150, false); run(3000000);
check('439: main loop resumed (COUNT tap counted)',
  cpu.r16(0x52040) === 1 && !cpu.error,
  'count=' + cpu.r16(0x52040) + ' err=' + (cpu.error || ''));
run(3000000);
check('439: notification still exactly once after more running',
  cpu.r16(0x52046) === 1, 'notify=' + cpu.r16(0x52046));

// Alarm double-fire: poll delivery twice at a due time; the
// DisplayAlarm handler must run exactly once. Delivery needs a
// chain-free, unsuspended moment (the frame-loop condition), so
// drive small slices until one is observed.
{
  const alarm = [...palm.alarms.values()][0];
  let delivered = false;
  for (let i = 0; i < 400000 && alarm && !cpu.error; i++) {
    if (!cpu.suspended && palm._trapChainStack.length === 0 &&
        palm._parkedCbs.length === 0 && palm._cbDepth === 0) {
      palm._fireDueAlarms((alarm.secs + 10) >>> 0);
      palm._fireDueAlarms((alarm.secs + 10) >>> 0);
      delivered = true;
      break;
    }
    if ((i % 1000) === 999) run.advance(100);
    cpu.step();
  }
  check('439: due alarm DisplayAlarm fired exactly once',
    delivered && cpu.r16(0x52048) === 1,
    'delivered=' + delivered + ' alarm=' + cpu.r16(0x52048));
}

console.log(fails ? 'FAILURES: ' + fails : 'ALL PASS');
process.exit(fails ? 1 : 0);
