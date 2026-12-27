; PARM OS 3.5 - AppInfo heap-integrity verification app (ToDo 64).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
;
; Question: can the Heap.resizeInPlace grow-absorb defect (ToDo 63,
; §4-116) destroy a database AppInfo block? This app builds the
; exact geometry around a REAL AppInfo block using only OS traps:
;
;   [G: 32-byte handle][X: 64-byte handle][A: 640-byte DmNewHandle]
;
; A is filled with a byte copy of the genuine AddressDB AppInfo
; block (read through DmGetAppInfoID from the AddressDB the host
; seeded into this instance) and attached as the AppInfo of a new
; database "AppInfoDB" via DmSetDatabaseInfo -- so A is an AppInfo
; block in every sense the OS recognises. Then:
;   MemHandleFree(X)            -> a 64-byte free block before A
;   MemHandleResize(G, 92)      -> grow by 60, absorbing the free
;                                  block (remainder 4 < 8): pre-fix
;                                  G claims 92+64=156 bytes and
;                                  overlaps A's first 60 bytes;
;                                  post-fix G claims 32+64=96.
;   MemHandleFree(G)            -> pre-fix the freed span covers
;                                  A's head; post-fix it ends at A.
;   MemHandleNew(96) + (16)     -> the 16-byte chunk lands exactly
;                                  on A's head pre-fix; writing a
;                                  marker into it stomps the AppInfo
;                                  bytes (category labels area).
; Results are left at $50000 for the host test:
;   $50000 'AIOK' magic (long)
;   $50004 adjacency flag (word): 1 when X==G+32 and A==X+64
;   $50006 stage reached (word)
;   $50008 handle G (long), $5000C handle A (long)
;   $50010 addr G, $50014 addr X, $50018 addr A (longs)
;   $5001C MemHandleSize(G) after the resize (long)
;   $50020 addr H1, $50024 addr H2 (longs)
;   $50028 H2-landed-on-A flag (word)
;   $5002A diff count of A[0..64) vs the genuine copy (word)
;   $5002C resize err (word), $5002E DmSetDatabaseInfo err (word)
;   $50030 DmGetAppInfoID(AppInfoDB) at the end (long)
;   $50034 DmCreateDatabase err (word)
;   $50040 copy of A[0..32) taken at the end
; Scratch: genuine AppInfo copy at $51000; variables at $52000.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_main
        moveq   #0, d0
        rts
pm_main:
        move.w  #1, $50006
        ; ---- open the genuine AddressDB, copy its AppInfo ----
        move.w  #3, -(sp)       ; DmOpenDatabaseByTypeCreator('DATA','addr',readWrite)
        move.l  #$61646472, -(sp)
        move.l  #$44415441, -(sp)
        sys     #$75
        lea     10(sp), sp
        move.l  d0, $52000      ; refA
        tst.l   d0
        beq     pm_fail
        move.l  d0, -(sp)       ; DmGetAppInfoID(refA)
        sys     #$7C
        addq.l  #4, sp
        move.l  d0, $52004      ; genuine AppInfo handle
        tst.l   d0
        beq     pm_fail
        move.l  d0, -(sp)       ; MemHandleLock(hAI)
        sys     #$21
        addq.l  #4, sp
        move.l  d0, $52008      ; pAI
        tst.l   d0
        beq     pm_fail
        movea.l d0, a0
        movea.l #$51000, a1
        move.w  #640, d7
