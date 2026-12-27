'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 244: $A462 SndPlayResource was unimplemented; PipeFrenzy
 * hit it 156 times in the §4-345 focus-32 monkey run
 * (internal 265).
 *
 * Documented prototype (Palm OS Programmer's API Reference,
 * Sound Manager chapter, Sampled Sound Functions; declared in
 * SoundMgr.h, sysTrapSndPlayResource 0xA462 in CoreTraps.h of
 * the Palm OS 5 SDK -- the Sound Stream Feature Set, absent
 * from the 3.5 SDK):
 *   Err SndPlayResource(SndPtr soundP, Int32 volume, UInt32 flags)
 * soundP points at formatted sound data including its header;
 * currently only WAVE data is recognized and soundP must point
 * at the "RIFF" ID. Supported WAVE parameters: uncompressed
 * PCM or IMA 4-bit ADPCM (WAVE format 0x11), one or two
 * channels, all normal sampling rates. volume is an amplitude
 * scalar in [0, 32k] with 1024 = unity gain (0 dB), or one of
 * the preference cookies sndSystemVolume (-1), sndGameVolume
 * (-2), sndAlarmVolume (-3). flags is sndFlagSync (0, wait
 * until all sound data has been fed to the DAC) or
 * sndFlagAsync (1, return immediately). Returns errNone, or
 * sndErrBadParam (0x0801, the resource contains no data),
 * sndErrFormat (0x0807, unsupported format), sndErrMemory
 * (0x0803). Playback cannot be interrupted once initiated.
 *
 * Parm decodes the WAVE data (PCM 8/16-bit, IMA ADPCM) at call
 * time and hands the samples to the host audio hook as one
 * {kind:'sample', rate, channels, gain, samples} event, the
 * same onSound path SndDoCmd / SndPlaySmf use (ToDo 78/190);
 * sndFlagSync blocks in a timed wait for the sound's duration
 * (capped at 5 s of wall time, like the other sound waits).
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const near = (a, b) => Math.abs(a - b) < 1e-6;

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const SP = 0x8000, WAV = 0x9000;
cpu.a[7] = SP;
cpu.pc = 0x10000;
const events = [];
palm.onSound = (ev) => events.push(ev);

check('SndPlayResource trap is implemented',
  typeof palm.traps[0xA462] === 'function');
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);

// Build a WAVE file in guest memory at WAV. opts: format,
// channels, rate, bits, blockAlign, samplesPerBlock (ADPCM),
// data (byte array), riffSize override, omitData, omitFmt.
function putWav({ format = 1, channels = 1, rate = 8000, bits = 8,
                  blockAlign = 0, samplesPerBlock = 0, data = [],
                  riffSize = null, omitData = false, omitFmt = false,
                  dataSize = null } = {}) {
  const ba = blockAlign || channels * Math.max(1, bits >> 3);
  const fmtBody = [];
  const le16 = (v) => fmtBody.push(v & 0xFF, (v >> 8) & 0xFF);
  const le32 = (v) => { le16(v & 0xFFFF); le16((v >>> 16) & 0xFFFF); };
  le16(format); le16(channels); le32(rate); le32(rate * ba);
  le16(ba); le16(bits);
  if (format === 0x11) { le16(2); le16(samplesPerBlock); } // cbSize + samples/block
  const chunks = [];
  const tag = (s) => { for (const c of s) chunks.push(c.charCodeAt(0)); };
  const c16 = (v) => chunks.push(v & 0xFF, (v >> 8) & 0xFF);
  const c32 = (v) => { c16(v & 0xFFFF); c16((v >>> 16) & 0xFFFF); };
  if (!omitFmt) {
    tag('fmt '); c32(fmtBody.length); chunks.push(...fmtBody);
    if (fmtBody.length & 1) chunks.push(0);
  }
  if (!omitData) {
    tag('data'); c32(dataSize === null ? data.length : dataSize);
    chunks.push(...data);
    if (data.length & 1) chunks.push(0);
  }
  const riff = [];
  const rtag = (s) => { for (const c of s) riff.push(c.charCodeAt(0)); };
  rtag('RIFF');
  const rs = riffSize === null ? 4 + chunks.length : riffSize;
  riff.push(rs & 0xFF, (rs >> 8) & 0xFF, (rs >> 16) & 0xFF, (rs >>> 24) & 0xFF);
  rtag('WAVE');
  const bytes = riff.concat(chunks);
  for (let i = 0; i < 0x4000; i++) cpu.w8(WAV + i, 0);
  bytes.forEach((b, i) => cpu.w8(WAV + i, b));
  return WAV;
}
function call(soundP, volume, flags) {
  cpu.w32(SP, soundP); cpu.w32(SP + 4, volume); cpu.w32(SP + 8, flags);
  cpu.d[0] = 0xDEAD;
  if (typeof palm.traps[0xA462] === 'function') palm.traps[0xA462](palm);
  return cpu.d[0] & 0xFFFF;
}
const BAD_PARAM = 0x0801, FORMAT = 0x0807;

