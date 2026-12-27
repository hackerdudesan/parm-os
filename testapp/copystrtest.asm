; PARM OS 3.5 - SysCopyStringResource ($A0BC) argument-order probe (ToDo 49).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
;
; The probe app carries tSTR 3000 = "HELLO-STRING-3000" and copies it twice:
;   Buffer A ($51000) via the OLD Parm reading order: the caller pushes the
;     pointer first, then the ID word, so the stack is [id @+0][ptr @+2].
;   Buffer B ($51100) via the DOCUMENTED order (Palm OS SDK Reference,
;     Developing Palm OS 3.0 Applications, Part II, p.162:
;     `void SysCopyStringResource(CharPtr string, UInt theID)`): the caller
;     pushes the ID word first, then the pointer, so the stack is
;     [string @+0][theID @+4]. BigClock and DiddleBug call it this way.
; Both buffers are pre-filled with '.' ($2E) so an untouched buffer is
; obvious. Snapshots: buffer A at $52000, buffer B at $52040, D0 after the
; documented call at $52080 (the prototype is void, so a conforming OS
; leaves D0 alone; the probe loads a sentinel first). Both buffers are
; also drawn on screen (rows y=0 / y=12) for the reference-emulator
; visual check. Completion magic 'CSOK' at $52100.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        movea.l #$51000, a0
        moveq   #23, d1
filla:  move.b  #$2E, (a0)+
        dbra    d1, filla
        clr.b   (a0)            ; byte 24 = NUL
        movea.l #$51100, a0
        moveq   #23, d1
fillb:  move.b  #$2E, (a0)+
        dbra    d1, fillb
        clr.b   (a0)            ; byte 24 = NUL
        ; --- call A: old order, stack [id @+0][ptr @+2]
        move.l  #$51000, -(sp)
        move.w  #3000, -(sp)
        .dc.w   $4E4F, $A0BC    ; SysCopyStringResource
        lea     6(sp), sp
        ; --- call B: documented order, stack [string @+0][theID @+4]
        move.l  #$DEADC0DE, d0  ; sentinel: a void trap must not overwrite D0
        move.w  #3000, -(sp)
        move.l  #$51100, -(sp)
        .dc.w   $4E4F, $A0BC    ; SysCopyStringResource
        lea     6(sp), sp
        move.l  d0, $52080      ; D0 after the documented call
        ; snapshot both buffers (25 bytes each: 24 chars + NUL)
        movea.l #$51000, a0
        movea.l #$52000, a1
        moveq   #24, d1
cpa:    move.b  (a0)+, (a1)+
        dbra    d1, cpa
        movea.l #$51100, a0
        movea.l #$52040, a1
        moveq   #24, d1
cpb:    move.b  (a0)+, (a1)+
        dbra    d1, cpb
        ; draw buffer A at (0,0), buffer B at (0,12): WinDrawChars(chars, len, x, y)
        move.w  #0, -(sp)       ; y
        move.w  #0, -(sp)       ; x
        move.w  #18, -(sp)      ; len
        move.l  #$51000, -(sp)  ; chars
        .dc.w   $4E4F, $A220    ; WinDrawChars
        lea     10(sp), sp
        move.w  #12, -(sp)
        move.w  #0, -(sp)
        move.w  #18, -(sp)
        move.l  #$51100, -(sp)
        .dc.w   $4E4F, $A220    ; WinDrawChars
        lea     10(sp), sp
        move.l  #$43534F4B, $52100      ; 'CSOK'
        moveq   #0, d0
        rts
