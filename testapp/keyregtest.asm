; PARM OS 3.5 - hardware key-state byte verification app (§4-111, ToDo 62).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
; Polls the hardware key-state byte the way first-generation-machine
; apps do -- move.b $F419.w (abs.W sign-extends to the DragonBall
; register window) -- and also via a 32-bit absolute pointer, copying
; every sample into two 64-byte rings at $50000 (abs.W samples) and
; $50080 (pointer samples) so the host test can watch the byte follow
; the live key state. Never exits; the host stops the CPU.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        movea.l #$50000, a0     ; abs.W ring cursor
        movea.l #$50080, a1     ; pointer ring cursor
        movea.l #$FFFFF419, a2  ; the register, as a full 32-bit address
loop:   move.b  $F419.w, d0
        move.b  d0, (a0)+
        move.b  (a2), d0
        move.b  d0, (a1)+
        cmpa.l  #$50040, a0
        blo     nowrap
        movea.l #$50000, a0
        movea.l #$50080, a1
nowrap: bra     loop
