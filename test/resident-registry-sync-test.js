'use strict';
/*
 * Plan C stage 4 (ToDo 168): resident registry prerequisites for
 * a persistent PalmOS.
 *
 * Pinned here:
 *   - DmNextOpenResDatabase enumRef tokens carry a resident
 *     owner record and do not count as opens
 *   - SysSetTrapAddress records the patch owner/installer and
 *     copies a code-segment body to resident storage (ToDo 218;
 *     the owner drives DB-deletion cleanup)
 *   - AlmSetAlarm stores the owner DB identity on the entry
 *   - deleting a database drops its notification registrations,
 *     alarms, owned trap patches, enumRef, _savedA5 and resCache
 *   - syncInstalledDatabases removes managed records absent
 *     from the host installed list, defers open ones, and is
 *     wired into registerDeviceDatabases
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, parsePrc, registerDeviceDatabases } =
  require('../prcloader.js');

const ROOT = path.join(__dirname, '..');
const SYS = fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc'));
const MEMO = fs.readFileSync(path.join(ROOT, 'bundleApp/MemoPad.prc'));
const DA = fs.readFileSync(path.join(ROOT, 'bundleApp/DALauncher.prc'));
let failures = 0;
const check = (name, cond, extra) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
};
const SCR = 0x60000;
function call(palm, trap, setup) {
  const cpu = palm.cpu;
  cpu.a[7] = SCR;
  for (let i = 0; i < 32; i++) cpu.w8(SCR + i, 0);
  if (setup) setup(cpu);
  palm.traps[trap](palm);
  return cpu.d[0] >>> 0;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, MEMO, {
  systemBytes: SYS, installedApps: [MEMO, DA], embeddedApps: [MEMO],
});
const daDb = palm.databases.find(d => d.name === 'DA Launcher');
const memoDb = palm.appDb;
check('installed databases are registry-managed',
  daDb._installedManaged === true && memoDb._installedManaged === true);

// ---- enumRef token ownership ----
const openBefore = palm.databases.map(d => d.openCount).join(',');
const firstRef = call(palm, 0xA063, (c) => c.w32(SCR, 0));
const firstDb = palm.openDbs.get(firstRef);
check('DmNextOpenResDatabase token is resident-owned, not an open',
  firstRef !== 0 && firstDb && firstDb.enumRef === firstRef &&
  palm.openDbOwners.get(firstRef).ownerKind === 'resident' &&
  palm.openDbOwners.get(firstRef).provenance === 'db-enum-ref' &&
  palm.databases.map(d => d.openCount).join(',') === openBefore);
const daEnumRef = palm._enumRefForDb(daDb);
check('enumRef is stable per database',
  palm._enumRefForDb(daDb) === daEnumRef && daDb.openCount === 0);

// ---- trap patch owner + alarm identity via the traps ----
call(palm, 0xA092, (c) => { // SysSetTrapAddress($A000, proc)
  c.w16(SCR, 0xA000); c.w32(SCR + 2, 0x100000);
});
check('SysSetTrapAddress records the code owner and resident copy',
  palm._trapPatchOwners.get(0xA000).ownerDb.name === memoDb.name &&
  palm._trapPatchOwners.get(0xA000).installerDb.name === memoDb.name &&
  palm._trapPatchOwners.get(0xA000).sessionId === palm.sessionId &&
  palm._trapPatchOwners.get(0xA000).source.kind === 'code' &&
  palm._trapOverrides.get(0xA000) !== 0x100000);
palm._trapOverrides.set(0xA001, 0x100100);
palm._trapPatchOwners.set(0xA001, {
  ownerDb: palm._dbIdentity(daDb), sessionId: palm.sessionId,
});
call(palm, 0xA238, (c) => { // AlmSetAlarm(0, daId, ref, secs, quiet)
  c.w16(SCR, 0); c.w32(SCR + 2, daDb.localId);
  c.w32(SCR + 6, 42); c.w32(SCR + 10, 2000000000);
});
const alarm = [...palm.alarms.values()][0];
check('AlmSetAlarm stores the owner DB identity',
  alarm && alarm.dbName === 'DA Launcher' && alarm.ref === 42);
palm.notifyRegs.push({
  cardNo: 0, dbID: daDb.localId >>> 0, type: 0x6D636262, cb: 0,
  prio: 0, userData: 0,
  dbName: daDb.name, dbType: daDb.type, dbCreator: daDb.creator,
});
const globals = palm.heap.alloc(32, {
  ownerKind: 'resident', ownerDb: palm._dbIdentity(daDb),
  provenance: 'resident-globals',
});
daDb._savedA5 = globals;
const resCopy = palm._newHandleBlock(24, true,
  palm._storageTags(daDb, 'resource-copy'));
daDb.resCache.set('tFRM/1200', resCopy.cell);
palm._resCells.add(resCopy.cell);

// ---- installed-registry sync removes DA and its resident refs ----
const delsBefore = palm.deletedDatabases.length;
const sync1 = palm.syncInstalledDatabases([parsePrc(new Uint8Array(MEMO))]);
check('sync removes the uninstalled managed database',
  sync1.removed.length === 1 &&
  sync1.removed[0].name === 'DA Launcher' &&
  sync1.deferred.length === 0 &&
  !palm.databases.includes(daDb));
check('deletion drops notify/alarm/patch/enumRef/cache references',
  palm.notifyRegs.length === 0 && palm.alarms.size === 0 &&
  !palm._trapOverrides.has(0xA001) &&
  palm._trapOverrides.has(0xA000) &&
  !palm.openDbs.has(daEnumRef) &&
  !palm.openDbOwners.has(daEnumRef) &&
  daDb.enumRef === 0 && daDb._savedA5 === 0 &&
  daDb.resCache.size === 0 && !palm._resCells.has(resCopy.cell) &&
  palm.heap.tagsOf(resCopy.addr) === null);
check('registry sync does not record a host deletion',
  palm.deletedDatabases.length === delsBefore);

// ---- open managed database defers, then removes after close ----
const daDb2 = palm.registerInstalledDb(
  require('../prcloader.js').parseDbImage(new Uint8Array(DA)), false);
const openRef = palm._openDb(daDb2, { provenance: 'dm-open-ref' });
const sync2 = palm.syncInstalledDatabases([parsePrc(new Uint8Array(MEMO))]);
check('open managed database defers removal',
  sync2.removed.length === 0 && sync2.deferred.length === 1 &&
  palm.databases.includes(daDb2));
palm._forgetOpenRef(openRef);
daDb2.openCount--;
palm.heap.free(openRef);
registerDeviceDatabases(palm, { installedApps: [MEMO] }, []);
check('registerDeviceDatabases syncs the installed registry',
  !palm.databases.includes(daDb2) &&
  palm.databases.includes(memoDb) &&
  palm.databases.some(d => d.name === 'System'));

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
