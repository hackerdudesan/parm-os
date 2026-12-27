; PARM OS 3.5 - SysQSort ($A0AB) verification app (§4-83).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
; Exercises SysQSort with three array shapes and two degenerate
; calls, through real app-side comparison callbacks:
;   sort 1: 12 signed words (entrySize 2), context $12345678
;   sort 2: 9 records of 6 bytes (Int16 key + tag byte + padding),
;           context $DEADBEEF -- whole entries must move together
;   sort 3: 40 signed longs (entrySize 4) in descending order,
;           filled programmatically, context 0
;   degenerate: numEntries 0 and 1 must not invoke the comparator
; The comparators count their calls at $52004 and record the
; context they received ($52008 for words, $5200C for records);
; $52010 snapshots the call count after the degenerate calls.
; Results land in fixed RAM: words $51000, records $51100,
; longs $51200; completion magic 'QSOK' at $52000.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        ; copy the templates to fixed (even) RAM addresses
        lea     arr1src, a0
        movea.l #$51000, a1
        moveq   #24, d0         ; 12 words
cp1:    move.b  (a0)+, (a1)+
        subq.w  #1, d0
        bne     cp1
        lea     arr2src, a0
        movea.l #$51100, a1
        moveq   #54, d0         ; 9 records x 6 bytes
cp2:    move.b  (a0)+, (a1)+
        subq.w  #1, d0
        bne     cp2
        ; fill the long array: 180, 173, ..., -93 (40 entries)
        movea.l #$51200, a0
        moveq   #40, d1
        move.l  #180, d0
f3:     move.l  d0, (a0)+
        subq.l  #7, d0
        subq.w  #1, d1
        bne     f3
        ; degenerate calls first: the comparator must stay silent
        move.l  #$12345678, -(sp)       ; context
        pea     cmpWords                ; comparF
        move.w  #2, -(sp)               ; entrySize
        move.w  #0, -(sp)               ; numEntries = 0
        move.l  #$51000, -(sp)          ; baseP
        sys     #$AB                    ; SysQSort
        lea     16(sp), sp
        move.l  #$12345678, -(sp)
        pea     cmpWords
        move.w  #2, -(sp)
        move.w  #1, -(sp)               ; numEntries = 1
        move.l  #$51000, -(sp)
        sys     #$AB
        lea     16(sp), sp
        move.l  $52004, $52010          ; snapshot: comparator calls so far
        ; sort 1: the 12 signed words
        move.l  #$12345678, -(sp)
        pea     cmpWords
        move.w  #2, -(sp)
        move.w  #12, -(sp)
        move.l  #$51000, -(sp)
        sys     #$AB
        lea     16(sp), sp
        ; sort 2: the 9 key/tag records
        move.l  #$DEADBEEF, -(sp)
        pea     cmpRecs
        move.w  #6, -(sp)               ; entrySize
        move.w  #9, -(sp)
        move.l  #$51100, -(sp)
        sys     #$AB
        lea     16(sp), sp
        ; sort 3: the 40 descending longs
        move.l  #0, -(sp)               ; context
        pea     cmpLongs
        move.w  #4, -(sp)
        move.w  #40, -(sp)
        move.l  #$51200, -(sp)
        sys     #$AB
        lea     16(sp), sp
        move.l  #$51534F4B, $52000      ; 'QSOK'
        moveq   #0, d0
        rts

; Int16 (*)(const void *e1, const void *e2, Int32 context)
; stack: 4(sp)=e1, 8(sp)=e2, 12(sp)=context (0(sp) is the
; callback machinery's return sentinel).
cmpWords:
        addq.l  #1, $52004              ; call counter
        move.l  12(sp), $52008          ; context seen
        move.l  4(sp), a0
        move.l  8(sp), a1
        move.w  (a0), d0
        sub.w   (a1), d0
        ext.l   d0
        rts
cmpRecs:
        move.l  12(sp), $5200C          ; context seen
        move.l  4(sp), a0
        move.l  8(sp), a1
        move.w  (a0), d0
        sub.w   (a1), d0
        ext.l   d0
        rts
cmpLongs:
        move.l  4(sp), a0
        move.l  8(sp), a1
        move.l  (a0), d0
        cmp.l   (a1), d0
        bgt     clPos
        blt     clNeg
        moveq   #0, d0
        rts
clPos:  moveq   #1, d0
        rts
clNeg:  moveq   #-1, d0
        rts

        .align
arr1src:
        .dc.w   5, -3, 12, 0, 7, 7, -100, 42, 1, -3, 999, 256
arr2src:
        .dc.w   30
        .dc.b   65, 0, 0, 0
        .dc.w   -5
        .dc.b   66, 0, 0, 0
        .dc.w   30
        .dc.b   67, 0, 0, 0
        .dc.w   0
        .dc.b   68, 0, 0, 0
        .dc.w   -5
        .dc.b   69, 0, 0, 0
        .dc.w   77
        .dc.b   70, 0, 0, 0
        .dc.w   12
        .dc.b   71, 0, 0, 0
        .dc.w   30
        .dc.b   72, 0, 0, 0
        .dc.w   -40
        .dc.b   73, 0, 0, 0
