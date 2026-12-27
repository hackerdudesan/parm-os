'use strict';
/*
 * PARM OS 3.5 - real-app runner (phase 2-6).
 * Usage: node test/real-run.js <file.prc> [maxSteps] [shotName]
 * Launches a real third-party PRC, runs it for up to maxSteps CPU steps,
 * then reports how far it got: exit/fault state, trap usage, the
 * unimplemented-trap log, and a framebuffer screenshot.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { saveFbPng } = require('./dump-png.js');

const file = process.argv[2];
if (!file) { console.error('usage: node test/real-run.js <file.prc> [maxSteps] [shotName] [stroke]'); process.exit(2); }
const maxSteps = parseInt(process.argv[3] || '30000000', 10);
const shotName = process.argv[4] || 'real-app';
const doStroke = process.argv[5] === 'stroke';

const bytes = fs.readFileSync(file);
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const { prc, warnings } = launchApp(cpu, palm, bytes);
console.log(`app: ${prc.name} type=${prc.type} creator=${prc.creator} resources=${prc.resources.length}`);
for (const w of warnings) console.log('warning:', w);

let steps = 0, fault = null;
const runSteps = (n) => {
  let i = 0;
  while (i < n && !cpu.halted && !palm.appExited) {
    try { cpu.step(); } catch (e) { fault = e; return false; }
    i++; steps++;
  }
  return !fault;
};
runSteps(maxSteps);
if (doStroke && !fault && !palm.appExited) {
  // Drive the memory-mapped pen registers: a rectangle stroke on the
  // canvas, sampled by the OS layer's EvtGetEvent pen tracking.
  const PEN = 0xFF0000;
  const setPen = (x, y, down) => { cpu.mem[PEN] = down ? 1 : 0; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); };
  const path = [];
  for (let x = 30; x <= 110; x += 8) path.push([x, 50]);
  for (let y = 50; y <= 110; y += 8) path.push([110, y]);
  for (let x = 110; x >= 30; x -= 8) path.push([x, 110]);
  for (let y = 110; y >= 50; y -= 8) path.push([30, y]);
  setPen(30, 50, true);
  runSteps(30000);
  for (const [x, y] of path) { setPen(x, y, true); if (!runSteps(30000)) break; }
  setPen(30, 50, false);
  runSteps(2000000);
  console.log('stroke injected: rectangle (30,50)-(110,110)');
}
console.log(`steps: ${steps}`);
if (palm.appExited) console.log(`EXITED cleanly, code=${palm.exitCode}`);
else if (fault) console.log(`FAULT: ${fault.message} (pc=${cpu.pc.toString(16)})`);
else if (cpu.halted) console.log(`HALTED (pc=${cpu.pc.toString(16)})`);
else console.log(`still running after ${maxSteps} steps (pc=${cpu.pc.toString(16)}) — likely in its event loop`);

const counts = [...palm.callCounts.entries()].sort((a, b) => b[1] - a[1]);
console.log('traps called:', counts.map(([w, n]) => `${trapName(w)}×${n}`).join(', ') || '(none)');
const un = new Map();
for (const t of palm.trapLog) un.set(t.trap, t.name);
console.log('unimplemented traps:', [...un.entries()].map(([w, n]) => `${n}(${w.toString(16)})`).join(', ') || '(none)');
console.log('last event:', palm.lastEventName || '(none)');
if (palm.lastAlert !== null && palm.lastAlert !== undefined) console.log('FrmAlert shown, id =', palm.lastAlert);
if (palm.lastError) console.log('ErrDisplay:', JSON.stringify(palm.lastError));

let px = 0;
for (let i = 0; i < 3200; i++) { let b = cpu.mem[0xF00000 + i]; while (b) { px += b & 1; b >>= 1; } }
console.log('framebuffer pixels set:', px);
saveFbPng(cpu, __dirname + '/shots/' + shotName + '.png', 2);
console.log('screenshot: test/shots/' + shotName + '.png');
