'use strict';
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const D = __dirname + '/../bundleApp/';
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
launchApp(cpu, palm, new Uint8Array(fs.readFileSync(D + 'Datebook.prc')), { systemBytes: new Uint8Array(fs.readFileSync(D + 'System.prc')) });
function run(n) { for (let i = 0; i < n && !cpu.error; i++) cpu.step(); }
run(3000000);
const interesting = [0xA07C, 0xA047, 0xA046, 0xA041, 0xA075, 0xA03F, 0xA045, 0xA071, 0xA06C, 0xA06D];
console.log('boot call counts:', JSON.stringify(Object.fromEntries(interesting.filter(k => palm.callCounts.get(k)).map(k => [trapName(k), palm.callCounts.get(k)]))));
console.log('trapLog (unimplemented at boot):', JSON.stringify(palm.trapLog.map(t => t.name)));
const db = palm.databases.find(d => d.name === 'DatebookDB');
console.log('DatebookDB records:', db ? db.records.length : 'none', '| appInfoCell:', db && db.appInfoCell);
