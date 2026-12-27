'use strict';
// Page-faithful simulator: mirrors template.html's frame loop:
//  - fresh CPU+PalmOS per app switch, importDataDbs(seed) before launch
//  - pen edges queued, ONE applied per frame, then cpu.run(400000)
//  - appExited + launchRequest -> startApp(requested); plain exit -> Launcher
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp, parsePrc } = require('../prcloader.js');
const { saveFbPng } = require('./dump-png.js');
const D = __dirname + '/../bundleApp/';
const T = __dirname + '/../testapp/';
const systemBytes = new Uint8Array(fs.readFileSync(D + 'System.prc'));
const APP_FILES = ['../testapp/real/DiddleBug.prc', '../testapp/real/BigClock.prc', '../testapp/real/Pyramid.prc',
  'Datebook.prc', 'MemoPad.prc', 'ToDo.prc', 'AddressBook.prc', 'Snakey.prc'];
const launcherBytes = new Uint8Array(fs.readFileSync(T + '../bundleApp/Launcher.prc'));
const piledBytes = new Uint8Array(fs.readFileSync(T + 'PiledCard.prc'));
const installed = [launcherBytes, ...APP_FILES.map(f => new Uint8Array(fs.readFileSync(D + f))), piledBytes];
const byCreator = {};
for (const b of installed) {
  const cc = parsePrc(b).creator;
  byCreator[cc] = b;
  byCreator[(((cc.charCodeAt(0) << 24) | (cc.charCodeAt(1) << 16) | (cc.charCodeAt(2) << 8) | cc.charCodeAt(3)) >>> 0)] = b;
}
const PEN = 0xFF0000, BTN = 0xFF0006, FB = 0xF00000;

class Page {
  constructor(seed) { this.seed = seed || null; this.penQueue = []; this.homeQueue = []; this.frameNo = 0; }
  startApp(bytes) {
    if (this.palm) { const s = this.palm.exportDataDbs(); if (s) this.seed = s; }
    this.cpu = new CPU68K();
    this.palm = new PalmOS(this.cpu);
    if (this.seed) this.palm.importDataDbs(this.seed);
    this.info = launchApp(this.cpu, this.palm, bytes, { systemBytes, installedApps: installed });
    this.creator = this.info.prc.creator;
    this.exitHandled = false;
  }
  penWrite(down, x, y) { this.cpu.mem[PEN] = down ? 1 : 0; this.cpu.w16(PEN + 2, x); this.cpu.w16(PEN + 4, y); }
  frame() {
    if (this.penQueue.length) { const e = this.penQueue.shift(); this.penWrite(e.down, e.x, e.y); }
    if (this.homeQueue.length) this.cpu.mem[BTN] = this.homeQueue.shift();
    if (!this.cpu.halted) { try { this.cpu.run(400000); } catch (e) { /* page logs and continues */ } }
    if (this.palm && this.palm.appExited && !this.exitHandled) {
      this.exitHandled = true;
      const req = this.palm.launchRequest;
      const cur = this.creator;
      if (req && byCreator[req.creator]) this.startApp(byCreator[req.creator]);
      else if (cur !== 'NLCH') this.startApp(launcherBytes);
    }
    this.frameNo++;
  }
  frames(n) { for (let i = 0; i < n; i++) this.frame(); }
  tap(x, y, downFrames = 3, settleFrames = 30) {
    this.penQueue.push({ down: true, x, y });
    this.frames(downFrames);
    this.penQueue.push({ down: false, x, y });
    this.frames(settleFrames);
  }
  fbHash() { let h = 0; const m = this.cpu.mem; for (let i = 0; i < 3200; i++) h = (h * 31 + m[FB + i]) | 0; return h; }
  framesUntilStable(max, quiet = 40) {
    let last = this.fbHash(), q = 0;
    for (let i = 0; i < max; i++) {
      this.frame();
      const h = this.fbHash();
      if (h === last) { if (++q >= quiet) return i; } else { q = 0; last = h; }
    }
    return max;
  }
  dump(file) { saveFbPng(this.cpu, file, 3); }
}

async function scenario(name, seed, opts = {}) {
  const page = new Page(seed);
  page.startApp(launcherBytes);
  page.framesUntilStable(300);
  // Launcher rows: 9 built-ins (rows 0..8), PiledCard row 9 -> y = 20 + 9*12 + 6 = 134
  page.dump(`/tmp/sim-${name}-launcher.png`);
  page.tap(40, 134, 3, 10);
  console.log(`[${name}] post-tap: creator=${page.creator} exited=${page.palm.appExited} req=${page.palm.launchRequest ? page.palm.launchRequest.creator : 'none'} err=${page.cpu.error || 'none'}`);
  page.framesUntilStable(400);
  const inGame = page.creator === 'PILD';
  console.log(`[${name}] after launcher tap: creator=${page.creator} form=${page.palm.activeForm && page.palm.activeForm.id} err=${page.cpu.error || 'none'} unimpl=${page.palm.trapLog.length}`);
  page.dump(`/tmp/sim-${name}-boot.png`);
  if (!inGame) return page;
  page.tap(138, 122, 3, 5); // DEAL
  // dump mid-animation frames
  for (let i = 0; i < 12; i++) { page.frames(5); page.dump(`/tmp/sim-${name}-anim${i}.png`); }
  page.framesUntilStable(900);
  console.log(`[${name}] after DEAL: form=${page.palm.activeForm && page.palm.activeForm.id} err=${page.cpu.error || 'none'} unimpl=${page.palm.trapLog.map(t => trapName(t.trap)).join(',')} halted=${page.cpu.halted}`);
  page.dump(`/tmp/sim-${name}-dealt.png`);
  return page;
}

(async () => {
  const which = process.argv[2] || 'fresh';
  if (which === 'fresh') await scenario('fresh', null);
  else if (which === 'prefs-session') {
    // generate a prefs blob from a bulk-harness session: deal, pile, quit
    const seed = JSON.parse(fs.readFileSync('/tmp/seed-session.json', 'utf8'));
    await scenario('prefs', seed);
  } else if (which.startsWith('prefs-')) {
    const kind = which.slice(6);
    let bytes;
    if (kind === 'ff') bytes = new Uint8Array(144).fill(0xFF);
    else if (kind === 'zero') bytes = new Uint8Array(144).fill(0);
    else if (kind === 'trunc32') bytes = new Uint8Array(32).fill(0);
    else if (kind === 'rand') { bytes = new Uint8Array(144); for (let i = 0; i < 144; i++) bytes[i] = (i * 37 + 11) & 0xFF; }
    const b64 = Buffer.from(bytes).toString('base64');
    const seed = { v: 1, dbs: [], prefs: { '1346980932/0': { version: 2, data: b64 } } };
    await scenario('prefs-' + kind, seed);
  }
})();