// PCM 8-bit mono, async, unity gain.
putWav({ data: [0, 128, 255, 64] });
events.length = 0;
check('PCM8 async returns errNone', call(WAV, 1024, 1) === 0);
check('PCM8 emits one sample event', events.length === 1 && events[0].kind === 'sample');
check('PCM8 rate/channels', events[0] && events[0].rate === 8000 && events[0].channels === 1);
check('PCM8 unity gain', events[0] && near(events[0].gain, 1));
check('PCM8 samples decoded unsigned',
  events[0] && events[0].samples.length === 4 &&
  near(events[0].samples[0], -1) && near(events[0].samples[1], 0) &&
  near(events[0].samples[2], 127 / 128) && near(events[0].samples[3], -0.5));
check('async does not block', !palm.timedWait);

// Samples are copied at call time (async caller may unlock/free).
cpu.w8(WAV + 44, 200);
check('event samples are a copy', events[0] && near(events[0].samples[0], -1));

// PCM 16-bit stereo.
putWav({ channels: 2, rate: 22050, bits: 16,
         data: [0x00, 0x40, 0x00, 0xC0, 0xFF, 0x7F, 0x00, 0x80] });
events.length = 0;
check('PCM16 stereo returns errNone', call(WAV, 512, 1) === 0);
check('PCM16 stereo shape', events[0] && events[0].channels === 2 &&
  events[0].rate === 22050 && events[0].samples.length === 4);
check('PCM16 half gain', events[0] && near(events[0].gain, 0.5));
check('PCM16 samples decoded signed LE interleaved',
  events[0] && near(events[0].samples[0], 0.5) &&
  near(events[0].samples[1], -0.5) &&
  near(events[0].samples[2], 32767 / 32768) &&
  near(events[0].samples[3], -1));

// Sync: blocks for the duration (8000 frames @ 8000 Hz = 1 s),
// emits once, re-dispatch consumes the wait without re-emitting.
putWav({ data: new Array(8000).fill(128) });
events.length = 0;
let vnow = 100000;
palm.nowFn = () => vnow;
call(WAV, 1024, 0);
check('sync emits once before blocking', events.length === 1);
check('sync blocks in a timed wait',
  !!palm.timedWait && palm.timedWait.kind === 'sndres' &&
  palm.timedWait.deadline - palm.timedWait.start === 1000,
  palm.timedWait && (palm.timedWait.deadline - palm.timedWait.start));
if (palm.timedWait) palm.timedWait.done = true;
check('sync re-dispatch returns errNone', call(WAV, 1024, 0) === 0);
check('sync re-dispatch does not re-emit', events.length === 1);
check('sync wait consumed', !palm.timedWait);
palm.nowFn = null;

// Volume cookies and clamping.
putWav({ data: [128, 128] });
const gainFor = (vol) => { events.length = 0; call(WAV, vol, 1);
  return events[0] ? events[0].gain : null; };
