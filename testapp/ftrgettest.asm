; PARM OS 3.5 - FtrGet audit verification app (§4-110, ToDo 65).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
; Runs three batteries through the Feature Manager traps and records
; {err, value} pairs (value cell poisoned with $DEADBEEF before each
; FtrGet so a failure path that leaves the slot untouched is visible):
;   A at $50000: FtrGet('psys', n) for n in {0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,16,17,19,20,21,22}
;   C at $50300: display-depth tracking via WinScreenMode
;   B at $50200: FtrSet/FtrGet/FtrUnregister sequence (destroys 'psys'/1,
;                so it runs last)
; Completion magic 'FTRO' at $50400.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        ; ---- section A: direct 'psys' battery ----
        move.l  #$70737973, d6  ; 'psys'
        lea     nums, a0
        movea.l #$50000, a1
        moveq   #21, d7
a_loop: move.w  (a0)+, d5
        bsr     ftrget
        bsr     rec
        subq.w  #1, d7
        bne     a_loop
        ; ---- section C: depth tracking ----
        movea.l #$50300, a1
        move.l  #$70737973, d6
        moveq   #7, d5
        bsr     ftrget          ; boot depth
        bsr     rec
        move.l  #1, $4FFF8      ; depth cell (UInt32) = 1
        move.l  #0, -(sp)       ; enableColorP
        move.l  #$4FFF8, -(sp)  ; depthP
        move.l  #0, -(sp)       ; heightP
        move.l  #0, -(sp)       ; widthP
        move.w  #3, -(sp)       ; op = winScreenModeSet
        sys     #$33E           ; WinScreenMode
        lea     18(sp), sp
        andi.l  #$FFFF, d0
        bsr     recerr
        bsr     ftrget          ; depth after Set(1)
        bsr     rec
        move.l  #0, -(sp)
        move.l  #0, -(sp)
        move.l  #0, -(sp)
        move.l  #0, -(sp)
        move.w  #2, -(sp)       ; op = winScreenModeSetToDefaults
        sys     #$33E
        lea     18(sp), sp
        andi.l  #$FFFF, d0
        bsr     recerr
        bsr     ftrget          ; depth after SetToDefaults
        bsr     rec
        ; ---- section B: set/get/unregister sequence ----
        movea.l #$50200, a1
        move.l  #$74657374, d6  ; 'test'
        moveq   #7, d5
        move.l  #$12345678, d4
        bsr     ftrset          ; B0
        bsr     recerr
        bsr     ftrget          ; B1
        bsr     rec
        bsr     ftrunreg        ; B2
        bsr     recerr
        bsr     ftrget          ; B3
        bsr     rec
        bsr     ftrunreg        ; B4 (again)
        bsr     recerr
        move.l  #$70737973, d6  ; 'psys'
        moveq   #1, d5
        move.l  #$0BADF00D, d4
        bsr     ftrset          ; B5 shadow the ROM version
        bsr     recerr
        bsr     ftrget          ; B6
        bsr     rec
        bsr     ftrunreg        ; B7
        bsr     recerr
        bsr     ftrget          ; B8: real OS does NOT restore the built-in
        bsr     rec
        move.l  #0, -(sp)       ; B9: FtrGet('psys',1,NULL)
        move.w  #1, -(sp)
        move.l  #$70737973, -(sp)
        sys     #$27B
        lea     10(sp), sp
        andi.l  #$FFFF, d0
        bsr     recerr
        move.l  #$70737973, d6  ; B10: unregister a built-in never FtrSet
        moveq   #3, d5
        bsr     ftrunreg
        bsr     recerr
        move.l  #$7A7A7A7A, d6  ; B11: unknown creator 'zzzz'
        moveq   #0, d5
        bsr     ftrget
        bsr     rec
        move.l  #$4654524F, $50400      ; 'FTRO'
        moveq   #0, d0
        rts
; ftrget: d6=creator, d5=num -> d0=err, scratch value at $4FFFC
ftrget: move.l  #$DEADBEEF, $4FFFC
        move.l  #$4FFFC, -(sp)
        move.w  d5, -(sp)
        move.l  d6, -(sp)
        sys     #$27B           ; FtrGet
        lea     10(sp), sp
        andi.l  #$FFFF, d0
        rts
; ftrset: d6=creator, d5=num, d4=value -> d0=err
ftrset: move.l  d4, -(sp)
        move.w  d5, -(sp)
        move.l  d6, -(sp)
        sys     #$27C           ; FtrSet
        lea     10(sp), sp
        andi.l  #$FFFF, d0
        rts
; ftrunreg: d6=creator, d5=num -> d0=err
ftrunreg: move.w d5, -(sp)
        move.l  d6, -(sp)
        sys     #$27A           ; FtrUnregister
        lea     6(sp), sp
        andi.l  #$FFFF, d0
        rts
; rec: store {err, scratch value} at (a1)+
rec:    move.l  d0, (a1)+
        move.l  $4FFFC, (a1)+
        rts
; recerr: store {err, 0} at (a1)+
recerr: move.l  d0, (a1)+
        move.l  #0, (a1)+
        rts
nums:   .dc.w   0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 20, 21, 22
