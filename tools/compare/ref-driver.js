'use strict';
// Reference side of the compare harness: CloudpilotEmu (the official-
// behaviour emulator) running headless in Node via the
// cloudpilot-emu-embedded npm package.
//
// *** GPL NOTE *** cloudpilot-emu-embedded is GPL-3.0. It is used ONLY
// as a development tool inside this folder; it is never bundled into,
// linked from, or redistributed with the Parm OS artifact. See
// README.md.
//
// The Node shims below (jsdom globals, @napi-rs/canvas ImageData, a
// file:// fetch patch for the WASM) are the setup proven in the
// 2026-11-30 feasibility spike. Frame capture, pen/key injection and
// deterministic stepping use the emulator's internal bindings
// (emu.cloudpilot), which are not in the published .d.ts; the package
// version is therefore pinned exactly in package.json.

const fs = require('fs');
const path = require('path');
const { grayHash, inkCount } = require('./png.js');

const DIST_DIR = path.join(__dirname, 'node_modules', 'cloudpilot-emu-embedded', 'dist');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// The WASM is loaded through fetch() with a file:// URL; serve it from
// the filesystem. Must be installed before the package is required.
const realFetch = global.fetch;
global.fetch = async (url, opts) => {
  const u = String(url && url.url ? url.url : url);
  if (u.startsWith('file://')) {
    const p = decodeURIComponent(u.replace('file://', ''));
    const data = await fs.promises.readFile(p);
    return new Response(data, {
      status: 200,
      headers: { 'Content-Type': p.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' },
    });
  }
  return realFetch(url, opts);
};

async function createEmulator() {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM(
    '<!DOCTYPE html><html><head></head><body><script src="cloudpilot-emu.js"></script></body></html>',
    { url: 'file://' + DIST_DIR + '/index.html', pretendToBeVisual: true });
  const w = dom.window;
  global.self = global.window = w;
  global.document = w.document;
  for (const k of ['navigator', 'location', 'HTMLElement', 'HTMLCanvasElement', 'HTMLImageElement',
    'Image', 'CustomEvent', 'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'Blob',
    'FileReader', 'XMLHttpRequest']) {
    if (typeof global[k] === 'undefined' && typeof w[k] !== 'undefined') global[k] = w[k];
  }
  global.ImageData = require('@napi-rs/canvas').ImageData;
  global.devicePixelRatio = w.devicePixelRatio || 1;
  global.innerWidth = 1024;
  global.innerHeight = 768;
  global.requestAnimationFrame = w.requestAnimationFrame.bind(w);
  global.cancelAnimationFrame = w.cancelAnimationFrame.bind(w);
  const cp = require('cloudpilot-emu-embedded');
  const emu = await cp.createEmulator({
    cloudpilotModuleUrl: 'file://' + path.join(DIST_DIR, 'cloudpilot_web.wasm'),
  });
  return { emu, cp };
}

// First-boot Setup breakthrough tap sequence for Palm Vx + the OS 3.5
// ROM in testapp/real, measured in the feasibility spike: two
// tap-anywhere instruction screens, the three digitizer calibration
// targets (the third target is at (80,61), NOT the screen centre),
// then Next on the remaining setup pages and Done on the last one.
const SETUP_TAPS = [
  ['setup: tap anywhere (1)', 80, 80],
  ['setup: tap anywhere (2)', 80, 80],
  ['calibration target 1 (top-left)', 8, 8],
  ['calibration target 2 (bottom-right)', 152, 152],
  ['calibration target 3 (centre-ish)', 80, 61],
  ['setup page: Next', 66, 152],
  ['setup page: Next', 66, 152],
  ['setup page: Next', 66, 152],
  ['setup last page: Done', 66, 152],
];

// Expand a raw Cloudpilot frame ({bpp, bytesPerLine, lines, lineWidth,
// buffer}) to 160x160 8-bit grayscale, matching the Parm side's
// normalization. Grayscale devices report bpp 1/2/4/8 with pixels packed
// MSB-first like Palm bitmaps (value 0 -> 255 white, max -> 0 black).
// Color devices (e.g. PalmIIIc) instead report bpp 24: the host frame
// is RGBA, 4 bytes per pixel (bytesPerLine = lineWidth * 4), and the
// guest's 8bpp palette has already been expanded to RGB. Convert with
// the same luminance weights parm-driver.js applies to Parm's palette.
// (ToDo 188: without this branch the packed-pixel math below silently
// mapped every color pixel to white, so color frames looked blank.)
function frameToGray(frame) {
  const { bpp, bytesPerLine, lines, lineWidth, buffer } = frame;
  const out = Buffer.alloc(lineWidth * lines);
  if (bpp === 24) {
    for (let y = 0; y < lines; y++) {
      for (let x = 0; x < lineWidth; x++) {
        const o = y * bytesPerLine + x * 4;
        out[y * lineWidth + x] =
          Math.round(0.299 * buffer[o] + 0.587 * buffer[o + 1] + 0.114 * buffer[o + 2]);
      }
    }
    return out;
  }
  if (![1, 2, 4, 8].includes(bpp)) {
    throw new Error('reference emulator: unsupported frame bpp ' + bpp);
  }
  const maxv = (1 << bpp) - 1;
  const ppb = 8 / bpp;
  for (let y = 0; y < lines; y++) {
    for (let x = 0; x < lineWidth; x++) {
      let v;
      if (bpp === 8) v = buffer[y * bytesPerLine + x];
      else if (bpp === 1) v = (buffer[y * bytesPerLine + (x >> 3)] >> (7 - (x & 7))) & 1;
      else {
        const byte = buffer[y * bytesPerLine + ((x * bpp) >> 3)];
        v = (byte >> (8 - bpp - (x % ppb) * bpp)) & maxv;
      }
      out[y * lineWidth + x] = 255 - Math.round((v / maxv) * 255);
    }
  }
  return out;
}

// Guest-equivalent screen depth for comparison with the Parm side:
// a 24bpp host RGBA frame is the expansion of the guest's 8bpp color
// palette, so it counts as depth 8 (the raw frameBpp is reported
// alongside it). Grayscale frame depths pass through unchanged.
function guestDepth(frameBpp) {
  return frameBpp === 24 ? 8 : frameBpp;
}

class RefDriver {
  constructor() {
    this.emu = null;
    this.cp = null;
    this.raw = null;      // internal bindings (emu.cloudpilot)
    this.setupLog = [];   // per-tap breakthrough record for the report
    this.notes = [];
  }

  async boot(romBytes, deviceName) {
    const { emu, cp } = await createEmulator();
    this.emu = emu;
    this.cp = cp;
    this.raw = emu.cloudpilot;
    // Resolve the CLI device name ("PalmVx") to a DeviceId enum value,
    // matching either the enum key ("palmVx") or its value ("PalmVx").
    let deviceId;
    for (const k of Object.keys(cp.DeviceId)) {
      if (k === deviceName || cp.DeviceId[k] === deviceName ||
          k.toLowerCase() === String(deviceName).toLowerCase()) { deviceId = cp.DeviceId[k]; break; }
    }
    if (deviceId === undefined) throw new Error('unknown device: ' + deviceName);
    await emu.loadRom(new Uint8Array(romBytes), undefined, deviceId);
    emu.setSpeed(4);
    await emu.resume();
    const t0 = Date.now();
    while (!this.raw.isUiInitialized()) {
      if (Date.now() - t0 > 60000) throw new Error('reference emulator: UI did not initialize within 60s');
      await sleep(100);
    }
    await this.waitStable(20000);
  }

  // Replay the first-boot Setup wizard, watching the frame after every
  // tap. A fresh ROM image always boots into Setup; if a tap produces
  // no frame change at all, that is recorded (it can mean the wizard
  // was not where the sequence expected it to be).
  async breakthroughSetup() {
    const boot = this.grabFrame();
    this.setupLog.push({ step: 'boot frame', hash: boot.hash, ink: boot.ink, depth: boot.depth });
    for (const [name, x, y] of SETUP_TAPS) {
      const before = this.grabFrame().hash;
      await this.tap(x, y);
      const st = await this.waitStable(8000);
      const after = this.grabFrame();
      this.setupLog.push({
        step: name, tap: [x, y], changed: after.hash !== before,
        stable: st.stable, hash: after.hash, ink: after.ink,
      });
    }
    const end = this.grabFrame();
    this.setupLog.push({ step: 'post-setup frame (launcher expected)', hash: end.hash, ink: end.ink, depth: end.depth });
    if (this.setupLog.some(s => s.changed === false)) {
      this.notes.push('setup breakthrough: at least one tap produced no frame change; ' +
        'the post-setup frame is saved in the report directory for eyeball verification');
    }
  }

  // Pause this emulator before replacing it: a leaked running
  // instance at speed 4 starves the next boot's UI init
  // (2026-12-25 fresh-reference reboots timed out at 60s).
  async stop() {
    try { if (this.emu) await this.emu.pause(); } catch (_) {}
  }

  async launch(prcBytes) {
    await this.emu.installAndLaunchDatabase(new Uint8Array(prcBytes));
  }

  // Install without launching: same-Creator data databases that
  // must accompany an app (user instruction 2026-12-25), and
  // DA Launcher + DA pairs launched through the launcher UI.
  async install(prcBytes) {
    await this.emu.installDatabase(new Uint8Array(prcBytes));
  }

  // Launch an already-installed database by name: re-installing
  // the same database fails ("failed to install database"), so
  // repeat launches (DA Launcher, Memo Pad, same-name variants)
  // go through here.
  async launchByName(name) {
    await this.emu.launchByName(name);
  }

  grabFrame() {
    const frame = this.raw.getFrame();
    const gray = frameToGray(frame);
    return { gray, depth: guestDepth(frame.bpp), frameBpp: frame.bpp,
      hash: grayHash(gray), ink: inkCount(gray) };
  }

  // Poll the normalized frame hash; stable after 3 consecutive equal
  // polls. On timeout returns stable=false (dynamic screen).
  async waitStable(timeoutMs = 10000) {
    const t0 = Date.now();
    let last = null, same = 0;
    while (Date.now() - t0 < timeoutMs) {
      const h = this.grabFrame().hash;
      if (h === last) { if (++same >= 3) return { stable: true, hash: h }; }
      else { same = 0; last = h; }
      await sleep(150);
    }
    return { stable: false, hash: last };
  }

  async tap(x, y) {
    this.raw.queuePenMove(x, y);
    await sleep(250);
    this.raw.queuePenUp();
    await sleep(250);
  }

  async button(name, holdMs = 150) {
    const b = this.cp.Button[name];
    if (b === undefined) {
      this.notes.push(`button "${name}" is unknown to the reference emulator (skipped)`);
      return;
    }
    this.emu.buttonDown(b);
    await sleep(holdMs);
    this.emu.buttonUp(b);
    await sleep(200);
  }

  async key(code) {
    this.raw.queueKeyboardEvent(code);
    await sleep(300);
  }

  async waitMs(ms) { await sleep(ms); }

  status() {
    let suspended = null, powerOff = null;
    try { suspended = !!this.raw.isSuspended(); } catch (_) {}
    try { powerOff = !!this.raw.isPowerOff(); } catch (_) {}
    const frameBpp = this.raw.getFrame().bpp;
    return { depth: guestDepth(frameBpp), frameBpp, suspended, powerOff };
  }
}

module.exports = { RefDriver, frameToGray, guestDepth };
