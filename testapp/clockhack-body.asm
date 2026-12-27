; Parm OS ClockHack patch body (ToDo 436).
;
; This code lives in a 'HACK' 1000 resource, NOT in the app's code
; segment: the installer (clockhack.asm) locks the resource and
; points SysSetTrapAddress at HackEntry, so the patch body is a
; resource body and stays resident across app switches (a
; code-segment self-patch would be dropped at the switch).
; Position-independent throughout (lea label(pc) only).
;
; Layout: +0 original EvtGetEvent address (written by the
; installer before installing), +4 last drawn second, +8 magic
; 'CLKH', +12 entry. The settings app (clockhack.asm, ToDo 476)
; detects the installed state by the magic at entry-4 and reads
; the original address to restore from this resident header at
; entry-12; if another patch is stacked on top, the current trap
; address is no longer this entry and the patch underneath is
; undetectable (and unremovable) from the settings form.
;
; Documented prototypes (Palm OS SDK headers):
;   void EvtGetEvent(EventType *eventP, Int32 timeout)  $A11D
;   UInt32 TimGetSeconds(void)                          $A0F5
;   void TimSecondsToDateTime(UInt32 seconds,
;          DateTimePtr dateTimeP)                       $A0FC
;   FontID FntSetFont(FontID font)                      $A164
;   void WinDrawChars(const Char *chars, Int16 len,
;          Coord x, Coord y)                            $A220
; DateTimeType fields are UInt16s: second, minute, hour, day,
; month, year, weekDay.
        .org 0
origAddr:
        .dc.l 0
lastSec:
        .dc.l -1
magic:
        .dc.l $434C4B48         ; 'CLKH'
HackEntry:
        move.l  d1, -(sp)
        move.l  d2, -(sp)
        move.l  a0, -(sp)
        move.l  a1, -(sp)
        move.l  a2, -(sp)
        ; Cap the timeout at 100 ticks (1 second) so the clock
        ; redraws once a second even in apps that wait forever.
        ; Stack: 5 saved regs (20 bytes), return address at
        ; 20(sp), eventP at 24(sp), timeout at 28(sp).
        move.l  28(sp), d0
        tst.l   d0
        bmi     cap_timeout
        cmpi.l  #100, d0
        ble     timeout_done
cap_timeout:
        move.l  #100, 28(sp)
timeout_done:
        ; Chain to the original EvtGetEvent(eventP, timeout).
        move.l  28(sp), d0      ; timeout
        move.l  d0, -(sp)
        move.l  28(sp), d0      ; eventP (shifted by the push above)
        move.l  d0, -(sp)
        lea     origAddr(pc), a0
        movea.l (a0), a0
        jsr     (a0)
        lea     8(sp), sp
        ; Redraw only when the second changed.
        sys     #$F5            ; TimGetSeconds
        lea     lastSec(pc), a0
        cmp.l   (a0), d0
        beq     done
        move.l  d0, (a0)
        lea     dtBuf(pc), a0
        move.l  a0, -(sp)
        move.l  d0, -(sp)
        sys     #$FC            ; TimSecondsToDateTime
        lea     8(sp), sp
        lea     dtBuf(pc), a0
        lea     txtBuf(pc), a1
        move.w  4(a0), d0       ; hour
        bsr     fmt2
        move.b  #$3A, (a1)+     ; ':'
        move.w  2(a0), d0       ; minute
        bsr     fmt2
        move.b  #$3A, (a1)+     ; ':'
        move.w  0(a0), d0       ; second
        bsr     fmt2
        ; Draw in stdFont at the top-left, restoring the app font.
        move.w  #0, -(sp)
        sys     #$164            ; FntSetFont(0) -> old font in d0
        lea     2(sp), sp
        lea     oldFont(pc), a0
        move.w  d0, (a0)
        move.w  #0, -(sp)       ; y
        move.w  #0, -(sp)       ; x
        move.w  #8, -(sp)       ; len
        lea     txtBuf(pc), a0
        move.l  a0, -(sp)
        sys     #$220           ; WinDrawChars("HH:MM:SS", 8, 0, 0)
        lea     10(sp), sp
        lea     oldFont(pc), a0
        move.w  (a0), -(sp)
        sys     #$164            ; FntSetFont(old)
        lea     2(sp), sp
done:
        movea.l (sp)+, a2
        movea.l (sp)+, a1
        movea.l (sp)+, a0
        move.l  (sp)+, d2
        move.l  (sp)+, d1
        rts
fmt2:
        ; d0 = value 0..59, a1 = output cursor (advanced by 2)
        andi.l  #$FFFF, d0      ; caller loaded a word; clear the rest
        divu    #10, d0
        addi.b  #$30, d0        ; quotient digit
        move.b  d0, (a1)+
        swap    d0
        addi.b  #$30, d0        ; remainder digit
        move.b  d0, (a1)+
        rts
oldFont:
        .dc.w 0
txtBuf:
        .dc.b "00:00:00", 0
        .align
dtBuf:
        .dc.w 0, 0, 0, 0, 0, 0, 0