cp1:    move.b  (a0)+, (a1)+
        subq.w  #1, d7
        bne     cp1
        move.l  $52004, -(sp)   ; MemHandleUnlock(hAI)
        sys     #$22
        addq.l  #4, sp
        move.w  #2, $50006
        ; ---- create AppInfoDB ----
        move.w  #0, -(sp)       ; DmCreateDatabase(0, name, 'AITD', 'DATA', false)
        move.l  #$44415441, -(sp)
        move.l  #$41495444, -(sp)
        pea     dbname
        move.w  #0, -(sp)
        sys     #$41
        lea     16(sp), sp
        move.w  d0, $50034
        tst.w   d0
        bne     pm_fail
        pea     dbname          ; DmFindDatabase(0, name) -> dbID
        move.w  #0, -(sp)
        sys     #$45
        lea     6(sp), sp
        move.l  d0, $5200C      ; dbID
        tst.l   d0
        beq     pm_fail
        move.w  #3, -(sp)       ; DmOpenDatabaseByTypeCreator('DATA','AITD',readWrite)
        move.l  #$41495444, -(sp)
        move.l  #$44415441, -(sp)
        sys     #$75
        lea     10(sp), sp
        move.l  d0, $52010      ; ref
        tst.l   d0
        beq     pm_fail
        move.w  #3, $50006
        ; ---- G = MemHandleNew(32) ----
        move.l  #32, -(sp)
        sys     #$1E
        addq.l  #4, sp
        move.l  d0, $52014      ; hG
        move.l  d0, $50008
        tst.l   d0
        beq     pm_fail
        ; ---- X = MemHandleNew(64) ----
        move.l  #64, -(sp)
        sys     #$1E
        addq.l  #4, sp
        move.l  d0, $52018      ; hX
        tst.l   d0
        beq     pm_fail
        ; ---- A = DmNewHandle(ref, 640) ----
        move.l  #640, -(sp)
        move.l  $52010, -(sp)
        sys     #$59
        lea     8(sp), sp
        move.l  d0, $5201C      ; hA
        move.l  d0, $5000C
        tst.l   d0
        beq     pm_fail
        move.w  #4, $50006
        ; ---- record chunk addresses ----
        move.l  $52014, -(sp)
        sys     #$21
        addq.l  #4, sp
        move.l  d0, $52020      ; pG
        move.l  d0, $50010
        move.l  $52014, -(sp)
        sys     #$22
        addq.l  #4, sp
        move.l  $52018, -(sp)
        sys     #$21
        addq.l  #4, sp
        move.l  d0, $52024      ; pX
        move.l  d0, $50014
        move.l  $52018, -(sp)
        sys     #$22
        addq.l  #4, sp
        move.l  $5201C, -(sp)
        sys     #$21
        addq.l  #4, sp
        move.l  d0, $52028      ; pA
        move.l  d0, $50018
        move.l  $5201C, -(sp)
        sys     #$22
        addq.l  #4, sp
        ; ---- adjacency: X == G+32 and A == X+64 ----
        move.l  $52020, d0
        add.l   #32, d0
        cmp.l   $52024, d0
        bne     noadj
        move.l  $52024, d0
        add.l   #64, d0
        cmp.l   $52028, d0
        bne     noadj
        move.w  #1, $50004
noadj:
        ; ---- fill A with the genuine AppInfo bytes ----
        move.l  $5201C, -(sp)
        sys     #$21
        addq.l  #4, sp
        movea.l d0, a1
        movea.l #$51000, a0
        move.w  #640, d7
