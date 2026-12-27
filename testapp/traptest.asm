; PARM OS 3.5 - trap batch probe (ToDos 26/69/71).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
;
; Issues a fixed sequence of calls to the traps implemented in the
; 26/69/71 batch and stores every result into the results block at
; $52000 (layout documented in test/trap-batch-test.js, which also
; pre-writes the input data: strings, the va_list block, the event
; structs, the rectangles, the ROM-token out cells and a synthetic
; FontType image at $54000). A completion counter at $52040 proves
; every call returned; magic 'TBOK' lands at $52100.
;
; Documented prototypes (Palm OS SDK headers / API Reference):
;   Err    MemCardInfo(UInt16 cardNo, Char *cardNameP,
;            Char *manufNameP, UInt16 *versionP, UInt32 *crDateP,
;            UInt32 *romSizeP, UInt32 *ramSizeP, UInt32 *freeBytesP)
;   UInt16 MemNumCards(void)
;   UInt16 MemNumRAMHeaps(UInt16 cardNo)
;   Err    MemPtrSetOwner(MemPtr p, UInt16 owner)
;   UInt16 MemPtrOwner(MemPtr p)
;   MemPtr MemLocalIDToPtr(LocalID local, UInt16 cardNo)
;   Err    DmWriteCheck(void *recordP, UInt32 offset, UInt32 bytes)
;   Char  *StrLocalizeNumber(Char *s, Char thousandSeparator,
;            Char decimalSeparator)
;   Int16  StrVPrintF(Char *s, const Char *formatStr, _Palm_va_list arg)
;   void   EvtAddUniqueEventToQueue(const EventType *eventP,
;            UInt32 id, Boolean inPlace)
;   void   WinSetBounds(WinHandle winHandle, const RectangleType *rP)
;   void   WinGetBounds(WinHandle winH, RectangleType *rP)
;   void   WinIndexToRGB(IndexedColorType i, RGBColorType *rgbP)
;   Err    FntDefineFont(FontID font, FontPtr fontP)
;   void   InsPtEnable(Boolean enableIt)
;   Boolean InsPtEnabled(void)
;   Err    SysGetROMToken(UInt16 cardNo, UInt32 token,
;            UInt8 **dataP, UInt16 *sizeP)
; Byte-sized arguments are pushed as a word with the value in the
; HIGH byte (the CodeWarrior convention Parm documents).
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        clr.w   $52040          ; completed-call counter = 0
        ; ---- 1. MemNumCards() -> $52000
        .dc.w   $4E4F, $A03A
        move.w  d0, $52000
        addq.w  #1, $52040
        ; ---- 2. MemNumRAMHeaps(0) -> $52002
        move.w  #0, -(sp)
        .dc.w   $4E4F, $A008
        lea     2(sp), sp
        move.w  d0, $52002
        addq.w  #1, $52040
        ; ---- 3. MemNumRAMHeaps(1) -> $52004
        move.w  #1, -(sp)
        .dc.w   $4E4F, $A008
        lea     2(sp), sp
        move.w  d0, $52004
        addq.w  #1, $52040
        ; ---- 4. MemCardInfo(0, name $53000, manuf $53040, ver $53100,
        ;         cr $53104, rom $53108, ram $5310C, free $53110) -> $52006
        move.l  #$53110, -(sp)
        move.l  #$5310C, -(sp)
        move.l  #$53108, -(sp)
        move.l  #$53104, -(sp)
        move.l  #$53100, -(sp)
        move.l  #$53040, -(sp)
        move.l  #$53000, -(sp)
        move.w  #0, -(sp)
        .dc.w   $4E4F, $A004
        lea     30(sp), sp
        move.w  d0, $52006
        addq.w  #1, $52040
        ; ---- 5. MemCardInfo(1, NULL...) -> $52008 (expect $0105)
        clr.l   -(sp)
        clr.l   -(sp)
        clr.l   -(sp)
        clr.l   -(sp)
        clr.l   -(sp)
        clr.l   -(sp)
        clr.l   -(sp)
        move.w  #1, -(sp)
        .dc.w   $4E4F, $A004
        lea     30(sp), sp
        move.w  d0, $52008
        addq.w  #1, $52040
        ; ---- 6. MemPtrNew(64) -> ptr at $52010
        move.l  #64, -(sp)
        .dc.w   $4E4F, $A013
        lea     4(sp), sp
        move.l  d0, $52010
        addq.w  #1, $52040
        ; ---- 7. MemPtrSetOwner(ptr, 7) -> $5200A
        move.w  #7, -(sp)
        movea.l #$52010, a0
        move.l  (a0), -(sp)
        .dc.w   $4E4F, $A01B
        lea     6(sp), sp
        move.w  d0, $5200A
        addq.w  #1, $52040
        ; ---- 8. MemPtrOwner(ptr) -> $5200C (expect 7)
        movea.l #$52010, a0
        move.l  (a0), -(sp)
        .dc.w   $4E4F, $A017
        lea     4(sp), sp
        move.w  d0, $5200C
        addq.w  #1, $52040
        ; ---- 9. MemPtrSetOwner($1234, 3) -> $5200E (expect $0103)
        move.w  #3, -(sp)
        move.l  #$1234, -(sp)
        .dc.w   $4E4F, $A01B
        lea     6(sp), sp
        move.w  d0, $5200E
        addq.w  #1, $52040
        ; ---- 10. MemHandleNew(32) -> handle at $52020
        move.l  #32, -(sp)
        .dc.w   $4E4F, $A01E
        lea     4(sp), sp
        move.l  d0, $52020
        addq.w  #1, $52040
        ; ---- 11. MemHandleLock(handle) -> ptr at $52024
        movea.l #$52020, a0
        move.l  (a0), -(sp)
        .dc.w   $4E4F, $A021
        lea     4(sp), sp
        move.l  d0, $52024
        addq.w  #1, $52040
        ; ---- 12. MemHandleToLocalID(handle) -> local at $52028
        movea.l #$52020, a0
        move.l  (a0), -(sp)
        .dc.w   $4E4F, $A020
        lea     4(sp), sp
        move.l  d0, $52028
        addq.w  #1, $52040
        ; ---- 13. MemLocalIDToPtr(local, 0) -> $52030 (expect == $52024)
        move.w  #0, -(sp)
        movea.l #$52028, a0
        move.l  (a0), -(sp)
        .dc.w   $4E4F, $A025
        lea     6(sp), sp
        move.l  d0, $52030
        addq.w  #1, $52040
        ; ---- 14. MemLocalIDToPtr($77770000, 0) -> $52034 (expect 0)
        move.w  #0, -(sp)
        move.l  #$77770000, -(sp)
        .dc.w   $4E4F, $A025
        lea     6(sp), sp
        move.l  d0, $52034
        addq.w  #1, $52040
        ; ---- 15. DmWriteCheck(ptr, 0, 64) -> $52038 (expect 0)
        move.l  #64, -(sp)
        clr.l   -(sp)
        movea.l #$52010, a0
        move.l  (a0), -(sp)
        .dc.w   $4E4F, $A079
        lea     12(sp), sp
        move.w  d0, $52038
        addq.w  #1, $52040
        ; ---- 16. DmWriteCheck(ptr, 60, 8) -> $5203A (expect $0214)
        move.l  #8, -(sp)
        move.l  #60, -(sp)
        movea.l #$52010, a0
        move.l  (a0), -(sp)
        .dc.w   $4E4F, $A079
        lea     12(sp), sp
        move.w  d0, $5203A
        addq.w  #1, $52040
        ; ---- 17. DmWriteCheck(ptr, 64, 0) -> $5203C (expect 0)
        clr.l   -(sp)
        move.l  #64, -(sp)
        movea.l #$52010, a0
        move.l  (a0), -(sp)
        .dc.w   $4E4F, $A079
        lea     12(sp), sp
        move.w  d0, $5203C
        addq.w  #1, $52040
        ; ---- 18. StrLocalizeNumber($53200, '.', ',') -> ret at $52044
        ;         "1,234.5" must become "1.234,5" (a separator swap)
        move.w  #$2C00, -(sp)   ; decimalSeparator ','
        move.w  #$2E00, -(sp)   ; thousandSeparator '.'
        move.l  #$53200, -(sp)
        .dc.w   $4E4F, $A2F7
        lea     8(sp), sp
        move.l  d0, $52044
        addq.w  #1, $52040
        ; ---- 19. StrLocalizeNumber($53220, $27 ('), '.')
        ;         "12,345" must become "12'345"
        move.w  #$2E00, -(sp)   ; decimalSeparator '.'
        move.w  #$2700, -(sp)   ; thousandSeparator '''
        move.l  #$53220, -(sp)
        .dc.w   $4E4F, $A2F7
        lea     8(sp), sp
        addq.w  #1, $52040
        ; ---- 20. StrVPrintF($53500, $53300 "%d-%s-%ld", $53400)
        ;         -> Int16 at $52048 (expect 11), text "42-xy-70000"
        move.l  #$53400, -(sp)
        move.l  #$53300, -(sp)
        move.l  #$53500, -(sp)
        .dc.w   $4E4F, $A2DF
        lea     12(sp), sp
        move.w  d0, $52048
        addq.w  #1, $52040
        ; ---- 21. EvtAddUniqueEventToQueue($53600 AAAA, id 77, false)
        clr.w   -(sp)
        move.l  #77, -(sp)
        move.l  #$53600, -(sp)
        .dc.w   $4E4F, $A2F6
        lea     10(sp), sp
        addq.w  #1, $52040
        ; ---- 22. EvtAddUniqueEventToQueue($53620 BBBB, id 77, false)
        ;         same type+id, not in place: AAAA is removed, BBBB appended
        clr.w   -(sp)
        move.l  #77, -(sp)
        move.l  #$53620, -(sp)
        .dc.w   $4E4F, $A2F6
        lea     10(sp), sp
        addq.w  #1, $52040
        ; ---- 23. EvtAddUniqueEventToQueue($53640 CCCC, id 88, true)
        ;         different id: appended -> queue [BBBB, CCCC]
        move.w  #$0100, -(sp)
        move.l  #88, -(sp)
        move.l  #$53640, -(sp)
        .dc.w   $4E4F, $A2F6
        lea     10(sp), sp
        addq.w  #1, $52040
        ; ---- 24. EvtAddUniqueEventToQueue($53660 DDDD, id 0, true)
        ;         id 0 matches on type alone, in place: BBBB -> DDDD
        move.w  #$0100, -(sp)
        clr.l   -(sp)
        move.l  #$53660, -(sp)
        .dc.w   $4E4F, $A2F6
        lea     10(sp), sp
        addq.w  #1, $52040
        ; ---- 25. WinGetDisplayWindow() -> winH at $52070
        .dc.w   $4E4F, $A200
        move.l  d0, $52070
        addq.w  #1, $52040
        ; ---- 26. WinGetBounds(winH, $53800) (expect 0,0,160,160)
        move.l  #$53800, -(sp)
        movea.l #$52070, a0
        move.l  (a0), -(sp)
        .dc.w   $4E4F, $A456
        lea     8(sp), sp
        addq.w  #1, $52040
        ; ---- 27. WinSetBounds(winH, $53810 = 10,20,100,50)
        move.l  #$53810, -(sp)
        movea.l #$52070, a0
        move.l  (a0), -(sp)
        .dc.w   $4E4F, $A300
        lea     8(sp), sp
        addq.w  #1, $52040
        ; ---- 28. WinGetBounds(winH, $53820) (expect 10,20,100,50)
        move.l  #$53820, -(sp)
        movea.l #$52070, a0
        move.l  (a0), -(sp)
        .dc.w   $4E4F, $A456
        lea     8(sp), sp
        addq.w  #1, $52040
        ; ---- 29. WinIndexToRGB(255, $53700)
        move.l  #$53700, -(sp)
        move.w  #$FF00, -(sp)
        .dc.w   $4E4F, $A39F
        lea     6(sp), sp
        addq.w  #1, $52040
        ; ---- 30. WinIndexToRGB(0, $53704)
        move.l  #$53704, -(sp)
        clr.w   -(sp)
        .dc.w   $4E4F, $A39F
        lea     6(sp), sp
        addq.w  #1, $52040
        ; ---- 31. FntDefineFont(0x80, $54000) -> $52050 (expect 0)
        move.l  #$54000, -(sp)
        move.w  #$8000, -(sp)
        .dc.w   $4E4F, $A321
        lea     6(sp), sp
        move.w  d0, $52050
        addq.w  #1, $52040
        ; ---- 32. FntSetFont(0x80)
        move.w  #$8000, -(sp)
        .dc.w   $4E4F, $A164
        lea     2(sp), sp
        addq.w  #1, $52040
        ; ---- 33. FntCharWidth('A') -> $52052 (expect 6, the synthetic advance)
        move.w  #$4100, -(sp)
        .dc.w   $4E4F, $A16A
        lea     2(sp), sp
        move.w  d0, $52052
        addq.w  #1, $52040
        ; ---- 34. FntCharsWidth("AB" $53340, 2) -> $52054 (expect 6+7=13)
        move.w  #2, -(sp)
        move.l  #$53340, -(sp)
        .dc.w   $4E4F, $A16B
        lea     6(sp), sp
        move.w  d0, $52054
        addq.w  #1, $52040
        ; ---- 35. WinDrawChars("A", 1, 0, 0) in the custom font
        move.w  #0, -(sp)       ; y
        move.w  #0, -(sp)       ; x
        move.w  #1, -(sp)       ; len
        move.l  #$53340, -(sp)  ; chars
        .dc.w   $4E4F, $A220
        lea     10(sp), sp
        addq.w  #1, $52040
        ; ---- 36. FntDefineFont(0x02, $54000) -> $52056 (expect $0205:
        ;         system font IDs may not be redefined)
        move.l  #$54000, -(sp)
        move.w  #$0200, -(sp)
        .dc.w   $4E4F, $A321
        lea     6(sp), sp
        move.w  d0, $52056
        addq.w  #1, $52040
        ; ---- 37. FntDefineFont(0x80, $54100 garbage) -> $52058 ($0205)
        move.l  #$54100, -(sp)
        move.w  #$8000, -(sp)
        .dc.w   $4E4F, $A321
        lea     6(sp), sp
        move.w  d0, $52058
        addq.w  #1, $52040
        ; ---- 38. InsPtEnabled() -> $5205A (expect 1, the default)
        .dc.w   $4E4F, $A1AC
        move.w  d0, $5205A
        addq.w  #1, $52040
        ; ---- 39. InsPtEnable(false); InsPtEnabled() -> $5205C (expect 0)
        clr.w   -(sp)
        .dc.w   $4E4F, $A1AB
        lea     2(sp), sp
        .dc.w   $4E4F, $A1AC
        move.w  d0, $5205C
        addq.w  #1, $52040
        ; ---- 40. InsPtEnable(true); InsPtEnabled() -> $5205E (expect 1)
        move.w  #$0100, -(sp)
        .dc.w   $4E4F, $A1AB
        lea     2(sp), sp
        .dc.w   $4E4F, $A1AC
        move.w  d0, $5205E
        addq.w  #1, $52040
        ; ---- 41. SysGetROMToken(0, 'snum', $53900, $53908) -> $52060
        ;         (expect an error; the out cells must become NULL / 0)
        move.l  #$53908, -(sp)  ; sizeP
        move.l  #$53900, -(sp)  ; dataP
        move.l  #$736E756D, -(sp) ; 'snum' = sysROMTokenSnum
        move.w  #0, -(sp)       ; cardNo
        .dc.w   $4E4F, $A340
        lea     14(sp), sp
        move.w  d0, $52060
        addq.w  #1, $52040
        ; ---- 42. SysGetROMToken(1, 'snum', NULL, NULL) -> $52062 ($0105)
        clr.l   -(sp)
        clr.l   -(sp)
        move.l  #$736E756D, -(sp)
        move.w  #1, -(sp)
        .dc.w   $4E4F, $A340
        lea     14(sp), sp
        move.w  d0, $52062
        addq.w  #1, $52040
        move.l  #$54424F4B, $52100      ; 'TBOK'
        moveq   #0, d0
        rts
