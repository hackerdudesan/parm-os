; Parm OS ClockHack settings app (ToDo 436, settings form ToDo 476):
; a simple Hack app for Hack testing. Normal launch shows the
; settings form (tFRM 1000) and does NOT install anything by
; itself: the checkbox (id 1001, style 2) is both the install /
; remove switch and the state display, and Done (id 1002) exits.
; Installing patches EvtGetEvent with the body in the 'HACK' 1000
; resource (clockhack-body.asm), which draws the time as
; "HH:MM:SS" at the top-left of the screen once a second and
; stays resident across app switches until removed or reset.
;
; Patch-body header (clockhack-body.asm): +0 original EvtGetEvent
; address, +4 last drawn second, +8 magic 'CLKH', entry at +12.
; Installed state is detected from the CURRENT trap address: the
; patch is ours iff the longword at current-4 is the magic.
; Removing reads the original address from the RESIDENT header at
; current-12, not from this launch's resource copy, which may be
; a different copy than the one that was installed.
; Known limitation: if another patch is stacked on top of ours,
; the current trap address is that patch's entry, the magic check
; fails, and the checkbox shows off even though ClockHack is
; still active underneath; turning it on then stacks a second
; copy. There is no way to detect (or remove) our patch from
; under someone else's.
;
; Documented prototypes (Palm OS SDK headers):
;   MemHandle DmGetResource(DmResType type, DmResID resID)  $A05F
;   MemPtr MemHandleLock(MemHandle h)                       $A021
;   void *SysGetTrapAddress(UInt16 trapNum)                 $A093
;   Err SysSetTrapAddress(UInt16 trapNum, void *procP)      $A092
;   void FrmGotoForm(UInt16 formID)                         $A19B
;   void EvtGetEvent(EventType *eventP, Int32 timeout)      $A11D
;   Boolean SysHandleEvent(EventType *eventP)               $A0A9
;   FormType *FrmInitForm(UInt16 formID)                    $A16F
;   void FrmSetActiveForm(FormType *formP)                  $A174
;   void FrmSetEventHandler(FormType *formP,
;          FormEventHandlerType *handlerP)                  $A19F
;   Boolean FrmDispatchEvent(EventType *eventP)             $A1A0
;   void FrmCloseAllForms(void)                             $A1A1
;   FormType *FrmGetActiveForm(void)                        $A173
;   void FrmDrawForm(FormType *formP)                       $A171
;   void FrmEraseForm(FormType *formP)                      $A172
;   UInt16 FrmGetObjectIndex(const FormType *formP,
;          UInt16 objID)                                    $A180
;   void FrmSetControlValue(FormType *formP, UInt16 objIndex,
;          Int16 newValue)                                  $A189
;   Err EvtAddEventToQueue(const EventType *eventP)         $A11B
;   void MemSet(void *dstP, Int32 numBytes, UInt8 value)    $A027
;   UInt16 FrmAlert(UInt16 alertID)                         $A192
; EvtGetEvent is trap $A11D (CoreTraps.h sysTrapEvtGetEvent).
; Fixed RAM: event buffer $52000, formP $52040, current trap
; address $52048, detected-state word $5204C, posted-event
; buffer $52100.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        bne     pm_done         ; only normal launch shows the form
        move.w  #1000, -(sp)    ; FrmGotoForm(1000)
        sys     #$19B
        addq.l  #2, sp
evloop:
        move.l  #-1, -(sp)      ; EvtGetEvent(event, evtWaitForever)
        move.l  #$52000, -(sp)
        sys     #$11D
        lea     8(sp), sp
        move.w  $52000, d0      ; eType
        cmp.w   #22, d0         ; appStopEvent
        beq     evdone
        move.l  #$52000, -(sp)  ; SysHandleEvent(event)
        sys     #$A9
        addq.l  #4, sp
        tst.w   d0
        bne     evloop
        move.w  $52000, d0      ; frmLoadEvent?
        cmp.w   #23, d0
        bne     evdispatch
        move.w  $52008, -(sp)   ; FrmInitForm(formID from event data)
        sys     #$16F
        addq.l  #2, sp
        tst.l   d0
        beq     evloop
        movea.l d0, a2          ; a2 = form pointer
        move.l  a2, -(sp)       ; FrmSetActiveForm(form)
        sys     #$174
        addq.l  #4, sp
        move.l  #FormHandler, -(sp) ; FrmSetEventHandler(form, handler)
        move.l  a2, -(sp)
        sys     #$19F
        lea     8(sp), sp
        bra     evloop
evdispatch:
        move.l  #$52000, -(sp)  ; FrmDispatchEvent(event)
        sys     #$1A0
        addq.l  #4, sp
        bra     evloop
evdone:
        sys     #$1A1           ; FrmCloseAllForms()
pm_done:
        moveq   #0, d0
        rts
; Boolean FormHandler(EventType *event) - event pointer at 4(sp)
FormHandler:
        movea.l 4(sp), a0
        move.w  (a0), d0
        cmp.w   #24, d0         ; frmOpenEvent
        beq     fh_open
        cmp.w   #9, d0          ; ctlSelectEvent
        beq     fh_ctl
        moveq   #0, d0
        rts
