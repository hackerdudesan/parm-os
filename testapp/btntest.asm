; PARM OS 3.5 - button frame verification app (self-authored .prc).
; Forces the display depth to __DEPTH__ (1 or 2) via WinScreenMode,
; then shows a two-button FrmAlert (tALT 1000). Alert buttons are
; ordinary OS-drawn plain buttons, so the alert's button frames can
; be measured pixel-exact against a real Palm OS device at each
; depth. Scratch: one MemPtrNew block kept in a4 (depth var at
; 64(a4), entry stack pointer at 68(a4)).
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
        move.l  sp, 68(a4)      ; entry stack pointer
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
        ; FrmAlert(1000)
        move.w  #1000, -(sp)
        sys     #$192
        addq.l  #2, sp
        movea.l 68(a4), sp
        moveq   #0, d0
        rts
