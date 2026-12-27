'use strict';
/*
 * §4-214 (ToDo 144): Word Count DA's statistics landed at the
 * top-left of the screen over the memo, and its dialog stayed blank
 * except for OK. The DA pattern is: build a dialog form, FrmDrawForm,
 * paint the results with WinDrawChars in form-window coordinates,
 * then FrmDoDialog. Two Parm divergences combined:
 *   1. Win* drawing coordinates are relative to the draw window's
 *      origin (a form window's origin is the form's top-left), but
 *      Parm treated them as absolute screen coordinates, so the text
 *      landed at (2,14) instead of inside the dialog at (30,40)+.
 *   2. FrmDoDialog redrew the form unconditionally, erasing the
 *      dialog interior (modal pre-erase) even when the form was
 *      already drawn -- FrmDrawForm's drawn-bit no-op (§4-47) must
 *      apply there too, or app-painted dialog contents vanish.
 * This test runs a synthetic app doing exactly that pattern and
 * checks the text ends up inside the dialog, nothing leaks to the
 * top-left, and OK still closes the dialog.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { launchApp } = require('../prcloader.js');
const { assembleWithSymbols } = require('../asm68k.js');
const { wrapPrc } = require('../testapp/make-prc.js');
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

const SRC = `
        .org $100000
PilotMain:
        move.w  4(sp), d0
        beq     pm_main
        moveq   #0, d0
        rts
pm_main:
        move.w  #0, -(sp)       ; menuRscID
        move.w  #0, -(sp)       ; helpRscID
        move.w  #1001, -(sp)    ; defaultButtonID
        move.w  #$0100, -(sp)   ; modal=true (Boolean high byte)
        move.w  #80, -(sp)      ; height
        move.w  #100, -(sp)     ; width
        move.w  #40, -(sp)      ; y
        move.w  #30, -(sp)      ; x
        move.l  #0, -(sp)       ; title NULL
        move.w  #2000, -(sp)    ; formID
        sys     #$32B           ; FrmNewForm
        lea     24(sp), sp
        move.l  d0, $52000      ; formP
        move.w  #$0100, -(sp)   ; leftAnchor=true
        move.w  #0, -(sp)       ; group
        move.w  #0, -(sp)       ; font
        move.w  #12, -(sp)      ; h
        move.w  #30, -(sp)      ; w
        move.w  #60, -(sp)      ; y (form-relative)
        move.w  #35, -(sp)      ; x (form-relative)
        pea     okstr
        move.w  #0, -(sp)       ; style=button
        move.w  #1001, -(sp)    ; ID
        pea     $52000          ; &formP
        sys     #$32C           ; CtlNewControl
        lea     24(sp), sp
        move.l  $52000, -(sp)
        sys     #$174           ; FrmSetActiveForm
        addq.l  #4, sp
        move.l  $52000, -(sp)
        sys     #$171           ; FrmDrawForm
        addq.l  #4, sp
        move.w  #14, -(sp)      ; WinDrawChars("REL",3,2,14) form-relative
        move.w  #2, -(sp)
        move.w  #3, -(sp)
        pea     relstr
        sys     #$220
        lea     10(sp), sp
        move.l  $52000, -(sp)
        sys     #$193           ; FrmDoDialog
        addq.l  #4, sp
        moveq   #0, d0
        rts
okstr:  .dc.b "OK", 0
relstr: .dc.b "REL", 0
`;
const { bytes } = assembleWithSymbols(SRC);
const prc = wrapPrc('Probe144', 'P144', [
  { type: 'code', id: 0, data: new Uint8Array(8) },
  { type: 'code', id: 1, data: bytes.slice(0x100000) },
]);
const systemBytes = fs.readFileSync(__dirname + '/../bundleApp/System.prc');
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.evtRateLimit = false;
launchApp(cpu, palm, prc, { systemBytes });
let fault = null;
function run(n) { let i = 0; while (i < n && !cpu.halted && !palm.appExited) { try { cpu.step(); } catch (e) { fault = e; return; } i++; } }
run(5000000);

function ink(x0, y0, x1, y1) {
  const t = palm._screenTarget();
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (palm._getVal(t, x, y)) n++;
  return n;
}
check('dialog is up (FrmDoDialog)', !!palm.doDialog && palm.activeForm && palm.activeForm.id === 2000,
  'form=' + (palm.activeForm && palm.activeForm.id));
check('REL painted inside dialog at form-relative (2,14)', ink(30, 52, 60, 68) > 10, 'ink=' + ink(30, 52, 60, 68));
check('nothing leaked to screen top-left (2,14)', ink(0, 12, 30, 28) === 0, 'ink=' + ink(0, 12, 30, 28));
check('OK button drawn inside dialog', ink(63, 98, 97, 114) > 10, 'ink=' + ink(63, 98, 97, 114));
// Tap OK (absolute 65..95, 100..112).
cpu.mem[PEN] = 1; cpu.w16(PEN + 2, 80); cpu.w16(PEN + 4, 106); run(500000);
cpu.mem[PEN] = 0; run(2000000);
check('OK closes the dialog and app exits', !palm.doDialog && palm.appExited, 'exited=' + palm.appExited);
check('no errors', palm.errorLog.length === 0 && !fault, JSON.stringify(palm.errorLog) + (fault || ''));

console.log(fails === 0 ? 'DIALOG DRAW ORIGIN ALL PASS' : ('DIALOG DRAW ORIGIN FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
