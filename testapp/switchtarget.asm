; PARM OS 3.5 - SysUIAppSwitch target probe (ToDos 26/69).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
; On a normal launch it writes magic 'TGT!' ($54475421) at $54000,
; proving the app actually became the running app after the switch.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        move.l  #$54475421, $54000      ; 'TGT!'
        moveq   #0, d0
        rts
