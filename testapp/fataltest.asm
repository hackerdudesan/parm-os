; PARM OS 3.5 - deliberate SysFatalAlert app (§4-97).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
; Calls SysFatalAlert at boot so the machine ends in the §4-60 fatal
; stop. Used by reset-page-test as its halted-app fixture: until
; §4-97 that role was filled by MiniGolf, which fatal-stopped on
; SysGetTrapAddress under the §4-61 policy; with $A093 implemented
; MiniGolf boots normally, so the halt now comes from the app's own
; fatal alert, exactly as on hardware.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        lea     msg, a0
        move.l  a0, -(sp)       ; message
        sys     #$AD            ; SysFatalAlert
        moveq   #0, d0          ; never reached: the trap halts the CPU
        rts

        .align
msg:    .dc.b   "FatalTest deliberate fatal alert", 0
