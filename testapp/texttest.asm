; PARM OS 3.5 - text rendering verification app (self-authored .prc).
; Draws a fixed battery of text cases with raw window/font traps so
; the exact pixels can be compared against a real Palm OS device:
; calibration frame + checkerboard, the four text fonts with width
; lines, text over black / checkerboard backgrounds, draw modes,
; inverted chars, swapped colors, WinEraseChars / WinInvertChars.
; The display depth is forced to __DEPTH__ (1 or 2) at startup via
; WinScreenMode; the token is substituted by buildTextPrc.
; Scratch: one MemPtrNew block kept in a4 (event buffer at 0(a4),
; rectangle at 32(a4), checker limits at 48(a4), depth var at
; 64(a4), entry stack pointer at 68(a4)). Absolute RAM scratch
; corrupts the heap on a real OS, so it is not used.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        move.l  #256, -(sp)     ; MemPtrNew(256) -> scratch block
        sys     #$013
        addq.l  #4, sp
        movea.l d0, a4
        move.l  sp, 68(a4)      ; entry stack pointer (see exitApp)
        ; WinScreenMode(Set, NULL, NULL, &depth, NULL)
        move.l  #__DEPTH__, 64(a4)
        move.l  #0, -(sp)       ; colorP
        lea     64(a4), a0
        move.l  a0, -(sp)       ; depthP
        move.l  #0, -(sp)       ; heightP
        move.l  #0, -(sp)       ; widthP
        move.w  #$300, -(sp)    ; op = winScreenModeSet (3, high byte)
        sys     #$33E
        lea     18(sp), sp
        bsr     drawAll
evloop:
        move.l  #-1, -(sp)      ; EvtGetEvent(evbuf, evtWaitForever)
        move.l  a4, -(sp)
        sys     #$11D
        lea     8(sp), sp
        move.w  (a4), d0        ; eType
        cmp.w   #22, d0         ; appStopEvent
        beq     exitApp
        bra     evloop
exitApp:
        movea.l 68(a4), sp
        moveq   #0, d0
        rts

