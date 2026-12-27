; Launch bisect probe: draws a digit marker after each stage so a
; Fatal Alert screenshot shows how far execution got.
;  '0' at (0,0)  = entry reached
;  '1' at (8,0)  = WinDrawRectangleFrame survived
;  '2' at (16,0) = WinDrawChars survived
;  '3' at (24,0) = first EvtGetEvent survived
        .org $100000
PilotMain:
        move.w  #'0', d0
        moveq   #0, d1
        bsr     mark
        ; WinDrawRectangleFrame(rectangleFrame, rect at stack)
        move.w  #0, -(sp)
        move.w  #0, -(sp)
        move.w  #160, -(sp)
        move.w  #160, -(sp)
        move.l  sp, -(sp)
        move.w  #1, -(sp)
        sys     #$21B
        lea     14(sp), sp
        move.w  #'1', d0
        moveq   #8, d1
        bsr     mark
        ; WinDrawChars("ZZZ", 3, 4, 4)
        move.w  #4, -(sp)
        move.w  #4, -(sp)
        move.w  #3, -(sp)
        lea     strZ, a0
        move.l  a0, -(sp)
        sys     #$220
        lea     10(sp), sp
        move.w  #'2', d0
        move.w  #16, d1
        bsr     mark
        ; event loop (buffer on stack, pointer kept in a5)
        suba.l  #32, sp
        lea     (sp), a5
evloop:
        move.l  #-1, -(sp)
        move.l  a5, -(sp)
        sys     #$11D
        lea     8(sp), sp
        move.w  #'3', d0
        move.w  #24, d1
        bsr     mark
        cmp.w   #22, (a5)
        beq     done
        bra     evloop
done:
        adda.l  #32, sp
        moveq   #0, d0
        rts
; in: d0 = char, d1 = x. WinDrawChar(ch, x, 0).
mark:
        move.w  #0, -(sp)       ; y
        move.w  d1, -(sp)       ; x
        move.w  d0, -(sp)       ; ch
        sys     #$350
        lea     6(sp), sp
        rts
strZ:   .dc.b   "ZZZ", 0
