; evtlooptest.asm -- own-loop event-delivery probe (ToDo 32/33 pin).
;
; A classic own-event-loop application: it NEVER calls
; FrmSetEventHandler.  It pumps EvtGetEvent itself and runs the
; standard chain SysHandleEvent -> MenuHandleEvent ->
; FrmHandleEvent, reacting to whatever FrmHandleEvent leaves
; unhandled (frmLoad, ctlSelect, unhandled penDown/penUp) in its
; own switch -- the Insider-style loop shape.
;
; Every event it receives is appended to a log in RAM:
;   $52100        word: entry count
;   $52108 + 8*i  entry: [eType:16][word@8:16][word@14:16][word@16:16]
; nilEvents are not logged.  Two pseudo entries record
; FrmHandleEvent's verdict on raw pen events:
;   $F001  penDown came back unhandled (reached the app)
;   $F002  penUp   came back unhandled (reached the app)
;
; Forms (built by the test harness as real tFRM resources):
;   1000  main: title, button 1001 "TAP", table 1002 (2x2),
;         field 1003, scrollbar 1004, popup trigger 1005 + list
;         1006, plain list 1007, button 1008 "DLG"
;   1100  dialog: title, button 1101 "CLOSE"
; On frmLoad the app inits/activates/draws the form itself and,
; for form 1000, marks both table rows usable with label-style
; items and arms the scrollbar (0..40, page 10).
; ctlSelect(1008) pops the dialog; ctlSelect(1101) returns.

        .org $100000
PilotMain:
        move.w  4(sp), d0       ; launch code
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
        beq     evloop          ; nilEvent: not logged, not dispatched
        bsr     log_event
        cmp.w   #22, d0         ; appStopEvent
        beq     evdone
        move.l  #$52000, -(sp)  ; SysHandleEvent(event)
        sys     #$A9
        addq.l  #4, sp
        tst.w   d0
        bne     evloop
        pea     $52070          ; MenuHandleEvent(NULL, event, &err)
        move.l  #$52000, -(sp)
        move.l  #0, -(sp)
        sys     #$1BF
        lea     12(sp), sp
        tst.w   d0
        bne     evloop
        sys     #$173           ; FrmGetActiveForm()
        move.l  #$52000, -(sp)  ; eventP (pushed first = second arg)
        move.l  d0, -(sp)       ; formP (first arg)
        sys     #$17A           ; FrmHandleEvent(formP, eventP)
        lea     8(sp), sp
        tst.w   d0
        bne     evloop          ; FrmHandleEvent consumed it
        move.w  $52000, d0      ; own switch on the leftovers
        cmp.w   #23, d0         ; frmLoadEvent
        beq     ah_load
        cmp.w   #9, d0          ; ctlSelectEvent
        beq     ah_ctl
        cmp.w   #1, d0          ; penDownEvent
        beq     ah_pendown
        cmp.w   #2, d0          ; penUpEvent
        beq     ah_penup
        bra     evloop
ah_pendown:
        move.w  #$F001, d0
        bsr     log_marker
        bra     evloop
ah_penup:
        move.w  #$F002, d0
        bsr     log_marker
        bra     evloop
ah_ctl:
        move.w  $52008, d0      ; controlID
        cmp.w   #1008, d0
        beq     ah_dlg_open
        cmp.w   #1101, d0
        beq     ah_dlg_close
        bra     evloop
ah_dlg_open:
        move.w  #1100, -(sp)    ; FrmPopupForm(1100)
        sys     #$19C
        addq.l  #2, sp
        bra     evloop
ah_dlg_close:
        move.w  #1000, -(sp)    ; FrmReturnToForm(1000)
        sys     #$19E
        addq.l  #2, sp
        bra     evloop
ah_load:
        move.w  $52008, d3      ; formID
        move.w  d3, -(sp)       ; FrmInitForm(formID)
        sys     #$16F
        addq.l  #2, sp
        tst.l   d0
        beq     evloop
        movea.l d0, a2          ; form ptr
        move.l  a2, -(sp)       ; FrmSetActiveForm(form)
        sys     #$174
        addq.l  #4, sp
        cmp.w   #1000, d3
        bne     ah_draw
        ; --- form 1000 object setup ---
        move.w  #2, -(sp)       ; FrmGetObjectPtr(form, 2) = table
        move.l  a2, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $52050      ; table ptr
        move.w  #$0100, -(sp)   ; TblSetRowUsable(tbl, 0, true)
        move.w  #0, -(sp)       ;   (Boolean rides the HIGH byte)
        move.l  $52050, -(sp)
        sys     #$1D3
        lea     8(sp), sp
        move.w  #$0100, -(sp)   ; TblSetRowUsable(tbl, 1, true)
        move.w  #1, -(sp)
        move.l  $52050, -(sp)
        sys     #$1D3
        lea     8(sp), sp
        bsr     set_items
        move.w  #4, -(sp)       ; FrmGetObjectPtr(form, 4) = scrollbar
        move.l  a2, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.w  #10, -(sp)      ; SclSetScrollBar(ptr, 0, 0, 40, 10)
        move.w  #40, -(sp)
        move.w  #0, -(sp)
        move.w  #0, -(sp)
        move.l  d0, -(sp)
        sys     #$2B6
        lea     12(sp), sp
ah_draw:
        move.l  a2, -(sp)       ; FrmDrawForm(form)
        sys     #$171
        addq.l  #4, sp
        bra     evloop
evdone:
        sys     #$1A1           ; FrmCloseAllForms()
        moveq   #0, d0
        rts

; TblSetItemStyle(tbl, row, col, labelStyle=3) for all four cells.
; The style byte rides the HIGH byte of its word slot.
set_items:
        move.w  #$0300, -(sp)
        move.w  #0, -(sp)       ; col 0
        move.w  #0, -(sp)       ; row 0
        move.l  $52050, -(sp)
        sys     #$1D1
        lea     10(sp), sp
        move.w  #$0300, -(sp)
        move.w  #1, -(sp)       ; col 1
        move.w  #0, -(sp)       ; row 0
        move.l  $52050, -(sp)
        sys     #$1D1
        lea     10(sp), sp
        move.w  #$0300, -(sp)
        move.w  #0, -(sp)       ; col 0
        move.w  #1, -(sp)       ; row 1
        move.l  $52050, -(sp)
        sys     #$1D1
        lea     10(sp), sp
        move.w  #$0300, -(sp)
        move.w  #1, -(sp)       ; col 1
        move.w  #1, -(sp)       ; row 1
        move.l  $52050, -(sp)
        sys     #$1D1
        lea     10(sp), sp
        rts

; Append the current event ($52000) to the log.
log_event:
        move.w  $52100, d1
        cmp.w   #900, d1
        bge     log_done
        move.w  d1, d2
        lsl.w   #3, d2          ; entry size 8
        movea.l #$52108, a0
        adda.w  d2, a0
        move.w  $52000, (a0)
        move.w  $52008, 2(a0)
        move.w  $5200E, 4(a0)
        move.w  $52010, 6(a0)
        addq.w  #1, d1
        move.w  d1, $52100
log_done:
        rts

; Append a pseudo entry (d0 = code, data words zero).
log_marker:
        move.w  $52100, d1
        cmp.w   #900, d1
        bge     lm_done
        move.w  d1, d2
        lsl.w   #3, d2
        movea.l #$52108, a0
        adda.w  d2, a0
        move.w  d0, (a0)
        clr.w   2(a0)
        clr.w   4(a0)
        clr.w   6(a0)
        addq.w  #1, d1
        move.w  d1, $52100
lm_done:
        rts