drawAll:
        ; erase the whole screen (white background)
        move.w  #0, 32(a4)
        move.w  #0, 34(a4)
        move.w  #160, 36(a4)
        move.w  #160, 38(a4)
        bsr     eraseRect
        bsr     frameRect       ; calibration frame (0,0,160,160)
        ; checkerboard calibration block (126,2,28,28)
        move.w  #126, d1
        move.w  #2, d2
        move.w  #28, d3
        move.w  #28, d4
        bsr     checker
        ; solid square (40,2,16,16)
        move.w  #40, 32(a4)
        move.w  #2, 34(a4)
        move.w  #16, 36(a4)
        move.w  #16, 38(a4)
        bsr     drawRect
        ; frame square (64,2,16,16)
        move.w  #64, 32(a4)
        move.w  #2, 34(a4)
        move.w  #16, 36(a4)
        move.w  #16, 38(a4)
        bsr     frameRect
        ; ---- B1: std font + width line (text y=34, line y=46)
        moveq   #0, d0
        bsr     setFont
        lea     strS1(pc), a0
        move.w  #2, d1
        move.w  #34, d2
        bsr     drawStr
        lea     strS1(pc), a0
        bsr     strWidth
        move.w  d0, d3
        add.w   #1, d3          ; x2 = 2 + width - 1
        move.w  #2, d1
        move.w  #46, d2
        move.w  #46, d4
        bsr     drawLine
        ; ---- B2: bold font (text y=50, line y=62)
        moveq   #1, d0
        bsr     setFont
        lea     strS1(pc), a0
        move.w  #2, d1
        move.w  #50, d2
        bsr     drawStr
        lea     strS1(pc), a0
        bsr     strWidth
        move.w  d0, d3
        add.w   #1, d3
        move.w  #2, d1
        move.w  #62, d2
        move.w  #62, d4
        bsr     drawLine
        ; ---- B3: large font (text y=66, line y=81)
        moveq   #2, d0
        bsr     setFont
        lea     strS2(pc), a0
        move.w  #2, d1
        move.w  #66, d2
        bsr     drawStr
        lea     strS2(pc), a0
        bsr     strWidth
        move.w  d0, d3
        add.w   #1, d3
        move.w  #2, d1
        move.w  #81, d2
        move.w  #81, d4
        bsr     drawLine
        ; ---- B4: largeBold font (text y=84, line y=100)
        moveq   #7, d0
        bsr     setFont
        lea     strS2(pc), a0
        move.w  #2, d1
        move.w  #84, d2
        bsr     drawStr
        lea     strS2(pc), a0
        bsr     strWidth
        move.w  d0, d3
        add.w   #1, d3
        move.w  #2, d1
        move.w  #100, d2
        move.w  #100, d4
        bsr     drawLine
        ; ---- B5: black band (101..114), default text + inverted text
        move.w  #0, d1
        move.w  #101, d2
        move.w  #160, d3
        move.w  #14, d4
        bsr     setRect
        bsr     drawRect
        moveq   #0, d0
        bsr     setFont
        lea     strS1(pc), a0
        move.w  #2, d1
        move.w  #102, d2
        bsr     drawStr
        lea     strS1(pc), a0
        move.w  #84, d1
        move.w  #102, d2
        bsr     drawInvStr
        ; ---- B6: checker band (117..130), paint text + overlay text
        move.w  #0, d1
        move.w  #117, d2
        move.w  #160, d3
        move.w  #14, d4
        bsr     checker
        lea     strS1(pc), a0
        move.w  #2, d1
        move.w  #118, d2
        bsr     drawStr
        moveq   #4, d0          ; winOverlay
        bsr     setMode
        lea     strS1(pc), a0
        move.w  #84, d1
        move.w  #118, d2
        bsr     drawStr
        moveq   #0, d0          ; winPaint
        bsr     setMode
        ; ---- B7: inverted on white (x=2), swapped colors (x=84)
        lea     strS1(pc), a0
        move.w  #2, d1
        move.w  #134, d2
        bsr     drawInvStr
        moveq   #0, d0
        bsr     setTextColor    ; text color = white (index 0)
        move.w  #255, d0
        bsr     setBackColor    ; back color = black (index 255)
        lea     strS1(pc), a0
        move.w  #84, d1
        move.w  #134, d2
        bsr     drawStr
        move.w  #255, d0
        bsr     setTextColor    ; restore defaults
        moveq   #0, d0
        bsr     setBackColor
        ; ---- B8: WinInvertChars (x=2), WinEraseChars (x=60)
        lea     strS1(pc), a0
        move.w  #2, d1
        move.w  #148, d2
        bsr     drawStr
        lea     strS1(pc), a0
        moveq   #8, d0
        move.w  #2, d1
        move.w  #148, d2
        bsr     invertStrN
        lea     strS1(pc), a0
        move.w  #60, d1
        move.w  #148, d2
        bsr     drawStr
        lea     strS1(pc), a0
        moveq   #4, d0          ; erase the first 4 chars ("Agjp")
        move.w  #60, d1
        move.w  #148, d2
        bsr     eraseStrN
        rts

; ---- helpers ----
; in: d0 = font id. FntSetFont (byte arg in the high byte of its slot).
setFont:
        lsl.w   #8, d0
        move.w  d0, -(sp)
        sys     #$164
        addq.l  #2, sp
        rts
; in: d0 = WinDrawOperation. WinSetDrawMode (byte arg, high byte).
setMode:
        lsl.w   #8, d0
        move.w  d0, -(sp)
        sys     #$397
        addq.l  #2, sp
        rts
; in: d0 = palette index. WinSetTextColor (byte arg, high byte).
setTextColor:
        lsl.w   #8, d0
        move.w  d0, -(sp)
        sys     #$39A
        addq.l  #2, sp
        rts
; in: d0 = palette index. WinSetBackColor (byte arg, high byte).
setBackColor:
        lsl.w   #8, d0
        move.w  d0, -(sp)
        sys     #$399
        addq.l  #2, sp
        rts
; in: a0 = string, d1 = x, d2 = y. WinDrawChars. Clobbers d0, d3.
drawStr:
        move.l  a0, -(sp)       ; StrLen(str)
        sys     #$C7
        addq.l  #4, sp
        move.w  d0, d3          ; len
        move.w  d2, -(sp)       ; y
        move.w  d1, -(sp)       ; x
        move.w  d3, -(sp)       ; len
        move.l  a0, -(sp)       ; chars
        sys     #$220           ; WinDrawChars
        lea     10(sp), sp
        rts
