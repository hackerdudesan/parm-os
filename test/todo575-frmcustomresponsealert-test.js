'use strict';
/*
 * ToDo 575 (2026-12-25, auto-ToDo from the 573 investigation):
 * FrmCustomResponseAlert ($A3D3) was unimplemented, so an app
 * calling it got an immediate dummy return 0 with its entry
 * buffer untouched and no input field ever shown.
 *
 * Documented prototype (Palm OS SDK Reference, Form Manager;
 * added in the 3.5 feature set, trap $A3D3 in SDK 3.5
 * CoreTraps.h):
 *   UInt16 FrmCustomResponseAlert(UInt16 alertId,
 *     const Char *s1, const Char *s2, const Char *s3,
 *     Char *entryFieldP, UInt16 entryFieldLength,
 *     FrmResponseAlertCallbackType *callbackP)
 *   Boolean FrmResponseAlertCallbackType(UInt16 button,
 *     Char *entryFieldP)
 *
 * Semantics and geometry measured on the reference emulator
 * (CloudpilotEmu + the user's Palm IIIc ROM, and Palm Vx +
 * OS 3.5 ROM, 2026-12-25) with the synthetic probe app below:
 * the entry field starts EMPTY (buffer preset not shown),
 * holds at most entryFieldLength-1 characters (15 for a
 * 16-byte buffer), Enter does nothing, a button tap copies
 * the text to the buffer and calls the callback -- a false
 * return keeps the alert up with the text selected, true
 * dismisses and the call returns the button index. Box for
 * 2 message lines is (2,73,156,85) on the IIIc: the plain
 * alert form (ToDo 573) plus an 18px entry-field row, caret
 * x6..7, gray dotted underline x6..154, buttons unchanged.
 *
 * The probe: buffer preset "PRESET", alert 1000 (confirmation,
 * "Enter ^1 and ^2 or ^3:", OK/Cancel), callback vetoes when
 * the entry starts with 'x' and uppercases the first letter
 * when button 1 (Cancel) is tapped; afterwards alert 1001
 * shows "Entry=[^1] ^2 ^3" with the buffer, "B<button>" and
 * "three".
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName } = require('../parmos.js');
const { launchApp, APP_BASE } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');
const { virtualRun } = require('./vclock.js');
const { EXPECTED_TRAP_COUNT, implementedTrapCount } = require('./trap-count.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
check('trap $A3D3 is named FrmCustomResponseAlert',
  trapName(0xA3D3) === 'FrmCustomResponseAlert', trapName(0xA3D3));

const ASM = `
        .org $100000
PilotMain:
        suba.l  #256, sp
        move.l  sp, a4
        pea     140(a4)
        pea     136(a4)
        pea     132(a4)
        .dc.w   $4E4F, $A08F
        lea     12(sp), sp
        lea     preset(pc), a0
        move.l  a4, a1
cp0:    move.b  (a0)+, (a1)+
        bne     cp0
        lea     cb(pc), a0
        move.l  a0, -(sp)
        move.w  #16, -(sp)
        move.l  a4, -(sp)
        lea     s3(pc), a0
        move.l  a0, -(sp)
        lea     s2(pc), a0
        move.l  a0, -(sp)
        lea     s1(pc), a0
        move.l  a0, -(sp)
        move.w  #1000, -(sp)
        .dc.w   $4E4F, $A3D3
        lea     24(sp), sp
        move.w  d0, 32(sp)
        lea     40(sp), a0
        move.b  #$42, (a0)+
        move.w  32(sp), d0
        add.b   #$30, d0
        move.b  d0, (a0)+
        clr.b   (a0)
        lea     s3(pc), a0
        move.l  a0, -(sp)
        lea     44(sp), a0
        move.l  a0, -(sp)
        lea     8(sp), a0
        move.l  a0, -(sp)
        move.w  #1001, -(sp)
        .dc.w   $4E4F, $A194
        lea     14(sp), sp
        suba.l  #32, sp
evloop:
        move.l  #-1, -(sp)
        pea     8(sp)
        .dc.w   $4E4F, $A11D
        lea     8(sp), sp
        cmpi.w  #22, (sp)
        beq     done
        bra     evloop
done:
        adda.l  #32, sp
        adda.l  #256, sp
        moveq   #0, d0
        rts
cb:
        move.l  6(sp), a0
        cmpi.b  #$78, (a0)
        beq     cb_no
        cmpi.w  #1, 4(sp)
        bne     cb_yes
        cmpi.b  #$61, (a0)
        blo     cb_yes
        subi.b  #32, (a0)
cb_yes:
        moveq   #1, d0
        rts
cb_no:
        moveq   #0, d0
        rts
preset: .dc.b   "PRESET", 0
s1:     .dc.b   "one", 0
s2:     .dc.b   "two", 0
s3:     .dc.b   "three", 0
`;

function talt(type, buttons, defBtn, title, message) {
  const b = [];
  const w16 = (v) => b.push((v >> 8) & 0xFF, v & 0xFF);
  const cstr = (s) => { for (const c of s) b.push(c.charCodeAt(0)); b.push(0); };
  w16(type); w16(0); w16(buttons.length); w16(defBtn);
  cstr(title); cstr(message);
  for (const btn of buttons) cstr(btn);
  if (b.length & 1) b.push(0);
  return new Uint8Array(b);
}
function buildProbe() {
  const { bytes, symbols } = assembleWithSymbols(ASM);
  if (symbols.get('PilotMain') !== APP_BASE) throw new Error('PilotMain not at base');
  const code0 = new Uint8Array(24);
  const dv = new DataView(code0.buffer);
  dv.setUint32(0, 0x28); dv.setUint32(4, 0x100);
  dv.setUint32(8, 8); dv.setUint32(12, 0x20);
  dv.setUint16(16, 0); dv.setUint16(18, 0x3F3C);
  dv.setUint16(20, 1); dv.setUint16(22, 0xA9F0);
  const data0 = new Uint8Array(4 + 15 + 24);
  new DataView(data0.buffer).setUint32(0, 4 + 15 + 12);
  return wrapPrc('RespProbe', 'RSPP', [
    { type: 'code', id: 0, data: code0 },
    { type: 'data', id: 0, data: data0 },
    { type: 'code', id: 1, data: bytes.slice(APP_BASE) },
    { type: 'tAIN', id: 1000, data: new Uint8Array([...Buffer.from('RespProbe'), 0]) },
    { type: 'Talt', id: 1000, data: talt(1, ['OK', 'Cancel'], 0, 'Response Probe', 'Enter ^1 and ^2 or ^3:') },
    { type: 'Talt', id: 1001, data: talt(0, ['OK'], 0, 'Result', 'Entry=[^1] ^2 ^3') },
  ]);
}
const SYS = fs.readFileSync(path.join(__dirname, '..', 'bundleApp', 'System.prc'));
const PEN = 0xFF0000;
function boot() {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  palm._setScreenMode(8, true);
  launchApp(cpu, palm, buildProbe(), { systemBytes: SYS });
  const run = virtualRun(cpu, palm);
  run(20000000);
  const tap = (x, y) => {
    cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); run(300000);
    cpu.mem[PEN] = 0; run(300000);
  };
  const type = (s) => { for (const c of s) { palm.queueKey(c.charCodeAt(0)); run(200000); } };
  return { cpu, palm, run, tap, type };
}

// ---- geometry, empty start, typing, veto, dismissal (OK) ----
{
  const { cpu, palm, run, tap, type } = boot();
  const a = palm.alert;
  check('response alert is up (not an immediate dummy return)',
    !!a && a.id === 1000 && !!a.response && cpu.suspended,
    a && ('id=' + a.id));
  check('implemented trap count matches source definitions',
    implementedTrapCount(palm) === EXPECTED_TRAP_COUNT,
    'count=' + implementedTrapCount(palm));
  if (a) {
    check('box matches the IIIc reference (2,73,156,85)',
      a.box.x === 2 && a.box.y === 73 && a.box.w === 156 && a.box.h === 85,
      JSON.stringify(a.box));
    check('buttons on the plain-alert bottom row',
      a.buttons[0].x === 7 && a.buttons[0].y === 141 && a.buttons[0].w === 36 &&
      a.buttons[1].x === 49 && a.buttons[1].w === 36, JSON.stringify(a.buttons));
    const f = a.response.field;
    check('entry field bounds (7,123,148,11), starts empty (preset not shown)',
      f.bounds.x === 7 && f.bounds.y === 123 && f.bounds.w === 148 && f.bounds.h === 11 &&
      f.fieldText === '' && f.maxChars === 15, JSON.stringify(f.bounds));
    check('message substitution still applies',
      JSON.stringify(a.lines) === JSON.stringify(['Enter one and two or', 'three:']),
      JSON.stringify(a.lines));
    check('textInputActive while the entry field is up', palm.textInputActive() === true);
    type('x');
    check('typed character lands in the entry field', f.fieldText === 'x', f.fieldText);
    palm.queueKey(0x0A); run(300000); // Enter: reference does nothing
    check('Enter does not dismiss', !!palm.alert && palm.alert.id === 1000);
    tap(25, 147); // OK, callback vetoes ('x')
    check('callback false keeps the alert up, text selected',
      !!palm.alert && palm.alert.id === 1000 && f.selFirst === 0 && f.selLast === 1,
      palm.alert && ('id=' + palm.alert.id + ' sel=' + f.selFirst + '..' + f.selLast));
    type('yz'); // replaces the selection
    check('typing replaces the veto selection', f.fieldText === 'yz', f.fieldText);
    tap(25, 147); // OK, callback accepts
    const r = palm.alert;
    check('callback true dismisses; buffer + button index returned',
      !!r && r.id === 1001 && r.lines.join(' ') === 'Entry=[yz] B0 three',
      r && r.lines.join(' '));
  }
}

// ---- maxChars (entryFieldLength-1) and Cancel button arg ----
{
  const { palm, tap, type } = boot();
  const a = palm.alert;
  if (a) {
    type('abcdefghijklmnopqrst'); // 20 chars into a 16-byte buffer
    check('entry capped at entryFieldLength-1 = 15 chars',
      a.response.field.fieldText === 'abcdefghijklmno', a.response.field.fieldText);
    for (let i = 0; i < 15; i++) type('\b');
    type('q');
    tap(67, 147); // Cancel: callback uppercases on button 1
    const r = palm.alert;
    check('Cancel reaches the callback as button 1 and returns 1',
      !!r && r.id === 1001 && r.lines.join(' ') === 'Entry=[Q] B1 three',
      r && r.lines.join(' '));
  } else {
    check('response alert is up (second boot)', false);
  }
}

console.log(fails ? ('FAILURES: ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