cp2:    move.b  (a0)+, (a1)+
        subq.w  #1, d7
        bne     cp2
        move.l  $5201C, -(sp)
        sys     #$22
        addq.l  #4, sp
        move.w  #5, $50006
        ; ---- attach A as AppInfoDB's AppInfo ----
        move.l  $5201C, -(sp)   ; MemHandleToLocalID(hA) (identity here)
        sys     #$20
        addq.l  #4, sp
        move.l  d0, $52038      ; appInfoLocal
        move.l  #0, -(sp)       ; creatorP
        move.l  #0, -(sp)       ; typeP
        move.l  #0, -(sp)       ; sortInfoIDP
        pea     $52038          ; appInfoIDP
        move.l  #0, -(sp)       ; modNumP
        move.l  #0, -(sp)       ; bckUpDateP
        move.l  #0, -(sp)       ; modDateP
        move.l  #0, -(sp)       ; crDateP
        move.l  #0, -(sp)       ; versionP
        move.l  #0, -(sp)       ; attributesP
        move.l  #0, -(sp)       ; nameP
        move.l  $5200C, -(sp)   ; dbID
        move.w  #0, -(sp)       ; cardNo
        sys     #$47            ; DmSetDatabaseInfo
        lea     50(sp), sp
        move.w  d0, $5002E
        move.w  #6, $50006
        ; ---- free X: a 64-byte free block directly before A ----
        move.l  $52018, -(sp)
        sys     #$2B            ; MemHandleFree(hX)
        addq.l  #4, sp
        ; ---- grow G by 60 (32 -> 92), absorbing the free block ----
        move.l  #92, -(sp)
        move.l  $52014, -(sp)
        sys     #$33            ; MemHandleResize(hG, 92)
        lea     8(sp), sp
        move.w  d0, $5002C
        move.l  $52014, -(sp)
        sys     #$2D            ; MemHandleSize(hG)
        addq.l  #4, sp
        move.l  d0, $5001C
        move.w  #7, $50006
        ; ---- free G: pre-fix the span now covers A's head ----
        move.l  $52014, -(sp)
        sys     #$2B
        addq.l  #4, sp
        ; ---- carve the span: H1 = MemHandleNew(96) ----
        move.l  #96, -(sp)
        sys     #$1E
        addq.l  #4, sp
        move.l  d0, $5202C      ; hH1
        tst.l   d0
        beq     pm_fail
        move.l  d0, -(sp)
        sys     #$21
        addq.l  #4, sp
        move.l  d0, $50020      ; pH1
        move.l  $5202C, -(sp)
        sys     #$22
        addq.l  #4, sp
        ; ---- H2 = MemHandleNew(16): lands on A's head pre-fix ----
        move.l  #16, -(sp)
        sys     #$1E
        addq.l  #4, sp
        move.l  d0, $52030      ; hH2
        tst.l   d0
        beq     pm_fail
        move.l  d0, -(sp)
        sys     #$21
        addq.l  #4, sp
        move.l  d0, $52034      ; pH2
        move.l  d0, $50024
        cmp.l   $52028, d0
        bne     notona
        move.w  #1, $50028
notona:
        ; ---- write the marker through H2 ----
        movea.l $52034, a0
        moveq   #16, d7
wr:     move.b  #$EE, (a0)+
        subq.w  #1, d7
        bne     wr
        move.l  $52030, -(sp)
        sys     #$22
        addq.l  #4, sp
        move.w  #8, $50006
        ; ---- read back: DmGetAppInfoID + compare A[0..64) ----
        move.l  $52010, -(sp)
        sys     #$7C            ; DmGetAppInfoID(ref)
        addq.l  #4, sp
        move.l  d0, $50030
        move.l  $5201C, -(sp)
        sys     #$21
        addq.l  #4, sp
        movea.l d0, a0
        movea.l #$51000, a1
        movea.l #$50040, a2
        moveq   #0, d6          ; diff count
        move.w  #64, d7
cmp64:  move.b  (a0), d0
        cmp.b   (a1), d0
        beq     same
        addq.w  #1, d6
same:   move.b  (a0)+, (a2)+
        addq.l  #1, a1
        subq.w  #1, d7
        bne     cmp64
        move.w  d6, $5002A
        move.l  $5201C, -(sp)
        sys     #$22
        addq.l  #4, sp
        ; ---- close both databases ----
        move.l  $52010, -(sp)
        sys     #$4A            ; DmCloseDatabase(ref)
        addq.l  #4, sp
        move.l  $52000, -(sp)
        sys     #$4A            ; DmCloseDatabase(refA)
        addq.l  #4, sp
        move.w  #9, $50006
        move.l  #$41494F4B, $50000      ; 'AIOK'
        moveq   #0, d0
        rts
pm_fail:
        move.l  #$4641494C, $50000      ; 'FAIL'
        moveq   #1, d0
        rts
dbname:
        .dc.b "AppInfoDB", 0