; in: a0 = string, d1 = x, d2 = y. WinDrawInvertedChars. Clobbers d0, d3.
drawInvStr:
        move.l  a0, -(sp)
        sys     #$C7
        addq.l  #4, sp
        move.w  d0, d3
        move.w  d2, -(sp)
        move.w  d1, -(sp)
        move.w  d3, -(sp)
        move.l  a0, -(sp)
        sys     #$22A           ; WinDrawInvertedChars
        lea     10(sp), sp
        rts
; in: a0 = string, d0 = len, d1 = x, d2 = y. WinEraseChars.
eraseStrN:
        move.w  d2, -(sp)
        move.w  d1, -(sp)
        move.w  d0, -(sp)
        move.l  a0, -(sp)
        sys     #$221           ; WinEraseChars
        lea     10(sp), sp
        rts
; in: a0 = string, d0 = len, d1 = x, d2 = y. WinInvertChars.
invertStrN:
        move.w  d2, -(sp)
        move.w  d1, -(sp)
        move.w  d0, -(sp)
        move.l  a0, -(sp)
        sys     #$222           ; WinInvertChars
        lea     10(sp), sp
        rts
; in: a0 = string. out: d0 = FntCharsWidth in the current font.
strWidth:
        move.l  a0, -(sp)
        sys     #$C7
        addq.l  #4, sp
        move.w  d0, -(sp)       ; len
        move.l  a0, -(sp)       ; chars
        sys     #$16B           ; FntCharsWidth
        lea     6(sp), sp
        rts
; in: d1 = x1, d2 = y1, d3 = x2, d4 = y2. WinDrawLine.
drawLine:
        move.w  d4, -(sp)
        move.w  d3, -(sp)
        move.w  d2, -(sp)
        move.w  d1, -(sp)
        sys     #$213
        lea     8(sp), sp
        rts
; in: d1 = x, d2 = y, d3 = w, d4 = h. Stores the rect at 32(a4).
setRect:
        move.w  d1, 32(a4)
        move.w  d2, 34(a4)
        move.w  d3, 36(a4)
        move.w  d4, 38(a4)
        rts
; WinDrawRectangle on the rect at 32(a4).
drawRect:
        move.w  #0, -(sp)       ; cornerDiam
        lea     32(a4), a0
        move.l  a0, -(sp)       ; rectP
        sys     #$218
        lea     6(sp), sp
        rts
; WinEraseRectangle on the rect at 32(a4).
eraseRect:
        move.w  #0, -(sp)
        lea     32(a4), a0
        move.l  a0, -(sp)
        sys     #$219
        lea     6(sp), sp
        rts
; WinDrawRectangleFrame(rectangleFrame, rect at 32(a4)).
frameRect:
        lea     32(a4), a0
        move.l  a0, -(sp)       ; rectP
        move.w  #1, -(sp)       ; frame type
        sys     #$21B
        lea     6(sp), sp
        rts
; in: d1 = x0, d2 = y0, d3 = w, d4 = h. Fills the rect with a
; screen-aligned 1px checkerboard (WinDrawPixel where (x+y) is even).
checker:
        move.w  d1, 52(a4)      ; x0
        move.w  d1, d0
        add.w   d3, d0
        move.w  d0, 48(a4)      ; x1 = x0 + w
        move.w  d2, d0
        add.w   d4, d0
        move.w  d0, 50(a4)      ; y1 = y0 + h
        move.w  d2, d5          ; y
chkRow:
        move.w  52(a4), d6      ; x = x0
chkCol:
        move.w  d5, d0
        add.w   d6, d0
        and.w   #1, d0
        bne     chkSkip
        move.w  d5, -(sp)       ; WinDrawPixel(x, y)
        move.w  d6, -(sp)
        sys     #$383
        addq.l  #4, sp
chkSkip:
        addq.w  #1, d6
        cmp.w   48(a4), d6
        blt     chkCol
        addq.w  #1, d5
        cmp.w   50(a4), d5
        blt     chkRow
        rts

strS1:  .dc.b   "AgjpqyWM", 0
strS2:  .dc.b   "Agjpqy", 0
