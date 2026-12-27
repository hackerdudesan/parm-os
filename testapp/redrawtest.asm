; redrawtest.asm -- scoped-repaint / overlay-restore probe
; (ToDo 31 + ToDo 34 pin).
;
; A classic own-event-loop application (never calls
; FrmSetEventHandler).  On frmLoad of form 1000 it draws the form
; and then paints four two-letter markers with WinDrawChars at
; spots no legitimate single-object repaint may touch:
;   MA (8,90)   open space -- wiped by ANY whole-form redraw
;   MB (60,72)  under the FrmAlert box (box = (32,50,96,59))
;   MC (114,130) under the popup trigger's dynamic list box
;                (box = (110,124,46,24))
;   MD (8,40)   over the plain list's first row, under the
;               LstPopupList box (box = (4,36,100,35))
; The harness snapshots the marker rectangles after boot and
; re-compares them after each scenario; a whole-form redraw or an
; overlay close that erases-and-redraws destroys the markers.
;
; Buttons on form 1000:
;   1001 OPS   run the label/title-class trap sequence:
;              CtlSetLabel, FrmSetTitle, FrmCopyTitle, FrmSetLabel,
;              FrmCopyLabel, CtlSetGraphics, CategoryCreateList,
;              LstSetListChoices, FrmHideObject + FrmShowObject
;   1002 ALERT FrmAlert(1000)
;   1003 POP   LstPopupList(list 1007)
;   1013 CAT   CategorySelect(db, form, ctl 1012, list 1007, ...)
; The category database ("CatTest", 'DATA'/'RDTS') is created and
; opened at form load; its ref lives at $52044, the category word
; at $52090 and the name buffer at $52094.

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
        beq     evloop          ; nilEvent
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
        move.l  #$52000, -(sp)  ; eventP
        move.l  d0, -(sp)       ; formP
        sys     #$17A           ; FrmHandleEvent(formP, eventP)
        lea     8(sp), sp
        tst.w   d0
        bne     evloop          ; FrmHandleEvent consumed it
        move.w  $52000, d0      ; own switch on the leftovers
        cmp.w   #23, d0         ; frmLoadEvent
        beq     ah_load
        cmp.w   #9, d0          ; ctlSelectEvent
        beq     ah_ctl
        bra     evloop
evdone:
        sys     #$1A1           ; FrmCloseAllForms()
        moveq   #0, d0
        rts

ah_ctl:
        move.w  $52008, d0      ; controlID
        cmp.w   #1001, d0
        beq     do_ops
        cmp.w   #1002, d0
        beq     do_alert
        cmp.w   #1003, d0
        beq     do_poplist
        cmp.w   #1013, d0
        beq     do_catselect
        bra     evloop

; ---- FrmGetObjectPtr(form, index) -> D0; form ptr from $52040 ----
objptr:
        move.w  d3, -(sp)       ; index
        move.l  $52040, -(sp)   ; formP
        sys     #$183           ; FrmGetObjectPtr
        lea     6(sp), sp
        rts

do_alert:
        move.w  #1000, -(sp)    ; FrmAlert(1000)
        sys     #$192
        addq.l  #2, sp
        bra     evloop

do_poplist:
        move.w  #2, d3          ; list 1007 is object index 2
        bsr     objptr
        move.l  d0, -(sp)       ; LstPopupList(listP)
        sys     #$1BB
        addq.l  #4, sp
        bra     evloop

do_catselect:
        ; CategorySelect(db, formP, ctlID=1012, lstID=1007,
        ;   title=true, categoryP=$52090, nameP=$52094,
        ;   numUneditable=0, editingStrID=0)
        move.l  #0, -(sp)       ; editingStrID
        move.w  #0, -(sp)       ; numUneditableCategories
        move.l  #$52094, -(sp)  ; nameP
        move.l  #$52090, -(sp)  ; categoryP
        move.w  #$0100, -(sp)   ; title = true (Boolean: HIGH byte)
        move.w  #1007, -(sp)    ; lstID
        move.w  #1012, -(sp)    ; ctlID
        move.l  $52040, -(sp)   ; formP
        move.l  $52044, -(sp)   ; db ref
        sys     #$2C6           ; CategorySelect
        lea     28(sp), sp
        bra     evloop

