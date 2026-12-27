; PARM OS 3.5 - phase 2 verification app (source for a self-authored .prc)
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
; Exercises: MemPtrNew, StrCopy, StrCat, StrLen, MemMove, MemHandleNew,
; MemHandleSize, MemHandleLock, MemHandleUnlock, MemHandleFree, MemSet,
; MemPtrSize, StrCompare, StrIToA, StrAToI, MemChunkFree (= MemPtrFree),
; plus one deliberately unimplemented trap (SysReserved1 $A346) to prove
; the dispatcher logs it and keeps running.
; Results are written to $50000 for the host test to inspect.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        ; p = MemPtrNew(64)
        move.l  #64, -(sp)
        sys     #$13
        addq.l  #4, sp
        tst.l   d0
        beq     pm_fail
        movea.l d0, a2          ; a2 = p
        ; StrCopy(p, msg)
        pea     msg
        move.l  a2, -(sp)
        sys     #$C5
        lea     8(sp), sp
        ; StrCat(p, exclam)
        pea     exclam
        move.l  a2, -(sp)
        sys     #$C6
        lea     8(sp), sp
        ; StrLen(p) -> expect 9
        move.l  a2, -(sp)
        sys     #$C7
        addq.l  #4, sp
        move.l  d0, $50004
        ; MemMove($50010, p, 12)
        move.l  #12, -(sp)
        move.l  a2, -(sp)
        move.l  #$50010, -(sp)
        sys     #$26
        lea     12(sp), sp
        ; h = MemHandleNew(32)
        move.l  #32, -(sp)
        sys     #$1E
        addq.l  #4, sp
        tst.l   d0
        beq     pm_fail
        movea.l d0, a3          ; a3 = h
        ; MemHandleSize(h) -> expect 32
        move.l  a3, -(sp)
        sys     #$2D
        addq.l  #4, sp
        move.l  d0, $50038
        ; q = MemHandleLock(h)
        move.l  a3, -(sp)
        sys     #$21
        addq.l  #4, sp
        move.l  d0, $5003C
        tst.l   d0
        beq     pm_fail
        movea.l d0, a4          ; a4 = q
        ; StrCopy(q, hmsg)
        pea     hmsg
        move.l  a4, -(sp)
        sys     #$C5
        lea     8(sp), sp
        ; MemMove($50040, q, 12)
        move.l  #12, -(sp)
        move.l  a4, -(sp)
        move.l  #$50040, -(sp)
        sys     #$26
        lea     12(sp), sp
        ; MemHandleUnlock(h), MemHandleFree(h)
        move.l  a3, -(sp)
        sys     #$22
        addq.l  #4, sp
        move.l  a3, -(sp)
        sys     #$2B
        addq.l  #4, sp
        ; MemSet(p, 4, $AA) - a UInt8 arg travels in the HIGH byte of its
        ; word slot (real CodeWarrior byte pushes land there; verified
        ; against BigClock, whose MemSet value byte sits at sp+8 with
        ; garbage in the low byte)
        move.w  #$AA00, -(sp)
        move.l  #4, -(sp)
        move.l  a2, -(sp)
        sys     #$27
        lea     10(sp), sp
        move.b  (a2), d0
        move.b  d0, $50030
        ; MemPtrSize(p) -> expect 64
        move.l  a2, -(sp)
        sys     #$16
        addq.l  #4, sp
        move.l  d0, $50034
        ; StrCompare("ABC", "ABD") -> expect -1
        pea     sabd
        pea     sabc
        sys     #$C8
        lea     8(sp), sp
        move.l  d0, $50008
        ; StrIToA($50020, -12345)
        move.l  #-12345, -(sp)
        move.l  #$50020, -(sp)
        sys     #$C9
        lea     8(sp), sp
        ; StrAToI("-777") -> expect -777
        pea     neg777
        sys     #$CE
        addq.l  #4, sp
        move.l  d0, $5000C
        ; unimplemented-trap probe: SerialDispatch (logged, returns 0)
        sys     #$346
        ; MemPtrFree(p) == MemChunkFree trap
        move.l  a2, -(sp)
        sys     #$12
        addq.l  #4, sp
        move.l  #$4E504F4B, $50000      ; magic "NPOK"
        moveq   #0, d0
        rts
pm_fail:
        moveq   #1, d0
        rts
msg:    .dc.b    "NEIRO-OS", 0, 0
exclam: .dc.b    "!", 0
sabc:   .dc.b    "ABC", 0
sabd:   .dc.b    "ABD", 0
hmsg:   .dc.b    "VIA-HANDLE", 0, 0
neg777: .dc.b    "-777", 0, 0