palm.sndDefVol.sys = 128; palm.sndDefVol.alarm = 64;
check('sndSystemVolume cookie uses system preference', near(gainFor(-1), 1));
check('sndGameVolume cookie uses system preference', near(gainFor(-2), 1));
check('sndAlarmVolume cookie uses alarm preference', near(gainFor(-3), 0.5));
check('volume 0 is silent gain', near(gainFor(0), 0));
check('volume above 32k clamps', near(gainFor(100000), 32767 / 1024));
check('negative non-cookie volume clamps to 0', near(gainFor(-100), 0));
check('unknown flag bits ignored (async still async)',
  (() => { events.length = 0; const r = call(WAV, 1024, 0x80000001);
           return r === 0 && events.length === 1 && !palm.timedWait; })());

// IMA ADPCM mono: one block, blockAlign 8 (header + 4 data
// bytes = 9 samples). Predictor 0, index 0; nibbles 7,7,0,0...
// Standard IMA decode: nibble 7 at step 7 -> +11 (index 8),
// nibble 7 at step 16 -> +30 (predictor 41).
putWav({ format: 0x11, bits: 4, blockAlign: 8, samplesPerBlock: 9,
         data: [0, 0, 0, 0, 0x77, 0x00, 0x00, 0x00] });
events.length = 0;
check('ADPCM returns errNone', call(WAV, 1024, 1) === 0);
check('ADPCM sample count is samplesPerBlock',
  events[0] && events[0].samples.length === 9,
  events[0] && events[0].samples.length);
check('ADPCM decoded values',
  events[0] && near(events[0].samples[0], 0) &&
  near(events[0].samples[1], 11 / 32768) &&
  near(events[0].samples[2], 41 / 32768));

// IMA ADPCM stereo: 8-byte headers (L pred 0, R pred 1000),
// then one 4-byte nibble group per channel; spb 9.
putWav({ format: 0x11, channels: 2, bits: 4, blockAlign: 16,
         samplesPerBlock: 9,
         data: [0, 0, 0, 0, 0xE8, 0x03, 0, 0,
                0x77, 0, 0, 0, 0, 0, 0, 0] });
events.length = 0;
check('ADPCM stereo returns errNone', call(WAV, 1024, 1) === 0);
check('ADPCM stereo interleaved decode',
  events[0] && events[0].samples.length === 18 &&
  near(events[0].samples[0], 0) &&
  near(events[0].samples[1], 1000 / 32768) &&
  near(events[0].samples[2], 11 / 32768) &&
  near(events[0].samples[3], 1000 / 32768));

// Errors (documented sndErr* values, SoundMgr.h / ErrorBase.h).
events.length = 0;
check('NULL soundP returns sndErrBadParam', call(0, 1024, 1) === BAD_PARAM);
putWav({ data: [] });
check('empty data returns sndErrBadParam', call(WAV, 1024, 1) === BAD_PARAM);
putWav({ data: [1, 2, 3, 4] });
cpu.w8(WAV, 0x58); // corrupt 'RIFF'
check('non-RIFF returns sndErrFormat', call(WAV, 1024, 1) === FORMAT);
putWav({ format: 0x55, data: [1, 2, 3, 4] }); // MP3: unsupported
check('unsupported format returns sndErrFormat', call(WAV, 1024, 1) === FORMAT);
putWav({ omitData: true });
check('missing data chunk returns sndErrFormat', call(WAV, 1024, 1) === FORMAT);
putWav({ omitFmt: true, data: [1, 2, 3, 4] });
check('missing fmt chunk returns sndErrFormat', call(WAV, 1024, 1) === FORMAT);
putWav({ channels: 4, data: [128, 128, 128, 128] });
check('4 channels returns sndErrFormat', call(WAV, 1024, 1) === FORMAT);
check('errors emit nothing', events.length === 0);

// Truncated data chunk: declared size runs past the RIFF
// extent; only the bytes present are played.
putWav({ data: [0, 128, 255, 64], dataSize: 4000 });
events.length = 0;
check('truncated data still plays what is present',
  call(WAV, 1024, 1) === 0 && events[0] && events[0].samples.length === 4,
  events[0] && events[0].samples.length);

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAIL');
process.exit(fails === 0 ? 0 : 1);