do_ops:
        ; CtlSetLabel(trigger 1005 = object index 3, "Two")
        move.w  #3, d3
        bsr     objptr
        pea     str_two
        move.l  d0, -(sp)
        sys     #$114           ; CtlSetLabel(ctlP, labelP)
        lea     8(sp), sp
        ; FrmSetTitle(formP, "NEW TITLE")
        pea     str_newtitle
        move.l  $52040, -(sp)
        sys     #$191           ; FrmSetTitle
        lea     8(sp), sp
        ; FrmCopyTitle(formP, "TITLE2")
        pea     str_title2
        move.l  $52040, -(sp)
        sys     #$19A           ; FrmCopyTitle
        lea     8(sp), sp
        ; FrmSetLabel(formP, 1010, "NEWLBL")
        pea     str_newlbl
        move.w  #1010, -(sp)
        move.l  $52040, -(sp)
        sys     #$18D           ; FrmSetLabel
        lea     10(sp), sp
        ; FrmCopyLabel(formP, 1010, "LBL2")
        pea     str_lbl2
        move.w  #1010, -(sp)
        move.l  $52040, -(sp)
        sys     #$18C           ; FrmCopyLabel
        lea     10(sp), sp
        ; CtlSetGraphics(graphical 1009 = object index 9, 2000, 2001)
        move.w  #9, d3
        bsr     objptr
        move.w  #2001, -(sp)    ; selectedBitmapID
        move.w  #2000, -(sp)    ; bitmapID
        move.l  d0, -(sp)
        sys     #$3D9           ; CtlSetGraphics
        lea     8(sp), sp
        ; CategoryCreateList(db, list 1007, curCat 0, showAll true,
        ;   showUneditables false, numUneditable 0, editingStrID 0,
        ;   resizeList false)
        move.w  #2, d3
        bsr     objptr
        move.l  d0, $52048      ; keep listP across the pushes
        move.w  #0, -(sp)       ; resizeList = false
        move.l  #0, -(sp)       ; editingStrID
        move.w  #0, -(sp)       ; numUneditableCategories
        move.w  #0, -(sp)       ; showUneditables = false
        move.w  #$0100, -(sp)   ; showAll = true (HIGH byte)
        move.w  #0, -(sp)       ; currentCategory
        move.l  $52048, -(sp)   ; listP
        move.l  $52044, -(sp)   ; db ref
        sys     #$2C3           ; CategoryCreateList
        lea     22(sp), sp
        ; LstSetListChoices(list 1007, $52080 array, 3)
        move.w  #3, -(sp)       ; numItems
        move.l  #$52080, -(sp)  ; items array
        move.l  $52048, -(sp)   ; listP
        sys     #$1B8           ; LstSetListChoices
        lea     10(sp), sp
        ; FrmHideObject(formP, 10) then FrmShowObject(formP, 10)
        move.w  #10, -(sp)      ; TGT button = object index 10
        move.l  $52040, -(sp)
        sys     #$184           ; FrmHideObject
        lea     6(sp), sp
        move.w  #10, -(sp)
        move.l  $52040, -(sp)
        sys     #$185           ; FrmShowObject
        lea     6(sp), sp
        bra     evloop

ah_load:
        move.w  $52008, d3      ; formID
        move.w  d3, -(sp)       ; FrmInitForm(formID)
        sys     #$16F
        addq.l  #2, sp
        tst.l   d0
        beq     evloop
        move.l  d0, $52040      ; form ptr
        move.l  d0, -(sp)       ; FrmSetActiveForm(form)
        sys     #$174
        addq.l  #4, sp
        cmp.w   #1000, d3
        bne     ah_draw
        ; --- category database: create + open (ref -> $52044) ---
        move.w  #0, -(sp)       ; resourceDB = false
        move.l  #$44415441, -(sp) ; type 'DATA'
        move.l  #$52445453, -(sp) ; creator 'RDTS'
        pea     str_dbname
        move.w  #0, -(sp)       ; cardNo
        sys     #$041           ; DmCreateDatabase
        lea     16(sp), sp
        move.w  #3, -(sp)       ; mode = read/write
        move.l  #$52445453, -(sp) ; creator
        move.l  #$44415441, -(sp) ; type
        sys     #$075           ; DmOpenDatabaseByTypeCreator
        lea     10(sp), sp
        move.l  d0, $52044
        ; --- LstSetListChoices item array at $52080 ---
        pea     str_red
        move.l  (sp)+, $52080
        pea     str_green
        move.l  (sp)+, $52084
        pea     str_blue
        move.l  (sp)+, $52088
ah_draw:
        move.l  $52040, -(sp)   ; FrmDrawForm(form)
        sys     #$171
        addq.l  #4, sp
        cmp.w   #1000, d3
        bne     evloop
        ; --- markers (WinDrawChars, len 2) ---
        move.w  #90, -(sp)      ; MA at (8, 90)
        move.w  #8, -(sp)
        move.w  #2, -(sp)
        pea     str_ma
        sys     #$220
        lea     10(sp), sp
        move.w  #72, -(sp)      ; MB at (60, 72)
        move.w  #60, -(sp)
        move.w  #2, -(sp)
        pea     str_mb
        sys     #$220
        lea     10(sp), sp
        move.w  #130, -(sp)     ; MC at (114, 130)
        move.w  #114, -(sp)
        move.w  #2, -(sp)
        pea     str_mc
        sys     #$220
        lea     10(sp), sp
        move.w  #40, -(sp)      ; MD at (8, 40)
        move.w  #8, -(sp)
        move.w  #2, -(sp)
        pea     str_md
        sys     #$220
        lea     10(sp), sp
        bra     evloop

str_ma:         .dc.b   "MA", 0
str_mb:         .dc.b   "MB", 0
str_mc:         .dc.b   "MC", 0
str_md:         .dc.b   "MD", 0
str_two:        .dc.b   "Two", 0
str_newtitle:   .dc.b   "NEW TITLE", 0
str_title2:     .dc.b   "TITLE2", 0
str_newlbl:     .dc.b   "NEWLBL", 0
str_lbl2:       .dc.b   "LBL2", 0
str_red:        .dc.b   "Red", 0
str_green:      .dc.b   "Green", 0
str_blue:       .dc.b   "Blue", 0
str_dbname:     .dc.b   "CatTest", 0
