; PARM OS 3.5 - StrToLower ($A0CF) verification app (§4-94).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
; StrToLower(dst, src) copies src to dst folding upper case to
; lower case and returns dst. Cases:
;   1: separate buffers -- "HeLLo WORLD! 123 XyZ" -> $51100,
;      source at $51000 must stay untouched; return value recorded
;   2: in place (dst == src) -- "AbC dEf" at $51200
;   3: empty string at $51300 (dst == src)
;   4: already lower case with digits/symbols at $51400 -> $51500
; Return values land at $52004/$52008/$5200C/$52010 in case order;
; completion magic 'SLOK' at $52000.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        ; case 1: separate buffers
        lea     src1, a0
        movea.l #$51000, a1
        moveq   #21, d0         ; 20 chars + NUL
cp1:    move.b  (a0)+, (a1)+
        subq.w  #1, d0
        bne     cp1
        move.l  #$51000, -(sp)  ; src
        move.l  #$51100, -(sp)  ; dst
        sys     #$CF            ; StrToLower
        lea     8(sp), sp
        move.l  d0, $52004
        ; case 2: in place
        lea     src2, a0
        movea.l #$51200, a1
        moveq   #8, d0          ; 7 chars + NUL
cp2:    move.b  (a0)+, (a1)+
        subq.w  #1, d0
        bne     cp2
        move.l  #$51200, -(sp)
        move.l  #$51200, -(sp)
        sys     #$CF
        lea     8(sp), sp
        move.l  d0, $52008
        ; case 3: empty string
        move.b  #0, $51300
        move.l  #$51300, -(sp)
        move.l  #$51300, -(sp)
        sys     #$CF
        lea     8(sp), sp
        move.l  d0, $5200C
        ; case 4: nothing to fold
        lea     src4, a0
        movea.l #$51400, a1
        moveq   #10, d0         ; 9 chars + NUL
cp4:    move.b  (a0)+, (a1)+
        subq.w  #1, d0
        bne     cp4
        move.l  #$51400, -(sp)
        move.l  #$51500, -(sp)
        sys     #$CF
        lea     8(sp), sp
        move.l  d0, $52010
        move.l  #$534C4F4B, $52000      ; 'SLOK'
        moveq   #0, d0
        rts

        .align
src1:   .dc.b   "HeLLo WORLD! 123 XyZ", 0
src2:   .dc.b   "AbC dEf", 0
src4:   .dc.b   "abc 123 !", 0