fh_open:
        bsr     syncCheckbox    ; checkbox shows the detected state
        sys     #$173           ; FrmGetActiveForm()
        move.l  d0, -(sp)       ; FrmDrawForm(form)
        sys     #$171
        addq.l  #4, sp
        moveq   #1, d0
        rts
fh_ctl:
        move.w  8(a0), d0       ; data.ctlSelect.controlID
        cmp.w   #1001, d0       ; install/remove checkbox
        beq     fh_toggle
        cmp.w   #1002, d0       ; Done button
        beq     fh_done
        cmp.w   #1003, d0       ; About button (ToDo 477)
        beq     fh_about
        moveq   #0, d0
        rts
fh_toggle:
        move.b  14(a0), d0      ; data.ctlSelect.on (after tracking)
        tst.b   d0
        beq     fh_remove
        bsr     installPatch
        bra     fh_redraw
fh_remove:
        bsr     removePatch
fh_redraw:
        bsr     syncCheckbox    ; show the state actually reached
        bsr     redrawForm      ; erase clock/title afterimage
        moveq   #1, d0
        rts
fh_about:
        move.w  #1000, -(sp)    ; FrmAlert(1000): Hack Test app notice
        sys     #$192
        addq.l  #2, sp
        bsr     redrawForm
        moveq   #1, d0
        rts
fh_done:
        move.w  #0, -(sp)       ; MemSet(postbuf, 22, 0)
        move.l  #22, -(sp)
        move.l  #$52100, -(sp)
        sys     #$27
        lea     10(sp), sp
        move.w  #22, $52100     ; eType = appStopEvent
        move.l  #$52100, -(sp)  ; EvtAddEventToQueue(postbuf)
        sys     #$11B
        addq.l  #4, sp
        moveq   #1, d0
        rts
; detectInstalled -> d0 = 1 iff the current EvtGetEvent address
; is our entry (magic 'CLKH' at current-4); the current address
; is left in $52048 for install/remove.
detectInstalled:
        move.w  #$A11D, -(sp)   ; SysGetTrapAddress(EvtGetEvent)
        sys     #$93
        lea     2(sp), sp
        move.l  d0, $52048
        tst.l   d0
        beq     di_no
        movea.l d0, a0
        move.l  -4(a0), d0      ; header +8 magic, entry is +12
        cmpi.l  #$434C4B48, d0  ; 'CLKH'
        bne     di_no
        moveq   #1, d0
        rts
di_no:
        moveq   #0, d0
        rts
installPatch:
        bsr     detectInstalled
        tst.w   d0
        bne     ins_done        ; already installed
        move.w  #1000, -(sp)    ; DmGetResource('HACK', 1000)
        move.l  #$4841434B, -(sp)
        sys     #$5F
        lea     6(sp), sp
        tst.l   d0
        beq     ins_done
        move.l  d0, -(sp)       ; MemHandleLock(handle)
        sys     #$21
        lea     4(sp), sp
        tst.l   d0
        beq     ins_done
        movea.l d0, a2          ; a2 = patch body base
        move.l  $52048, (a2)    ; +0 original address
        move.l  #-1, 4(a2)      ; +4 last drawn second
        move.l  #$434C4B48, 8(a2) ; +8 magic 'CLKH'
        lea     12(a2), a0      ; SysSetTrapAddress($A11D, entry)
        move.l  a0, -(sp)
        move.w  #$A11D, -(sp)
        sys     #$92
        lea     6(sp), sp
ins_done:
        rts
removePatch:
        bsr     detectInstalled
        tst.w   d0
        beq     rem_done        ; not installed (or buried: see top)
        movea.l $52048, a0      ; resident entry address
        move.l  -12(a0), d0     ; original from the resident header
        move.l  d0, -(sp)       ; SysSetTrapAddress($A11D, original)
        move.w  #$A11D, -(sp)
        sys     #$92
        lea     6(sp), sp
rem_done:
        rts
; syncCheckbox: set the checkbox value from the detected state.
syncCheckbox:
        bsr     detectInstalled
        move.w  d0, $5204C
        sys     #$173           ; FrmGetActiveForm()
        move.l  d0, $52040
        tst.l   d0
        beq     sc_done
        move.w  #1001, -(sp)    ; FrmGetObjectIndex(form, 1001)
        move.l  $52040, -(sp)
        sys     #$180
        lea     6(sp), sp
        cmp.w   #$FFFF, d0
        beq     sc_done
        move.w  $5204C, -(sp)   ; FrmSetControlValue(form, index, on)
        move.w  d0, -(sp)
        move.l  $52040, -(sp)
        sys     #$189
        lea     8(sp), sp
sc_done:
        rts
; redrawForm: FrmEraseForm + FrmDrawForm. FrmDrawForm alone is a
; no-op on an already-drawn form, so the erase is what clears
; the clock's afterimage over the title after install/remove.
redrawForm:
        sys     #$173           ; FrmGetActiveForm()
        tst.l   d0
        beq     rd_done
        move.l  d0, $52040
        move.l  $52040, -(sp)   ; FrmEraseForm(form)
        sys     #$172
        addq.l  #4, sp
        move.l  $52040, -(sp)   ; FrmDrawForm(form)
        sys     #$171
        addq.l  #4, sp
rd_done:
        rts
