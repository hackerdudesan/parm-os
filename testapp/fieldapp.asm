; PARM OS 3.5 - Field verification app (test/field-test.js).
; Form 1000 (built by make-prc buildFieldPrc) holds a title, a
; DYNAMIC-SIZE multi-line field (id 1001, FieldAttrType $E440:
; usable|visible|editable|dynamicSize|grayUnderline) starting one line
; high, a plain field (id 1003, $E400: no underline, not dynamic) for
; contrast, and a QUIT button (id 1002).
; The app loop intercepts fldHeightChangedEvent (16) BEFORE
; FrmDispatchEvent -- the real application-side flow -- records
; newHeight at $52060 and an event counter at $52062, and resizes the
; field with FldSetBounds to newHeight * 11 px at (8,30,140).
; Fixed RAM: event buffer $52000, bounds rect $52080, post buffer $52100.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_main
        moveq   #0, d0
        rts
pm_main:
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
        move.w  $52000, d0
        cmp.w   #23, d0         ; frmLoadEvent
        beq     evload
        cmp.w   #16, d0         ; fldHeightChangedEvent
        beq     evheight
        bra     evdispatch
evload:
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
evheight:
        move.w  $5200E, d0      ; event data: newHeight @ +14
        move.w  d0, $52060
        move.w  $52062, d1      ; counter++
        addq.w  #1, d1
        move.w  d1, $52062
        move.w  #8, $52080      ; rect.x = 8
        move.w  #30, $52082     ; rect.y = 30
        move.w  #140, $52084    ; rect.w = 140
        moveq   #11, d1
        mulu    d1, d0          ; h = newHeight * 11
        move.w  d0, $52086
        move.l  #$52080, -(sp)  ; rectP
        move.l  $5200A, -(sp)   ; fldP (event data @ +10)
        sys     #$13E           ; FldSetBounds(fldP, rectP)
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
        cmp.w   #1002, d0       ; QUIT button
        beq     fh_quit
        moveq   #0, d0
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
