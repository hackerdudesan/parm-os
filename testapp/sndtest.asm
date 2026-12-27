; PARM OS 3.5 - Sound Manager probe (ToDo 78).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
;
; Issues a fixed sequence of Sound Manager calls. Documented
; prototypes (Palm OS Programmer's API Reference, Sound Manager):
;   Err  SndDoCmd (void *channelP, SndCommandPtr commandP,
;                  Boolean noWait)
;   void SndPlaySystemSound (SndSysBeepType beepID)
; SndCommandType: cmd (UInt8) @0, reserved @1, param1 (Int32) @2,
; param2 (UInt16) @6, param3 (UInt16) @8. The block is built at
; $51000. Calls:
;   1. sndCmdFreqDurationAmp (1): 1000 Hz, 120 ms, amp 32
;      -> one 'tone' host event; the call BLOCKS for the duration
;         (SndDoCmd is documented as always synchronous), then
;         returns errNone.
;   2. sndCmdFreqDurationAmp (1): 2000 Hz, 50 ms, amp 0
;      -> amplitude 0: no sound, returns immediately (documented).
;   3. sndCmdFrqOn (3): 440 Hz, 80 ms, amp 64 -> 'tone', immediate.
;   4. sndCmdNoteOn (2): MIDI key 69, 200 ms, velocity 100 -> 'note'.
;   5. sndCmdQuiet (4) -> 'quiet'.
;   6. SndPlaySystemSound (sndAlarm = 5) -> 'sys' 5.
;   7. SndPlaySystemSound (sndClick = 7) -> 'sys' 7.
; Each call's Err result goes to $52000 + 2*(n-1) (SndPlaySystemSound
; is void; a zero word is stored for it). A completion counter at
; $52040 proves every call returned; magic 'SNOK' at $52100.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        clr.w   $52040          ; completed-call counter = 0
        ; ---- call 1: FreqDurationAmp 1000 Hz / 120 ms / amp 32
        move.b  #1, $51000
        move.l  #1000, $51002
        move.w  #120, $51006
        move.w  #32, $51008
        bsr     docmd
        move.w  d0, $52000
        addq.w  #1, $52040
        ; ---- call 2: FreqDurationAmp 2000 Hz / 50 ms / amp 0
        move.b  #1, $51000
        move.l  #2000, $51002
        move.w  #50, $51006
        clr.w   $51008
        bsr     docmd
        move.w  d0, $52002
        addq.w  #1, $52040
        ; ---- call 3: FrqOn 440 Hz / 80 ms / amp 64
        move.b  #3, $51000
        move.l  #440, $51002
        move.w  #80, $51006
        move.w  #64, $51008
        bsr     docmd
        move.w  d0, $52004
        addq.w  #1, $52040
        ; ---- call 4: NoteOn key 69 / 200 ms / velocity 100
        move.b  #2, $51000
        move.l  #69, $51002
        move.w  #200, $51006
        move.w  #100, $51008
        bsr     docmd
        move.w  d0, $52006
        addq.w  #1, $52040
        ; ---- call 5: Quiet
        move.b  #4, $51000
        bsr     docmd
        move.w  d0, $52008
        addq.w  #1, $52040
        ; ---- call 6: SndPlaySystemSound(sndAlarm = 5)
        move.w  #$0500, -(sp)   ; UInt8 argument: value in the HIGH byte
        .dc.w   $4E4F, $A234
        lea     2(sp), sp
        clr.w   $5200A
        addq.w  #1, $52040
        ; ---- call 7: SndPlaySystemSound(sndClick = 7)
        move.w  #$0700, -(sp)
        .dc.w   $4E4F, $A234
        lea     2(sp), sp
        clr.w   $5200C
        addq.w  #1, $52040
        move.l  #$534E4F4B, $52100      ; 'SNOK'
        moveq   #0, d0
        rts
docmd:  ; SndDoCmd(NULL, $51000, false) -> D0 = Err
        move.w  #0, -(sp)       ; noWait = false
        move.l  #$51000, -(sp)  ; commandP
        move.l  #0, -(sp)       ; channelP = NULL (the shared channel)
        .dc.w   $4E4F, $A233
        lea     10(sp), sp
        rts
