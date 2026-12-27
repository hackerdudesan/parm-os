; PARM OS 3.5 - phase 2-3/2-4 verification app: a form-based program.
; Canonical Palm OS structure: PilotMain calls FrmGotoForm, then runs the
; standard event loop (EvtGetEvent -> SysHandleEvent -> AppHandleEvent ->
; FrmDispatchEvent) until appStopEvent. The form (tFRM 1000, built by
; make-prc) has a title, a "TAP COUNT:" label and COUNT / QUIT buttons.
; COUNT increments a counter and draws it with WinDrawChars; QUIT posts
; appStopEvent via EvtAddEventToQueue. HOME (host button) also stops it.
; Fixed RAM: event buffer $52000, counter $52040, number buffer $52050,
; erase rectangle $52070, posted-event buffer $52100.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_main
        moveq   #0, d0
        rts
pm_main:
        move.w  #70, $52070     ; erase rect for the counter number
        move.w  #28, $52072
        move.w  #40, $52074
        move.w  #11, $52076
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
        move.w  $52000, d0      ; AppHandleEvent: frmLoadEvent?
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
        sys     #$173           ; FrmGetActiveForm()
        move.l  d0, -(sp)       ; FrmDrawForm(form)
        sys     #$171
        addq.l  #4, sp
        moveq   #1, d0
        rts
fh_ctl:
        move.w  8(a0), d0       ; data.ctlSelect.controlID
        cmp.w   #1001, d0       ; COUNT button
        beq     fh_count
        cmp.w   #1002, d0       ; QUIT button
        beq     fh_quit
        moveq   #0, d0
        rts
fh_count:
        move.w  $52040, d1      ; counter++
        addq.w  #1, d1
        move.w  d1, $52040
        ext.l   d1              ; StrIToA(numbuf, counter)
        move.l  d1, -(sp)
        move.l  #$52050, -(sp)
        sys     #$C9
        lea     8(sp), sp
        move.w  #0, -(sp)       ; WinEraseRectangle(rect, 0)
        move.l  #$52070, -(sp)
        sys     #$219
        lea     6(sp), sp
        move.l  #$52050, -(sp)  ; StrLen(numbuf)
        sys     #$C7
        addq.l  #4, sp
        move.w  #30, -(sp)      ; WinDrawChars(numbuf, len, 72, 30)
        move.w  #72, -(sp)
        move.w  d0, -(sp)
        move.l  #$52050, -(sp)
        sys     #$220
        lea     10(sp), sp
        moveq   #1, d0
        rts
fh_quit:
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
