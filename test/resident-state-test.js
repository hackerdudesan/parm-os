'use strict';
/*
 * §4-235 (ToDo 164): resident OS state across an app switch.
 *
 * Parm relaunches every app in a fresh PalmOS instance, so system
 * manager state that hardware keeps until reset must be harvested
 * and seeded explicitly. This pins the bundle added by the audit:
 * clipboard, alarm table, deferred notifications,
 * Sound Manager cached volumes, KeyRates, auto-off, database
 * protection counts, and small system globals. A fresh instance
 * without the bundle is the reset case. Private-record and
 * auto-off preferences additionally persist in the sysPrefs image.
 *
 * Plan C stage 1: the four carry-over paths (features, notify
 * registrations, open resource DBs, system bundle) are collected
 * into one shared ResidentState holding values and DB identities
 * only, passed to the new PalmOS instance, and imported in two
 * phases (features before launch, the rest after DB
 * registration).
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const SCR = 0x60000;
function call(palm, trap, setup) {
  const cpu = palm.cpu;
  cpu.a[7] = SCR;
  for (let i = 0; i < 32; i++) cpu.w8(SCR + i, 0); // stack only; SCR+64 is the data area
  if (setup) setup(cpu);
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}
function addDb(palm, localId) {
  const db = {
    name: 'ResidentDB', type: palm._fourcc('DATA'),
    creator: palm._fourcc('RSDT'), localId,
    records: [], resources: [], prc: null,
    resourceDb: false, openCount: 0, protectCount: 0,
  };
  palm.databases.push(db);
  return db;
}

// ---- outgoing app: set every resident store ----
const cpu1 = new CPU68K();
const palm1 = new PalmOS(cpu1);
const db1 = addDb(palm1, 0x1111);

// Clipboard: text (format 0) and a second format stay separate.
const clipText = 'Parm clipboard';
for (let i = 0; i < clipText.length; i++)
  cpu1.w8(SCR + 64 + i, clipText.charCodeAt(i));
call(palm1, 0xA10A, (cpu) => {
  cpu.w16(SCR, 0); cpu.w32(SCR + 2, SCR + 64);
  cpu.w16(SCR + 6, clipText.length);
});
cpu1.w8(SCR + 64, 0xDE); cpu1.w8(SCR + 65, 0xAD);
call(palm1, 0xA10A, (cpu) => {
  cpu.w16(SCR, 1 << 8); cpu.w32(SCR + 2, SCR + 64);
  cpu.w16(SCR + 6, 2);
});

// Alarm for ResidentDB.
call(palm1, 0xA238, (cpu) => {
  cpu.w16(SCR, 0); cpu.w32(SCR + 2, db1.localId);
  cpu.w32(SCR + 6, 0x12345678); cpu.w32(SCR + 10, 3900000000);
  cpu.w16(SCR + 14, 0);
});

// Deferred notification (notify structure copied by the OS).
cpu1.w32(SCR + 64, 0x74657374); // 'test'
cpu1.w32(SCR + 68, 0x52534454); // 'RSDT'
call(palm1, 0xA356, (cpu) => {
  cpu.w32(SCR, SCR + 64); cpu.w16(SCR + 4, 18);
});

// UI color entry 22 (UIFormFill) -> RGB (12,34,56).
cpu1.w8(SCR + 64, 0); cpu1.w8(SCR + 65, 12);
cpu1.w8(SCR + 66, 34); cpu1.w8(SCR + 67, 56);
call(palm1, 0xA3A6, (cpu) => {
  cpu.w8(SCR, 22); cpu.w32(SCR + 2, SCR + 64);
});

// Sound Manager cached volumes.
cpu1.w16(SCR + 64, 11); cpu1.w16(SCR + 66, 22); cpu1.w16(SCR + 68, 33);
call(palm1, 0xA231, (cpu) => {
  cpu.w32(SCR, SCR + 64); cpu.w32(SCR + 4, SCR + 66);
  cpu.w32(SCR + 8, SCR + 68);
});

// KeyRates.
cpu1.w16(SCR + 64, 61); cpu1.w16(SCR + 66, 7);
cpu1.w16(SCR + 68, 31); cpu1.w8(SCR + 70, 0);
call(palm1, 0xA2A4, (cpu) => {
  cpu.w8(SCR, 1); cpu.w32(SCR + 2, SCR + 64);
  cpu.w32(SCR + 6, SCR + 66); cpu.w32(SCR + 10, SCR + 68);
  cpu.w32(SCR + 14, SCR + 70);
});

// Auto-off + private-record preferences (persisted image).
call(palm1, 0xA0C0, (cpu) => cpu.w16(SCR, 300));
call(palm1, 0xA2D2, (cpu) => { cpu.w8(SCR, 41); cpu.w32(SCR + 2, 2); });
call(palm1, 0xA2D2, (cpu) => { cpu.w8(SCR, 11); cpu.w32(SCR + 2, 1); });

// Database protection count = 2.
for (let i = 0; i < 2; i++) {
  call(palm1, 0xA2EB, (cpu) => {
    cpu.w16(SCR, 0); cpu.w32(SCR + 2, db1.localId);
    cpu.w16(SCR + 6, 1 << 8);
  });
}

// Small system globals.
call(palm1, 0xA0C2, (cpu) => cpu.w32(SCR, 987654321)); // SysRandom seed
call(palm1, 0xA132, (cpu) => cpu.w8(SCR, 0)); // EvtEnableGraffiti(false)
call(palm1, 0xA3E5, (cpu) => cpu.w32(SCR, 424242)); // EvtSetNullEventTick

// Feature Manager value (imported before launch in stage 1).
call(palm1, 0xA27C, (cpu) => { // FtrSet('RSDT', 7, 0x1234ABCD)
  cpu.w32(SCR, 0x52534454); cpu.w16(SCR + 4, 7);
  cpu.w32(SCR + 6, 0x1234ABCD);
});

const resident = palm1.exportResidentState();
const sysPrefsImage = palm1.sysPrefsBytes();
check('ResidentState collects all four carry-over paths',
  resident.version === 1 &&
  resident.features && Array.isArray(resident.notifyRegs) &&
  Array.isArray(resident.openResDbs) && resident.system &&
  Array.isArray(resident.system.clipboard));
check('ResidentState holds values only (JSON round-trip is exact)',
  JSON.stringify(JSON.parse(JSON.stringify(resident))) ===
  JSON.stringify(resident));

// ---- next app: fresh instance, different LocalID, seeded ----
const cpu2 = new CPU68K();
const palm2 = new PalmOS(cpu2, resident);
const db2 = addDb(palm2, 0x2222);
palm2.setSysPrefsBytes(sysPrefsImage);
palm2.importResidentStateBeforeLaunch();
const ftrErr = call(palm2, 0xA27B, (cpu) => { // FtrGet('RSDT', 7, &v)
  cpu.w32(SCR, 0x52534454); cpu.w16(SCR + 4, 7);
  cpu.w32(SCR + 6, SCR + 64);
});
check('features import before launch from ResidentState',
  ftrErr === 0 && cpu2.r32(SCR + 64) === 0x1234ABCD,
  'err=' + ftrErr);
palm2.importResidentStateAfterLaunch();

let clipLen = 0;
const clipHandle = call(palm2, 0xA10C, (cpu) => {
  cpu.w16(SCR, 0); cpu.w32(SCR + 2, SCR + 64);
});
clipLen = cpu2.r16(SCR + 64);
const clipAddr = clipHandle ? cpu2.r32(clipHandle) : 0;
let clipGot = '';
for (let i = 0; i < clipLen; i++)
  clipGot += String.fromCharCode(cpu2.r8(clipAddr + i));
check('clipboard text carries to the next app',
  clipGot === clipText && clipLen === clipText.length, clipGot);
const clip2Handle = call(palm2, 0xA10C, (cpu) => {
  cpu.w16(SCR, 1 << 8); cpu.w32(SCR + 2, SCR + 64);
});
const clip2Addr = clip2Handle ? cpu2.r32(clip2Handle) : 0;
check('clipboard second format carries separately',
  cpu2.r16(SCR + 64) === 2 && cpu2.r8(clip2Addr) === 0xDE &&
  cpu2.r8(clip2Addr + 1) === 0xAD);

const alarmSecs = call(palm2, 0xA239, (cpu) => {
  cpu.w16(SCR, 0); cpu.w32(SCR + 2, db2.localId);
  cpu.w32(SCR + 6, SCR + 64);
});
check('alarm table carries and rebinds by DB identity',
  alarmSecs === 3900000000 && cpu2.r32(SCR + 64) === 0x12345678,
  'secs=' + alarmSecs);

check('deferred notification queue carries',
  palm2.pendingNotifications.length === 1 &&
  palm2.pendingNotifications[0].type === 0x74657374 &&
  palm2.pendingNotifications[0].bytes.length === 18);

call(palm2, 0xA3A5, (cpu) => {
  cpu.w8(SCR, 22); cpu.w32(SCR + 2, SCR + 64);
});
// ToDo 263: the system reloads the UI color table on an app
// switch, so the outgoing app's UIColorSetTableEntry change
// does NOT carry (Rally 1000's green UIFormFill).
check('UI color list does not carry (reloaded on switch)',
  cpu2.r8(SCR + 65) === 255 && cpu2.r8(SCR + 66) === 255 &&
  cpu2.r8(SCR + 67) === 255 && palm2.uiColorTableStack.length === 0);

call(palm2, 0xA232, (cpu) => {
  cpu.w32(SCR, SCR + 64); cpu.w32(SCR + 4, SCR + 66);
  cpu.w32(SCR + 8, SCR + 68);
});
check('Sound Manager cached volumes carry',
  cpu2.r16(SCR + 64) === 11 && cpu2.r16(SCR + 66) === 22 &&
  cpu2.r16(SCR + 68) === 33);

call(palm2, 0xA2A4, (cpu) => {
  cpu.w8(SCR, 0); cpu.w32(SCR + 2, SCR + 64);
  cpu.w32(SCR + 6, SCR + 66); cpu.w32(SCR + 10, SCR + 68);
  cpu.w32(SCR + 14, SCR + 70);
});
check('KeyRates carry',
  cpu2.r16(SCR + 64) === 61 && cpu2.r16(SCR + 66) === 7 &&
  cpu2.r16(SCR + 68) === 31 && cpu2.r8(SCR + 70) === 0);

check('auto-off carries and persists in the sysPrefs image',
  palm2.autoOffSecs === 300 &&
  call(palm2, 0xA2D1, (cpu) => cpu.w8(SCR, 42)) === 300 &&
  call(palm2, 0xA2D1, (cpu) => cpu.w8(SCR, 7)) === 5);
check('private-record preferences persist in the sysPrefs image',
  call(palm2, 0xA2D1, (cpu) => cpu.w8(SCR, 41)) === 2 &&
  call(palm2, 0xA2D1, (cpu) => cpu.w8(SCR, 11)) === 1 &&
  palm2.sysPrefsBytes()[15] === 2); // ToDo 379
check('database protection count carries by DB identity',
  db2.protectCount === 2, 'count=' + db2.protectCount);
check('small system globals carry',
  // ToDo 639: SysRandom(seed) reseeds and generates, so the
  // carried state is the advanced generator state, not the seed.
  palm2.randSeed === palm1.randSeed && palm2.randSeed !== 987654321 &&
  palm2.graffitiEnabled === false &&
  palm2.nullEventTick === 424242);

// Physically held hard key: state seeded, no duplicate keyDown.
palm2.seedHardKeyState([0x0204]); // vchrHard1
check('held hard-key state seeds without a second keyDown',
  call(palm2, 0xA2A2) === 0x0008 && palm2.eventQueue.length === 0,
  'bits=0x' + palm2._keyState().toString(16));

// ---- reset: fresh instance, no resident bundle ----
const cpu3 = new CPU68K();
const palm3 = new PalmOS(cpu3);
const db3 = addDb(palm3, 0x3333);
const resetClip = call(palm3, 0xA10C, (cpu) => {
  cpu.w16(SCR, 0); cpu.w32(SCR + 2, SCR + 64);
});
const resetAlarm = call(palm3, 0xA239, (cpu) => {
  cpu.w16(SCR, 0); cpu.w32(SCR + 2, db3.localId);
  cpu.w32(SCR + 6, SCR + 64);
});
check('reset clears clipboard, alarms, deferred notifications',
  resetClip === 0 && resetAlarm === 0 &&
  palm3.pendingNotifications.length === 0);
check('reset restores UI color, sound cache, KeyRates, protection',
  palm3.uiColorTable[22].join(',') === '255,255,255' &&
  palm3.sndDefVol.alarm === 64 && palm3.sndDefVol.master === 64 &&
  palm3.keyRates.initDelay === 50 && db3.protectCount === 0);

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
