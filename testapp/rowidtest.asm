; PARM OS 3.5 - TblGetRowID uniform-semantics verification app
; (§4-86). Creator 'RWID' -- deliberately NOT one of the PIM
; creators. Until §4-85, TblGetRowID ($A1DD) and the TableType
; struct sync served the clean UInt16 row ID (idClean, the word at
; TblSetRowID's stack slot) only to the four PIM apps and the raw
; residue-tainted 32-bit slot value to everyone else. §4-86 removed
; that gate at the user's instruction: the UInt16 is the hardware
; semantics, for every app.
; This app plants a known residue word ($BEEF / $00AA) in the word
; following the id argument, so TblSetRowID's raw slot value comes
; out as id<<16|residue; TblGetRowID must still return the bare
; UInt16. Results in fixed RAM: row 0 Get result $52000, row 1 Get
; result $52004, completion magic 'RWOK' at $52008, form ptr
; $52010, table ptr $52014. The JS side also checks the synced
; TableType struct's row-ID words after TblDrawTable.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        move.w  #1000, -(sp)    ; FrmInitForm(1000)
        sys     #$16F
        addq.l  #2, sp
        move.l  d0, $52010      ; formP
        move.l  d0, -(sp)       ; FrmSetActiveForm(formP)
        sys     #$174
        addq.l  #4, sp
        move.w  #1010, -(sp)    ; FrmGetObjectIndex(formP, 1010)
        move.l  $52010, -(sp)
        sys     #$180
        lea     6(sp), sp
        move.w  d0, -(sp)       ; FrmGetObjectPtr(formP, index)
        move.l  $52010, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $52014      ; tableP
        ; TblSetRowID(tableP, 0, 0x1234) with residue $BEEF planted
        ; in the word after the id argument (arg offset 8).
        move.w  #$BEEF, -(sp)
        move.w  #$1234, -(sp)
        move.w  #0, -(sp)
        move.l  $52014, -(sp)
        sys     #$1DE
        lea     10(sp), sp
        ; TblSetRowID(tableP, 1, 0x0007) with residue $00AA.
        move.w  #$00AA, -(sp)
        move.w  #$0007, -(sp)
        move.w  #1, -(sp)
        move.l  $52014, -(sp)
        sys     #$1DE
        lea     10(sp), sp
        ; TblGetRowID(tableP, 0) -> $52000
        move.w  #0, -(sp)
        move.l  $52014, -(sp)
        sys     #$1DD
        lea     6(sp), sp
        move.l  d0, $52000
        ; TblGetRowID(tableP, 1) -> $52004
        move.w  #1, -(sp)
        move.l  $52014, -(sp)
        sys     #$1DD
        lea     6(sp), sp
        move.l  d0, $52004
        ; TblDrawTable(tableP): forces the TableType struct sync.
        move.l  $52014, -(sp)
        sys     #$1CA
        addq.l  #4, sp
        move.l  #$52574F4B, $52008      ; 'RWOK'
        moveq   #0, d0
        rts
