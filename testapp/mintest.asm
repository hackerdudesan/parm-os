; Minimal launch probe for a real Palm OS device: ignores the launch
; command entirely, draws a frame + string with default settings,
; then waits for appStopEvent. Event buffer lives on the stack.
        .org $100000
PilotMain:
        ; frame the screen (0,0,160,160) via a stack rectangle
        move.w  #0, -(sp)
        move.w  #0, -(sp)
        move.w  #160, -(sp)
        move.w  #160, -(sp)
        move.l  sp, -(sp)       ; rectP
        move.w  #1, -(sp)       ; frame type
        sys     #$21B           ; WinDrawRectangleFrame
        lea     14(sp), sp
        ; WinDrawChars("ZZZ", 3, 4, 4)
        move.w  #4, -(sp)
        move.w  #4, -(sp)
        move.w  #3, -(sp)
        lea     strZ, a0
        move.l  a0, -(sp)
        sys     #$220
        lea     10(sp), sp
        ; event loop: 32-byte buffer on the stack
        suba.l  #32, sp
evloop:
        move.l  #-1, -(sp)
        pea     8(sp)
        sys     #$11D           ; EvtGetEvent
        lea     8(sp), sp
        cmp.w   #22, (sp)
        beq     done
        bra     evloop
done:
        adda.l  #32, sp
        moveq   #0, d0
        rts
strZ:   .dc.b   "ZZZ", 0
