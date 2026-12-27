; PARM OS 3.5 - SysUIAppSwitch probe (ToDos 26/69).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
;
; Reads the target database's LocalID from $53F00 (the test harness
; writes it there after registering the target as an installed app)
; and asks the OS to switch to it:
;   Err SysUIAppSwitch(UInt16 cardNo, LocalID dbID, UInt16 cmd,
;                      MemPtr cmdPBP)   (SystemMgr.h)
; with cmd = sysAppLaunchCmdNormalLaunch (0) and cmdPBP = NULL.
; The Err result lands at $52000 and magic 'SWOK' at $52100. The
; documented behaviour is a real switch: this app receives an
; appStopEvent and the named app starts -- the harness observes
; PalmOS.launchRequest and then launches the target itself, the way
; the host page does.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        clr.l   -(sp)           ; cmdPBP = NULL
        move.w  #0, -(sp)       ; cmd = sysAppLaunchCmdNormalLaunch
        move.l  $53F00, -(sp)   ; dbID (harness-written)
        move.w  #0, -(sp)       ; cardNo
        .dc.w   $4E4F, $A0A7
        lea     12(sp), sp
        move.w  d0, $52000
        move.l  #$53574F4B, $52100      ; 'SWOK'
        moveq   #0, d0
        rts
