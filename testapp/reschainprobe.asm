; PARM OS 3.5 - open-resource-chain probe (ToDo 73).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
;
; The probe's own PRC carries a 'Tbmp' 2000 resource whose first four
; bytes are 'OWNB'. The harness installs two other apps next to it:
; Galax (Tbmp 2001/2002, no 2000) and PalmMJC (Tbmp 2000, different
; bytes). Per the Palm OS Programmer's Companion (Files and
; Databases, "Using the Resource Manager"), DmGetResource searches
; all OPEN resource databases starting with the most recently opened
; one, and DmGet1Resource searches only that first database --
; installed-but-closed apps are not in the chain at all.
;
; Call sequence (results block at $52000, counter at $52040, magic
; 'RCOK' at $52100; layout documented in test/resource-chain-test.js):
;   1. DmGetResource('Tbmp', 2000)   -> own bytes expected
;   2. DmGetResource('Tbmp', 2001)   -> NULL (only closed Galax has it)
;   3. DmGet1Resource('Tbmp', 2000)  -> own bytes expected
;   4. DmGet1Resource('Tbmp', 2001)  -> NULL
;   5. DmOpenDatabaseByTypeCreator('appl', 'PFga', readOnly)
;   6. DmGetResource('Tbmp', 2002)   -> Galax's (now open, in chain)
;   7. DmGet1Resource('Tbmp', 2002)  -> Galax's (most recently opened)
;   8. DmGet1Resource('Tbmp', 2000)  -> Galax's 2000 (only the chain
;      head is searched -- NOT the probe's own 'OWNB' copy)
;   9. DmGetResource('Tbmp', 2000)   -> Galax's 2000 again (the chain
;      starts with the most recently opened database)
;
; Documented prototypes (DataMgr.h):
;   MemHandle DmGetResource(DmResType type, DmResID resID)
;   MemHandle DmGet1Resource(DmResType type, DmResID resID)
;   DmOpenRef DmOpenDatabaseByTypeCreator(UInt32 type, UInt32 creator,
;            UInt16 mode)
;   MemPtr MemHandleLock(MemHandle h)                    (MemoryMgr.h)
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        clr.w   $52040          ; completed-call counter = 0
        ; ---- 1. DmGetResource('Tbmp', 2000) -> $52000, bytes -> $52004
        move.w  #2000, -(sp)
        move.l  #$54626D70, -(sp)       ; 'Tbmp'
        .dc.w   $4E4F, $A05F
        lea     6(sp), sp
        move.l  d0, $52000
        addq.w  #1, $52040
        beq     c2
        move.l  d0, -(sp)
        .dc.w   $4E4F, $A021            ; MemHandleLock
        lea     4(sp), sp
        movea.l d0, a0
        move.l  (a0), $52004
c2:
        ; ---- 2. DmGetResource('Tbmp', 2001) -> $52008 (expect 0)
        move.w  #2001, -(sp)
        move.l  #$54626D70, -(sp)
        .dc.w   $4E4F, $A05F
        lea     6(sp), sp
        move.l  d0, $52008
        addq.w  #1, $52040
        ; ---- 3. DmGet1Resource('Tbmp', 2000) -> $5200C, bytes -> $52010
        move.w  #2000, -(sp)
        move.l  #$54626D70, -(sp)
        .dc.w   $4E4F, $A060
        lea     6(sp), sp
        move.l  d0, $5200C
        addq.w  #1, $52040
        beq     c4
        move.l  d0, -(sp)
        .dc.w   $4E4F, $A021
        lea     4(sp), sp
        movea.l d0, a0
        move.l  (a0), $52010
c4:
        ; ---- 4. DmGet1Resource('Tbmp', 2001) -> $52014 (expect 0)
        move.w  #2001, -(sp)
        move.l  #$54626D70, -(sp)
        .dc.w   $4E4F, $A060
        lea     6(sp), sp
        move.l  d0, $52014
        addq.w  #1, $52040
        ; ---- 5. DmOpenDatabaseByTypeCreator('appl', 'PFga', 1) -> $52018
        move.w  #1, -(sp)               ; dmModeReadOnly
        move.l  #$50466761, -(sp)       ; 'PFga' (Galax)
        move.l  #$6170706C, -(sp)       ; 'appl'
        .dc.w   $4E4F, $A075
        lea     10(sp), sp
        move.l  d0, $52018
        addq.w  #1, $52040
        ; ---- 6. DmGetResource('Tbmp', 2002) -> $5201C, bytes -> $52020
        move.w  #2002, -(sp)
        move.l  #$54626D70, -(sp)
        .dc.w   $4E4F, $A05F
        lea     6(sp), sp
        move.l  d0, $5201C
        addq.w  #1, $52040
        beq     c7
        move.l  d0, -(sp)
        .dc.w   $4E4F, $A021
        lea     4(sp), sp
        movea.l d0, a0
        move.l  (a0), $52020
c7:
        ; ---- 7. DmGet1Resource('Tbmp', 2002) -> $52024 (expect == $5201C)
        move.w  #2002, -(sp)
        move.l  #$54626D70, -(sp)
        .dc.w   $4E4F, $A060
        lea     6(sp), sp
        move.l  d0, $52024
        addq.w  #1, $52040
        ; ---- 8. DmGet1Resource('Tbmp', 2000) -> $52028, bytes -> $52034
        move.w  #2000, -(sp)
        move.l  #$54626D70, -(sp)
        .dc.w   $4E4F, $A060
        lea     6(sp), sp
        move.l  d0, $52028
        addq.w  #1, $52040
        beq     c9
        move.l  d0, -(sp)
        .dc.w   $4E4F, $A021
        lea     4(sp), sp
        movea.l d0, a0
        move.l  (a0), $52034
c9:
        ; ---- 9. DmGetResource('Tbmp', 2000) -> $5202C, bytes -> $52030
        move.w  #2000, -(sp)
        move.l  #$54626D70, -(sp)
        .dc.w   $4E4F, $A05F
        lea     6(sp), sp
        move.l  d0, $5202C
        addq.w  #1, $52040
        beq     fin
        move.l  d0, -(sp)
        .dc.w   $4E4F, $A021
        lea     4(sp), sp
        movea.l d0, a0
        move.l  (a0), $52030
fin:
        move.l  #$52434F4B, $52100      ; 'RCOK'
        moveq   #0, d0
        rts
