; PARM OS 3.5 - SysGetTrapAddress ($A093) verification app (§4-97).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
; The hardware existence-test pattern is:
;   SysGetTrapAddress(t) != SysGetTrapAddress(sysTrapSysUnimplemented)
; This app records the returned addresses for six trap numbers at
; $52004..$52018 and writes the completion magic 'GTAK' at $52000:
;   $52004  $A0CF StrToLower          (implemented)
;   $52008  $A08A SysUnimplemented    (the unimplemented address itself)
;   $5200C  $A019 MemPtrCardNo        (unimplemented; $A092 SysSetTrapAddress was the example until §4-198 implemented it)
;   $52010  $A0CF StrToLower again    (stability: same as $52004)
;   $52014  $A0C5 StrCopy             (implemented, distinct)
;   $52018  $A093 SysGetTrapAddress   (itself, implemented)
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        move.w  #$A0CF, -(sp)
        sys     #$93            ; SysGetTrapAddress
        addq.l  #2, sp
        move.l  d0, $52004
        move.w  #$A08A, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $52008
        move.w  #$A019, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $5200C
        move.w  #$A0CF, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $52010
        move.w  #$A0C5, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $52014
        move.w  #$A093, -(sp)
        sys     #$93
        addq.l  #2, sp
        move.l  d0, $52018
        move.l  #$4754414B, $52000      ; 'GTAK'
        moveq   #0, d0
        rts
