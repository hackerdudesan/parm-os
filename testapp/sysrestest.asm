; PARM OS 3.5 - removed-System-resource verification app (§4-96).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
; Exercises the §4-96 detection with System.prc registered
; (the harness passes systemBytes + a removedSysRes list holding
; "Talt 10002" and "Talt 10001"):
;   DmGetResource('Talt', 10002)  -> 0, logged as removed
;   DmGetResource('Talt', 9999)   -> 0, NOT logged (not in the list)
;   DmGetResource('Talt', 10006)  -> handle (kept in System.prc)
;   DmGet1Resource('tSTR', 7777)  -> 0, NOT logged
;   DmGet1Resource('Talt', 10002) -> 0, logged as removed
;   FrmAlert(10002)               -> placeholder alert (button
;                                    labels from the list)
;   FrmAlert(10001)               -> placeholder alert, 3 labeled
;                                    buttons; harness taps button 2
;   FrmAlert(10006)               -> the real kept alert; harness
;                                    taps button 0
;   DmGetResource('cnty', 10000)  -> handle (in System.prc since
;                                    internal 335, ToDo 492;
;                                    ToDo 70 release; result at
;                                    $52024, after the alert slots)
; Results land at $52004..$52024 in call order; completion magic
; 'SROK' at $52000. Run without systemBytes/removedSysRes (harness
; boot B) every call misses silently and both alerts return 0 at
; once, which the same layout records.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        ; DmGetResource('Talt', 10002)
        move.w  #10002, -(sp)
        move.l  #$54616C74, -(sp)       ; 'Talt'
        sys     #$5F                    ; DmGetResource
        lea     6(sp), sp
        move.l  d0, $52004
        ; DmGetResource('Talt', 9999)
        move.w  #9999, -(sp)
        move.l  #$54616C74, -(sp)
        sys     #$5F
        lea     6(sp), sp
        move.l  d0, $52008
        ; DmGetResource('Talt', 10006) -- kept resource
        move.w  #10006, -(sp)
        move.l  #$54616C74, -(sp)
        sys     #$5F
        lea     6(sp), sp
        move.l  d0, $5200C
        ; DmGet1Resource('tSTR', 7777)
        move.w  #7777, -(sp)
        move.l  #$74535452, -(sp)       ; 'tSTR'
        sys     #$60                    ; DmGet1Resource
        lea     6(sp), sp
        move.l  d0, $52010
        ; DmGet1Resource('Talt', 10002)
        move.w  #10002, -(sp)
        move.l  #$54616C74, -(sp)
        sys     #$60
        lea     6(sp), sp
        move.l  d0, $52014
        ; FrmAlert(10002) -- placeholder in boot A, silent 0 in boot B
        move.w  #10002, -(sp)
        sys     #$192                   ; FrmAlert
        lea     2(sp), sp
        move.l  d0, $52018
        ; FrmAlert(10001)
        move.w  #10001, -(sp)
        sys     #$192
        lea     2(sp), sp
        move.l  d0, $5201C
        ; FrmAlert(10006) -- the real kept alert in boot A
        move.w  #10006, -(sp)
        sys     #$192
        lea     2(sp), sp
        move.l  d0, $52020
        ; DmGetResource('cnty', 10000) -- System.prc resource (ToDo 492)
        move.w  #10000, -(sp)
        move.l  #$636E7479, -(sp)       ; 'cnty'
        sys     #$5F                    ; DmGetResource
        lea     6(sp), sp
        move.l  d0, $52024
        move.l  #$53524F4B, $52000      ; 'SROK'
        moveq   #0, d0
        rts
