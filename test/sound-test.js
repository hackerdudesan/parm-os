'use strict';
/*
 * ToDo 78: sound output. Parm's Sound Manager traps used to succeed
 * silently; now they hand every audible event to the host page's
 * audio hook (PalmOS.onSound), which the page wires to WebAudio
 * (template.html palmSound). This suite pins the OS half with a
 * synthetic probe (testapp/sndtest.asm) and a stubbed hook:
 *
 *   - SndDoCmd sndCmdFreqDurationAmp (documented: param1 = Hz,
 *     param2 = ms, param3 = amplitude [0, sndMaxAmp = 64]) emits
 *     exactly one {kind:'tone'} event with those parameters, blocks
 *     for the duration (the documented synchronous behaviour the
 *     timed wait models) and returns errNone -- the timed-wait
 *     re-dispatch must NOT emit a second event.
 *   - Amplitude 0 emits nothing and returns at once (documented).
 *   - sndCmdFrqOn emits the same tone event but returns immediately;
 *     sndCmdNoteOn emits {kind:'note'} (MIDI key / ms / velocity);
 *     sndCmdQuiet emits {kind:'quiet'}.
 *   - SndPlaySystemSound emits {kind:'sys', id} with the documented
 *     System Beeps id (sndAlarm = 5, sndClick = 7), read from the
 *     HIGH byte of the argument word (the UInt8 convention).
 *   - With no hook installed (onSound === null, the headless
 *     default) the same probe still completes with no errors:
 *     sound is an output sink, never a failure source.
 *   - The built page wires the hook (palm.onSound = palmSound) and
 *     carries the WebAudio player with its autoplay-policy guard.
 *
 * Documented prototypes (Palm OS Programmer's API Reference,
 * Sound Manager chapter):
 *   Err  SndDoCmd (void *channelP, SndCommandPtr commandP,
 *                  Boolean noWait)
 *   void SndPlaySystemSound (SndSysBeepType beepID)
 *   typedef struct SndCommandType {
 *     SndCmdIDType cmd; UInt8 reserved; Int32 param1;
 *     UInt16 param2; UInt16 param3;
 *   } SndCommandType;
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');

let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }
const hex = (v) => '0x' + (v >>> 0).toString(16).padStart(8, '0');

function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  let vnow = 0;
  palm.nowFn = () => vnow;
  const run = (n) => {
    let i = 0;
    while (i < n && !cpu.halted && !palm.appExited && !cpu.error) {
      try { cpu.step(); } catch (e) { cpu.error = e.message; break; }
      i++;
      if ((i & 8191) === 0) vnow += 5;
    }
    return i;
  };
  return { cpu, palm, run };
}

function probePrc() {
  const src = fs.readFileSync(path.join(__dirname, '../testapp/sndtest.asm'), 'utf8');
  const { bytes, symbols } = assembleWithSymbols(src);
  check('probe PilotMain assembles at the load base', symbols.get('PilotMain') === APP_BASE);
  return wrapPrc('SndTest', 'SNDT', [
    { type: 'code', id: 0, data: new Uint8Array(8) },
    { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
  ]);
}

// ---------- 1. With the hook stubbed: exact event sequence ----------
{
  const { cpu, palm, run } = boot();
  const events = [];
  palm.onSound = (ev) => events.push(Object.assign({}, ev));
  launchApp(cpu, palm, probePrc());
  run(3000000);
  check('probe completed (SNOK magic)', cpu.r32(0x52100) === 0x534E4F4B, 'magic=' + hex(cpu.r32(0x52100)));
  check('all 7 probe calls returned', cpu.r16(0x52040) === 7, 'counter=' + cpu.r16(0x52040));
  let errs = [];
  for (let i = 0; i < 7; i++) errs.push(cpu.r16(0x52000 + 2 * i));
  check('every SndDoCmd returned errNone', errs.every(e => e === 0), 'errs=' + errs.join(','));
  check('no CPU error', !cpu.error, cpu.error || '');
  check('probe logged no errors', palm.errorLog.length === 0, JSON.stringify(palm.errorLog));
  const want = [
    { kind: 'tone', freq: 1000, durMs: 120, amp: 32, gain: 1 },
    { kind: 'tone', freq: 440, durMs: 80, amp: 64, gain: 1 },
    { kind: 'note', note: 69, durMs: 200, vel: 100, gain: 1 },
    { kind: 'quiet', gain: 1 },
    { kind: 'sys', id: 5, gain: 1 },
    { kind: 'sys', id: 7, gain: 1 },
  ];
  check('hook received exactly the documented events, in order, once each',
    JSON.stringify(events) === JSON.stringify(want), JSON.stringify(events));
}

// ---------- 2. No hook installed: silent success ----------
{
  const { cpu, palm, run } = boot();
  check('onSound defaults to null (silent host)', palm.onSound === null);
  launchApp(cpu, palm, probePrc());
  run(3000000);
  check('no-hook probe completed (SNOK magic)', cpu.r32(0x52100) === 0x534E4F4B, 'magic=' + hex(cpu.r32(0x52100)));
  check('no-hook: all 7 calls returned, no errors logged',
    cpu.r16(0x52040) === 7 && palm.errorLog.length === 0 && !cpu.error,
    'counter=' + cpu.r16(0x52040) + ' errlog=' + palm.errorLog.length + ' cpuErr=' + (cpu.error || ''));
}

// ---------- 3. The built page wires the hook to WebAudio ----------
{
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  check('page wires palm.onSound in startApp', html.includes('palm.onSound = palmSound'));
  check('page player uses WebAudio with the autoplay guard',
    html.includes('window.AudioContext || window.webkitAudioContext') &&
    html.includes("audioCtx.state === 'suspended'") &&
    html.includes("addEventListener('pointerdown'"));
  check('page maps all seven system sounds to patterns',
    [1, 2, 3, 4, 5, 6, 7].every(id => new RegExp('^\\s*' + id + ': \\[\\[', 'm').test(html)));
  check('tone gain follows the documented amplitude scale (sndMaxAmp = 64)',
    html.includes('ev.amp / 64'));
  // ToDo 96 (§4-177): the click-prevention end ramp is proportional
  // to the tone (25%, capped at 10 ms). A fixed 10 ms ramp left a
  // 10 ms tone with 1 ms at full level (measured envelope energy
  // 40% of a rectangular envelope; 56% at 15 ms) and made rapid
  // short beeps faint to inaudible; the proportional curve restores
  // ~83% and is unchanged for tones of 40 ms or longer.
  check('end ramp is proportional to the tone, not a fixed 10 ms (ToDo 96)',
    html.includes('durMs * 0.25') && !html.includes('durMs - 10'));
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
