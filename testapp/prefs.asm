; PARM OS 3.5 - Preferences app (§4-85): a built-in app in the same
; construction style as the Launcher (hand-written 68k + real-format
; tFRM resources built by make-prc.js buildPrefsPrc). The form mirrors
; the real device's Preferences shell: a category popup at the top
; right switches between the Formats panel (form 1000, six popup
; rows: short date, long date, time, week start, number format and
; units), the Language panel (form 2000, a popup row listing the
; OS-owned available languages, read from 'Parm' feature 4 at
; panel open — ToDo 599-25 — and a time-zone
; popup row of fixed UTC offsets, UTC-12:00..UTC+14:00 in
; 30-minute steps — ToDo 187), the System panel
; (form 3000 — ToDo 81's Version panel, renamed by ToDo 91: the
; version / build labels are baked in at build time by make-prc.js,
; the storage total / used value labels are filled at frmOpen
; from MemHeapSize / MemHeapFreeBytes on the storage heap, and
; the host-storage rows added by ToDo 252 — Application
; (IndexedDB used), User Data (LocalStorage used), LocalStorage
; free headroom — are filled from the
; host page's 'Parm' features 1/2/3, in KB; the app-facing heap
; figures keep the legacy nominal model for compatibility) and the
; Licences panel (form 4000, a read-only field + scrollbar showing
; the external-resource credits in LIC_TEXT — ToDo 82).
; Every selection is stored through PrefSetPreference with the
; SystemPreferencesChoice numbers (2,3,5,4,6,40 for Formats; 48 =
; prefLanguage for the Language panel, whose value is the entry's
; LanguageType, and 43 = prefTimeZone for its time-zone row, whose
; value is minutes west of GMT), so it lands in the OS's unified
; preference store and
; takes effect in real apps.
; At frmOpen each row's list selection and trigger label are seeded
; from PrefGetPreference, mapping values back to list indices through
; the REV tables; popSelect maps the picked index to a value through
; the FWD tables. Done posts appStopEvent, returning to the Launcher.
; Fixed RAM: event buffer $52000, scratch $52060-$5207F, posted-event
; buffer $52100. $52062 holds the current form ID (1000/2000/3000/
; 4000); $52078-$5207E are the Licences scrollbar-sync cells;
; $52080-$520EF are the System panel's storage-figure cells (total /
; free / max / used / heapID, the host-row scratch at $52094) and
; its five string buffers ($520A0-$520EF).
; Added preference panels (ToDo 134): $52200 panel count (word),
; $52204 SysCreatePanelList handle, $52208 total category count
; (word), $52210 category choice pointers (4 built-ins + up to 32
; panels), $52300 panel LocalIDs in the same order as the choices
; after the built-ins. The panel-list handle stays locked for the
; app's lifetime so the name pointers in the choices stay valid.
; Object indices in form 1000 (directory order):
; title 0, category list 1, category trigger 2, category link 3, then
; per row r: label 4+4r, trigger 5+4r, list 6+4r, link 7+4r; Done 28.
; Form 2000: title 0, category list 1, category trigger 2, category
; link 3, language label 4, language trigger 5, language list 6,
; link 7, time-zone label 8, time-zone trigger 9, time-zone list 10,
; link 11; Done 12.
; Forms 3000/4000: title 0, category list 1, category trigger 2,
; category link 3; form 3000 then has label pairs 4/5, 6/7, 8/9,
; 10/11, 12/13, 14/15 and Done 16; form 4000 has
; field 4, scrollbar 5, Done 6.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_main         ; sysAppLaunchCmdNormalLaunch
        cmp.w   #14, d0         ; sysAppLaunchCmdReturnFromPanel:
        beq     pm_main         ; back from an added panel, reopen
        moveq   #0, d0
        rts
pm_main:
        bsr     buildcats       ; built-ins + installed 'panl' panels
        move.w  #1000, -(sp)    ; FrmGotoForm(1000)
        sys     #$19B
        addq.l  #2, sp
evloop:
        move.l  #-1, -(sp)      ; EvtGetEvent(event, evtWaitForever)
        move.l  #$52000, -(sp)
        sys     #$11D
        lea     8(sp), sp
        move.w  $52000, d0      ; eType
        cmp.w   #22, d0         ; appStopEvent
        beq     evdone
        move.l  #$52000, -(sp)  ; SysHandleEvent(event)
        sys     #$A9
        addq.l  #4, sp
        tst.w   d0
        bne     evloop
        move.w  $52000, d0      ; frmLoadEvent?
        cmp.w   #23, d0
        bne     evdispatch
        move.w  $52008, $52062  ; remember the form (1000 Formats / 2000 Language)
        move.w  $52008, -(sp)   ; FrmInitForm(formID from event data)
        sys     #$16F
        addq.l  #2, sp
        tst.l   d0
        beq     evloop
        movea.l d0, a2          ; a2 = form pointer
        move.l  a2, -(sp)       ; FrmSetActiveForm(form)
        sys     #$174
        addq.l  #4, sp
        move.l  #FormHandler, -(sp) ; FrmSetEventHandler(form, handler)
        move.l  a2, -(sp)
        sys     #$19F
        lea     8(sp), sp
        bra     evloop
evdispatch:
        move.l  #$52000, -(sp)  ; FrmDispatchEvent(event)
        sys     #$1A0
        addq.l  #4, sp
        bra     evloop
evdone:
        sys     #$1A1           ; FrmCloseAllForms()
        moveq   #0, d0
        rts
; Boolean FormHandler(EventType *event) - event pointer at 4(sp)
FormHandler:
        movea.l 4(sp), a0
        move.w  (a0), d0
        cmp.w   #24, d0         ; frmOpenEvent
        beq     fh_open
        cmp.w   #25, d0         ; frmUpdateEvent
        beq     fh_update
        cmp.w   #14, d0         ; popSelectEvent
        beq     fh_pop
        cmp.w   #9, d0          ; ctlSelectEvent
        beq     fh_ctl
        cmp.w   #34, d0         ; sclRepeatEvent (Licences scrollbar)
        beq     fh_scl
        cmp.w   #4, d0          ; keyDownEvent (hardware up/down, ToDo 220)
        beq     fh_key
        moveq   #0, d0
        rts
; ---- frmOpen: draw, then seed every row from PrefGetPreference ----
fh_open:
        sys     #$173           ; FrmGetActiveForm()
        move.l  d0, $52064      ; formP
        move.l  d0, -(sp)       ; FrmDrawForm(form)
        sys     #$171
        addq.l  #4, sp
        bsr     seedcat         ; category popup shows the current panel
        move.w  $52062, d0
        cmp.w   #2000, d0
        beq     fh_open_lang
        cmp.w   #4000, d0
        beq     fh_open_lic
        cmp.w   #3000, d0
        beq     fh_open_sys     ; System panel: seed the storage rows
        lea     CHOICES, a3     ; walks +2 per row (values pre-shifted <<8)
        lea     REVPTRS, a5     ; walks +4 per row
        move.w  #0, $52060      ; row = 0
row_loop:
        move.w  $52060, d0
        cmp.w   #6, d0
        bge     fh_open_done
        move.w  (a3)+, -(sp)    ; PrefGetPreference(choice)
        sys     #$2D1
        addq.l  #2, sp
        move.w  d0, $52074      ; value
        movea.l (a5), a0        ; REV table for this row
        bsr     tblpeek         ; d0 = index = REV[value]
        move.w  d0, $52076      ; index
        move.w  $52060, d0      ; list object index = 6 + 4*row
        add.w   d0, d0
        add.w   d0, d0
        add.w   #6, d0
        move.w  d0, -(sp)       ; FrmGetObjectPtr(formP, index)
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $52068      ; listP
        move.w  $52076, -(sp)   ; LstSetSelection(listP, index)
        move.l  $52068, -(sp)
        sys     #$1B7
        lea     6(sp), sp
        move.w  $52076, -(sp)   ; LstGetSelectionText(listP, index)
        move.l  $52068, -(sp)
        sys     #$1B4
        lea     6(sp), sp
        move.l  d0, $52070      ; textP
        move.w  $52060, d0      ; trigger object index = 5 + 4*row
        add.w   d0, d0
        add.w   d0, d0
        add.w   #5, d0
        move.w  d0, -(sp)       ; FrmGetObjectPtr(formP, index)
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $5206C      ; ctlP
        move.l  $52070, -(sp)   ; CtlSetLabel(ctlP, textP)
        move.l  $5206C, -(sp)
        sys     #$114
        lea     8(sp), sp
        addq.l  #4, a5
        move.w  $52060, d0
        addq.w  #1, d0
        move.w  d0, $52060
        bra     row_loop
fh_open_done:
        moveq   #1, d0
        rts
; ---- frmOpen, System form: fill the storage rows from the OS ----
; Documented route (MemoryMgr.h): MemHeapID(cardNo 0, heapIndex 1)
; names the storage heap; total = MemHeapSize(heapID);
; MemHeapFreeBytes(heapID, &free, &max) reports its free bytes;
; used = total - free. Since ToDo 474 these are the LocalStorage
; 4 MiB model (Storage = capacity, Free = live headroom — the same
; figures applications see), shown in KB through FrmSetLabel on
; the value labels 1305 (Storage), 1307 (Used), 1313 (Free),
; which the form resource bakes empty; a usage bar and the
; Application frame are drawn by drawbar. The Application row
; (1309, IndexedDB used) shows the real browser storage the host
; page measured, passed in as 'Parm' feature 1 in KB (the host
; refreshes it on app switches; a missing feature — e.g.
; IndexedDB unavailable in the viewing context, or headless —
; shows "N/A"). Work cells: $52080 total, $52084 free, $52088
; max, $5208C used, $52090 heapID (word), $52092 bar fill width
; (word), $52094 host-row scratch; string buffers $520A0 (total),
; $520B0 (used), $520C0 (Application), $520E0 (free); rect
; scratch $520F0.
fh_open_sys:
        move.w  #1, -(sp)       ; heapIndex = 1 (the storage heap)
        move.w  #0, -(sp)       ; cardNo = 0
        sys     #$009           ; MemHeapID
        addq.l  #4, sp
        move.w  d0, $52090      ; heapID
        move.w  $52090, -(sp)   ; MemHeapSize(heapID)
        sys     #$00C
        addq.l  #2, sp
        move.l  d0, $52080      ; total
        move.l  #$52088, -(sp)  ; &max
        move.l  #$52084, -(sp)  ; &free
        move.w  $52090, -(sp)   ; heapID
        sys     #$00B           ; MemHeapFreeBytes
        lea     10(sp), sp
        move.l  $52080, d0      ; used = total - free
        sub.l   $52084, d0
        move.l  d0, $5208C      ; used
        move.l  $52080, d0      ; format the total into $520A0
        lea     $520A0, a0
        bsr     fmtnum
        move.l  $5208C, d0      ; format the used figure into $520B0
        lea     $520B0, a0
        bsr     fmtnum
        move.l  #$520A0, -(sp)  ; newLabel = the total string
        move.w  #1305, -(sp)    ; objectID (Storage value label)
        move.l  $52064, -(sp)   ; formP
        sys     #$18D           ; FrmSetLabel
        lea     10(sp), sp
        move.l  #$520B0, -(sp)  ; newLabel = the used string
        move.w  #1307, -(sp)    ; objectID (Used value label)
        move.l  $52064, -(sp)   ; formP
        sys     #$18D           ; FrmSetLabel
        lea     10(sp), sp
        move.l  $52084, d0      ; format the free figure into $520E0
        lea     $520E0, a0
        bsr     fmtnum
        move.l  #$520E0, -(sp)  ; newLabel = the free string
        move.w  #1313, -(sp)    ; objectID (Free value label)
        move.l  $52064, -(sp)   ; formP
        sys     #$18D           ; FrmSetLabel
        lea     10(sp), sp
        move.w  #1, d1          ; 'Parm' feature 1 = Application (IndexedDB) KB
        move.w  #1309, d2
        lea     $520C0, a1
        bsr     hostrow
        bsr     drawbar         ; usage bar + Application frame
        moveq   #1, d0
        rts
; fh_update: frmUpdateEvent redraws the form objects (erasing the
; hand-drawn bar/frame), so on the System panel redraw them after
; FrmDispatchEvent would have... we handle it ourselves instead:
; dispatch first (redraws objects), then the bar on top.
fh_update:
        move.w  $52062, d0
        cmp.w   #3000, d0
        bne     fh_upd_no
        move.l  4(sp), -(sp)    ; event
        sys     #$1A0           ; FrmDispatchEvent
        addq.l  #4, sp
        bsr     drawbar
        moveq   #1, d0
        rts
fh_upd_no:
        moveq   #0, d0
        rts
; drawbar (ToDo 474): usage bar frame (8,98,144,10) with fill width
; usedKB*9/256 clamped 0..142 at (9,99,w,8), plus the separate
; Application frame (4,116,152,24). Official prototypes:
; void WinDrawRectangleFrame(FrameType frame, const RectangleType *rP)
; void WinDrawRectangle(const RectangleType *rP, UInt16 cornerDiam)
; RectangleType = {Coord x, y; Coord extent.x, extent.y} (words).
; Rect scratch $520F0 (8 bytes); fill width kept at $52092 (word).
drawbar:
        move.l  $5208C, d0      ; used bytes
        lsr.l   #8, d0
        lsr.l   #2, d0          ; usedKB
        mulu    #9, d0
        divu    #256, d0        ; fill width (quotient in low word)
        and.l   #$FFFF, d0
        cmp.w   #142, d0
        bls     db_clamped
        move.w  #142, d0
db_clamped:
        move.w  d0, $52092
        lea     $520F0, a0      ; bar frame rect
        move.w  #8, (a0)+
        move.w  #98, (a0)+
        move.w  #144, (a0)+
        move.w  #10, (a0)+
        move.l  #$520F0, -(sp)
        move.w  #1, -(sp)       ; simpleFrame
        sys     #$21B           ; WinDrawRectangleFrame
        addq.l  #6, sp
        tst.w   $52092
        beq     db_appframe     ; nothing used: no fill
        lea     $520F0, a0      ; fill rect
        move.w  #9, (a0)+
        move.w  #99, (a0)+
        move.w  $52092, (a0)+
        move.w  #8, (a0)+
        move.w  #0, -(sp)       ; cornerDiam
        move.l  #$520F0, -(sp)
        sys     #$218           ; WinDrawRectangle
        addq.l  #6, sp
db_appframe:
        lea     $520F0, a0      ; Application frame rect
        move.w  #4, (a0)+
        move.w  #116, (a0)+
        move.w  #152, (a0)+
        move.w  #24, (a0)+
        move.l  #$520F0, -(sp)
        move.w  #1, -(sp)       ; simpleFrame
        sys     #$21B           ; WinDrawRectangleFrame
        addq.l  #6, sp
        rts
; hostrow: d1 = 'Parm' feature number (value in KB), d2 = value
; label objectID, a1 = string buffer. FtrGet('Parm', num, &value)
; — documented prototype Err FtrGet(UInt32 creator, UInt16
; featureNum, UInt32 *valueP) (FeatureMgr.h). A missing feature
; (ftrErrNoSuchFeature) shows "N/A": the host could not obtain
; a measurement for this row. Scratch: $52094 buffer ptr,
; $52098 feature num, $5209A label ID, $5209C value.
hostrow:
        move.l  a1, $52094
        move.w  d1, $52098
        move.w  d2, $5209A
        move.l  #$5209C, -(sp)  ; &value
        move.w  $52098, -(sp)   ; featureNum
        move.l  #$5061726D, -(sp) ; creator 'Parm'
        sys     #$27B           ; FtrGet
        lea     10(sp), sp
        tst.w   d0
        bne     hr_na
        move.l  $5209C, d0      ; value (KB)
        movea.l $52094, a0
        bsr     fmtnumkb
        bra     hr_set
hr_na:
        move.l  #NA_STR, $52094
hr_set:
        move.l  $52094, -(sp)   ; newLabel
        move.w  $5209A, -(sp)   ; objectID
        move.l  $52064, -(sp)   ; formP
        sys     #$18D           ; FrmSetLabel
        lea     10(sp), sp
        rts
NA_STR: .dc.b "N/A", 0
; fmtnum: d0 = byte count, a0 = buffer; writes "<KB> KB" (NUL-ended)
; into the buffer via StrIToA + StrCat (KB = bytes / 1024, floored).
; fmtnumkb: d0 = KB count; under 10240 KB it writes "<KB> KB",
; otherwise "<MB> MB" (MB = KB / 1024, floored) so a multi-GB
; browser quota stays a short label.
fmtnum:
        lsr.l   #8, d0
        lsr.l   #2, d0          ; d0 = bytes / 1024
        bra     fmtkb
fmtnumkb:
        cmp.l   #10240, d0
        bcc     fmtmb           ; unsigned >= 10240 KB
fmtkb:
        move.l  d0, -(sp)       ; value (Int32)
        move.l  a0, -(sp)       ; s
        sys     #$0C9           ; StrIToA
        lea     8(sp), sp
        move.l  #KB_SUFFIX, -(sp) ; src
        move.l  a0, -(sp)       ; dst
        sys     #$0C6           ; StrCat
        lea     8(sp), sp
        rts
fmtmb:
        lsr.l   #8, d0
        lsr.l   #2, d0          ; d0 = KB / 1024
        move.l  d0, -(sp)       ; value (Int32)
        move.l  a0, -(sp)       ; s
        sys     #$0C9           ; StrIToA
        lea     8(sp), sp
        move.l  #MB_SUFFIX, -(sp) ; src
        move.l  a0, -(sp)       ; dst
        sys     #$0C6           ; StrCat
        lea     8(sp), sp
        rts
KB_SUFFIX: .dc.b " KB", 0
MB_SUFFIX: .dc.b " MB", 0
; ---- frmOpen, Language form: build the language popup from the
; OS-owned available-language list (ToDo 599-25) and seed the row
; from prefLanguage. 'Parm' feature 4 points at a block:
; UInt16 count, then count 32-byte entries {UInt8 LanguageType,
; char name[31]}. The list is never baked into this binary, so
; adding a language needs no Prefs rebuild in any language.
; Scratch: $52400 name-pointer array (16 entries), $52440 block
; pointer, $52444 count, $52446 selection index, $52448 the
; current LanguageType. If the feature is absent (an OS without
; it), the form resource's baked items stay and index 0 shows.
fh_open_lang:
        move.w  #$3000, -(sp)   ; PrefGetPreference(prefLanguage = 48)
        sys     #$2D1
        addq.l  #2, sp
        move.w  d0, $52448      ; current LanguageType
        move.w  #0, $52076      ; index (default 0)
        move.l  #$52440, -(sp)  ; &value
        move.w  #4, -(sp)       ; featureNum 4 = language list
        move.l  #$5061726D, -(sp) ; creator 'Parm'
        sys     #$27B           ; FtrGet
        lea     10(sp), sp
        tst.w   d0
        bne     fhl_seed        ; no feature: baked items stay
        move.l  $52440, d0
        beq     fhl_seed
        movea.l d0, a0          ; block
        move.w  (a0), d1        ; count
        beq     fhl_seed
        cmp.w   #16, d1
        ble     fhl_cntok
        move.w  #16, d1         ; array capacity
fhl_cntok:
        move.w  d1, $52444      ; count
        lea     2(a0), a1       ; first entry
        lea     $52400, a2      ; name-pointer array cursor
        moveq   #0, d2          ; i
fhl_loop:
        cmp.w   $52444, d2
        bge     fhl_built
        lea     1(a1), a3       ; name
        move.l  a3, (a2)+
        move.b  (a1), d0        ; entry LanguageType
        cmp.b   $52449, d0      ; == current? (low byte of $52448)
        bne     fhl_next
        move.w  d2, $52076      ; index = i
fhl_next:
        lea     32(a1), a1
        addq.w  #1, d2
        bra     fhl_loop
fhl_built:
        move.w  #6, -(sp)       ; FrmGetObjectPtr(formP, 6) = language list
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $52068      ; listP
        move.w  $52444, -(sp)   ; LstSetListChoices(listP, names, count)
        move.l  #$52400, -(sp)
        move.l  $52068, -(sp)
        sys     #$1B8
        lea     10(sp), sp
; Show every available language at once (ToDo 599-29): the form
; resource's list height was authored for the languages known
; when that Prefs binary was provided (the localized forms
; still carry a 3-row height), so size the popup from the
; OS-reported count instead. Capped at 12 rows: the list sits
; at y=18 and 12*11+2 fits the 160px screen.
        move.w  $52444, d0
        cmp.w   #12, d0
        ble     fhl_hok
        move.w  #12, d0
fhl_hok:
        move.w  d0, -(sp)       ; LstSetHeight(listP, visibleItems)
        move.l  $52068, -(sp)
        sys     #$1B6
        lea     6(sp), sp
        bra     fhl_sel
fhl_seed:
        move.w  #6, -(sp)       ; FrmGetObjectPtr(formP, 6) = language list
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $52068      ; listP
fhl_sel:
        move.w  $52076, -(sp)   ; LstSetSelection(listP, index)
        move.l  $52068, -(sp)
        sys     #$1B7
        lea     6(sp), sp
        move.w  $52076, -(sp)   ; LstGetSelectionText(listP, index)
        move.l  $52068, -(sp)
        sys     #$1B4
        lea     6(sp), sp
        move.l  d0, $52070      ; textP
        move.w  #5, -(sp)       ; FrmGetObjectPtr(formP, 5) = trigger
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $5206C      ; ctlP
        move.l  $52070, -(sp)   ; CtlSetLabel(ctlP, textP)
        move.l  $5206C, -(sp)
        sys     #$114
        lea     8(sp), sp
; Time-zone row (ToDo 187): seed from prefTimeZone (43), minutes
; west of GMT. List index = (east + 720 + 15) / 30 rounded to the
; nearest 30-minute step and clamped to 0..52 (UTC-12:00..+14:00);
; a stored offset between steps (set by an app) therefore shows
; its nearest row and is only overwritten if the user picks one.
        move.w  #$2B00, -(sp)   ; PrefGetPreference(prefTimeZone = 43)
        sys     #$2D1
        addq.l  #2, sp
        neg.w   d0              ; east = -west
        add.w   #735, d0        ; east + 720 + 15 (rounding)
        moveq   #0, d1          ; index = numerator / 30
fhl_tzdiv:
        cmp.w   #30, d0
        blt     fhl_tzdone
        sub.w   #30, d0
        addq.w  #1, d1
        bra     fhl_tzdiv
fhl_tzdone:
        cmp.w   #52, d1
        ble     fhl_tzok
        move.w  #52, d1         ; clamp (the OS clamps the stored
fhl_tzok:                       ; offset, so this is only a guard)
        move.w  d1, $52076      ; index
        move.w  #10, -(sp)      ; FrmGetObjectPtr(formP, 10) = tz list
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $52068      ; listP
        move.w  $52076, -(sp)   ; LstSetSelection(listP, index)
        move.l  $52068, -(sp)
        sys     #$1B7
        lea     6(sp), sp
        move.w  $52076, -(sp)   ; LstGetSelectionText(listP, index)
        move.l  $52068, -(sp)
        sys     #$1B4
        lea     6(sp), sp
        move.l  d0, $52070      ; textP
        move.w  #9, -(sp)       ; FrmGetObjectPtr(formP, 9) = tz trigger
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $5206C      ; ctlP
        move.l  $52070, -(sp)   ; CtlSetLabel(ctlP, textP)
        move.l  $5206C, -(sp)
        sys     #$114
        lea     8(sp), sp
        moveq   #1, d0
        rts
; ---- frmOpen, Licences form: fill the field, sync the scrollbar ----
fh_open_lic:
        move.w  #4, -(sp)       ; FrmGetObjectPtr(formP, 4) = the field
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $52068      ; fieldP
        move.l  #LIC_TEXT, -(sp) ; FldSetTextPtr(fieldP, LIC_TEXT)
        move.l  $52068, -(sp)
        sys     #$159
        lea     8(sp), sp
        bsr     lic_updscl
        moveq   #1, d0
        rts
; lic_updscl: SclSetScrollBar(bar, scrollPos, 0, textHeight -
; fieldHeight, fieldHeight - 1) from FldGetScrollValues — the
; canonical field/scrollbar sync. Expects $52068 = fieldP; uses
; $5206C (barP) and $52078/$5207A/$5207C/$5207E as the value cells.
lic_updscl:
        move.w  #5, -(sp)       ; FrmGetObjectPtr(formP, 5) = the bar
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $5206C      ; barP
        move.l  #$5207C, -(sp)  ; &fieldHeight
        move.l  #$5207A, -(sp)  ; &textHeight
        move.l  #$52078, -(sp)  ; &scrollPos
        move.l  $52068, -(sp)   ; fieldP
        sys     #$2DA           ; FldGetScrollValues
        lea     16(sp), sp
        move.w  $5207A, d0      ; textHeight
        sub.w   $5207C, d0      ; max = textHeight - fieldHeight
        bpl     lu_maxok
        moveq   #0, d0
lu_maxok:
        move.w  d0, $5207E      ; max
        move.w  $5207C, d1      ; fieldHeight
        subq.w  #1, d1          ; pageSize = fieldHeight - 1
        move.w  d1, -(sp)       ; pageSize
        move.w  $5207E, -(sp)   ; max
        move.w  #0, -(sp)       ; min = 0
        move.w  $52078, -(sp)   ; value = scrollPos
        move.l  $5206C, -(sp)   ; barP
        sys     #$2B6           ; SclSetScrollBar
        lea     12(sp), sp
        rts
; seedcat: point the category list (object 1) + trigger (object 2) at
; the current panel (Formats = index 0 on form 1000, Language = 1 on
; form 2000, System = 2 on form 3000, Licences = 3 on form 4000).
; Uses the $52068/$5206C/$52070/$52076 scratch cells.
seedcat:
        move.w  #0, $52076      ; selection = 0 (Formats)
        move.w  $52062, d0
        cmp.w   #2000, d0
        bne     sc_chk3000
        move.w  #1, $52076      ; selection = 1 (Language)
        bra     sc_go
sc_chk3000:
        cmp.w   #3000, d0
        bne     sc_chk4000
        move.w  #2, $52076      ; selection = 2 (System)
        bra     sc_go
sc_chk4000:
        cmp.w   #4000, d0
        bne     sc_go
        move.w  #3, $52076      ; selection = 3 (Licences)
sc_go:
        move.w  #1, -(sp)       ; FrmGetObjectPtr(formP, 1)
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $52068      ; listP
        move.w  $52208, -(sp)   ; numItems = built-ins + added panels
        move.l  #$52210, -(sp)  ; items = category choice pointers
        move.l  $52068, -(sp)   ; listP
        sys     #$1B8           ; LstSetListChoices
        lea     10(sp), sp
        move.w  $52208, -(sp)   ; visibleItems = every category
        move.l  $52068, -(sp)   ; listP
        sys     #$1B6           ; LstSetHeight
        lea     6(sp), sp
        move.w  $52076, -(sp)   ; LstSetSelection(listP, selection)
        move.l  $52068, -(sp)
        sys     #$1B7
        lea     6(sp), sp
        move.w  $52076, -(sp)   ; LstGetSelectionText(listP, selection)
        move.l  $52068, -(sp)
        sys     #$1B4
        lea     6(sp), sp
        move.l  d0, $52070      ; textP
        move.w  #2, -(sp)       ; FrmGetObjectPtr(formP, 2)
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $5206C      ; ctlP
        move.l  $52070, -(sp)   ; CtlSetLabel(ctlP, textP)
        move.l  $5206C, -(sp)
        sys     #$114
        lea     8(sp), sp
        rts
; ---- popSelect: store the picked value via PrefSetPreference ----
; Event data: controlID @8, listID @14, selection @20.
fh_pop:
        move.w  14(a0), d0      ; listID
        cmp.w   #1201, d0       ; language list?
        beq     fh_pop_lang
        cmp.w   #1211, d0       ; time-zone list?
        beq     fh_pop_tz
        cmp.w   #1001, d0       ; category list?
        beq     fh_cat
        move.w  20(a0), d2      ; selection
        move.w  d2, $52076
        sub.w   #1101, d0       ; row = (listID - 1101) / 10
        moveq   #0, d1
fp_div: cmp.w   #10, d0
        blt     fp_row
        sub.w   #10, d0
        addq.w  #1, d1
        bra     fp_div
fp_row: move.w  d1, $52060      ; row
        lea     FWDPTRS, a4     ; walk to this row's FWD table
        move.w  d1, d0
fp_walk:
        tst.w   d0
        beq     fp_got
        addq.l  #4, a4
        subq.w  #1, d0
        bra     fp_walk
fp_got: movea.l (a4), a0        ; FWD table base
        move.w  $52076, d0      ; selection
        bsr     tblpeek         ; d0 = value = FWD[selection]
        move.w  d0, $52074
        lea     CHOICES, a3     ; walk to this row's choice
        move.w  $52060, d0
fp_walk2:
        tst.w   d0
        beq     fp_got2
        addq.l  #2, a3
        subq.w  #1, d0
        bra     fp_walk2
fp_got2:
        moveq   #0, d1          ; PrefSetPreference(choice, value)
        move.w  $52074, d1
        move.l  d1, -(sp)       ; value (32-bit stack argument)
        move.w  (a3), -(sp)     ; choice (pre-shifted: high byte)
        sys     #$2D2
        lea     6(sp), sp
fh_handled:
        moveq   #1, d0
        rts
; ---- popSelect on the language list: store the LanguageType ----
; The selection indexes the OS language-list block ('Parm'
; feature 4, ToDo 599-25), re-read here so the mapping is never
; baked into this binary.
fh_pop_lang:
        move.w  20(a0), $52446  ; selection index
        move.l  #$52440, -(sp)  ; &value
        move.w  #4, -(sp)       ; featureNum 4 = language list
        move.l  #$5061726D, -(sp) ; creator 'Parm'
        sys     #$27B           ; FtrGet
        lea     10(sp), sp
        tst.w   d0
        bne     fh_handled      ; no list: nothing to store
        move.l  $52440, d0
        beq     fh_handled
        movea.l d0, a0          ; block
        move.w  $52446, d0      ; selection
        cmp.w   (a0), d0
        bge     fh_handled      ; out of range: nothing to store
        lea     2(a0), a0       ; first entry
        move.w  d0, d1
        lsl.w   #5, d1          ; selection * 32
        move.b  0(a0,d1.w), d0  ; LanguageType
        moveq   #0, d1
        move.w  d0, d1
        move.l  d1, -(sp)       ; value (32-bit stack argument)
        move.w  #$3000, -(sp)   ; choice 48 (prefLanguage, pre-shifted)
        sys     #$2D2           ; PrefSetPreference
        lea     6(sp), sp
        bra     fh_handled
; ---- popSelect on the time-zone list: store minutes west ----
; selection index i names UTC offset east = i*30 - 720 minutes, so
; prefTimeZone (minutes west) = 720 - i*30 (ToDo 187).
fh_pop_tz:
        move.w  20(a0), d0      ; selection
        mulu    #30, d0         ; i * 30
        move.w  #720, d1
        sub.w   d0, d1          ; west = 720 - i*30
        ext.l   d1              ; sign-extend for the 32-bit value
        move.l  d1, -(sp)       ; value (32-bit stack argument)
        move.w  #$2B00, -(sp)   ; choice 43 (prefTimeZone, pre-shifted)
        sys     #$2D2           ; PrefSetPreference
        lea     6(sp), sp
        bra     fh_handled
; ---- popSelect on the category list: switch panels ----
; Selections 0-3 name form 1000*(i+1): 0 Formats 1000, 1 Language
; 2000, 2 System 3000, 3 Licences 4000. Selections from 4 on are
; installed 'panl' panels: switch to that panel with
; sysAppLaunchCmdNormalLaunch (0), the way the real Preferences
; shell enters a panel (sysAppLaunchCmdPanelCalledFromApp, 13, is
; for an application invoking a panel directly -- SDK Reference
; p.69 -- and would make the panel hide its switching popup).
fh_cat:
        move.w  20(a0), d0      ; selection
        cmp.w   #4, d0
        bge     fh_panel
        move.w  #0, d1          ; target form ID, built by +1000 steps
fc_mul: add.w   #1000, d1
        subq.w  #1, d0
        bpl     fc_mul
        move.w  d1, d0          ; target form ID
        cmp.w   $52062, d0      ; already on that panel?
        beq     fh_handled
        move.w  d0, -(sp)       ; FrmGotoForm(target)
        sys     #$19B
        addq.l  #2, sp
        bra     fh_handled
; ---- popSelect on an added panel: SysUIAppSwitch to it ----
fh_panel:
        sub.w   #4, d0          ; panel index
        lea     $52300, a1      ; panel LocalIDs
fpn_walk:
        tst.w   d0
        beq     fpn_go
        addq.l  #4, a1
        subq.w  #1, d0
        bra     fpn_walk
fpn_go:
        move.l  #0, -(sp)       ; cmdPBP = NULL
        move.w  #0, -(sp)       ; cmd = sysAppLaunchCmdNormalLaunch
        move.l  (a1), -(sp)     ; dbID
        move.w  #0, -(sp)       ; cardNo = 0
        sys     #$0A7           ; SysUIAppSwitch
        lea     12(sp), sp
        bra     fh_handled
; ---- buildcats: category choices = 4 built-ins + 'panl' panels ----
; SysCreatePanelList (SDK Reference p.750) enumerates the installed
; preference panels; each SysDBListItemType entry is 52 bytes with
; the display name at +0 and the LocalID at +42. At most 32 panels
; are listed. With none installed the choices are the four
; built-ins exactly as before.
buildcats:
        move.w  #0, $52200      ; panel count
        move.l  #0, $52204      ; panel list handle
        move.l  #$52204, -(sp)  ; &panelIDs
        move.l  #$52200, -(sp)  ; &panelCount
        sys     #$2DC           ; SysCreatePanelList
        lea     8(sp), sp
        lea     $52210, a4       ; choices cursor
        move.l  #CAT0, (a4)+
        move.l  #CAT1, (a4)+
        move.l  #CAT2, (a4)+
        move.l  #CAT3, (a4)+
        move.w  #4, $52208      ; total = 4 built-ins so far
        move.w  $52200, d2      ; panels found
        tst.w   d2
        beq     bc_done
        cmp.w   #32, d2
        ble     bc_cap
        move.w  #32, d2         ; cap the listing at 32 panels
bc_cap:
        move.l  $52204, -(sp)   ; handle
        sys     #$021           ; MemHandleLock
        addq.l  #4, sp
        tst.l   d0
        beq     bc_done
        movea.l d0, a3          ; item cursor (52-byte entries)
        lea     $52300, a5      ; LocalID cursor
bc_loop:
        move.l  a3, (a4)+       ; choice = item name
        move.l  42(a3), (a5)+   ; LocalID
        lea     52(a3), a3
        move.w  $52208, d0
        addq.w  #1, d0
        move.w  d0, $52208      ; total++
        subq.w  #1, d2
        bne     bc_loop
bc_done:
        rts
CAT0:   .dc.b "Formats", 0
CAT1:   .dc.b "Language", 0
CAT2:   .dc.b "System", 0
CAT3:   .dc.b "Licences", 0
; ---- sclRepeat from the Licences scrollbar: scroll the field ----
; Event data: scrollID @8, value @14, newValue @16. The delta is
; translated into FldScrollField lines + direction (a byte enum in
; the HIGH byte of its stack slot: 0 = winUp, 1 = winDown), then the
; bar is re-synced from the field's real position.
fh_scl:
        move.w  14(a0), d1      ; value
        move.w  16(a0), d2      ; newValue
        sub.w   d1, d2          ; delta (signed, in lines)
        move.w  d2, $52078      ; stash across the trap call
        move.w  #4, -(sp)       ; FrmGetObjectPtr(formP, 4) = the field
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $52068      ; fieldP
        move.w  $52078, d2      ; delta
        tst.w   d2
        beq     fh_scl_sync
        bpl     fh_scl_down
        neg.w   d2              ; lines = -delta, direction = winUp
        move.w  #0, -(sp)       ; direction slot: high byte 0
        bra     fh_scl_call
fh_scl_down:
        move.w  #$100, -(sp)    ; direction slot: high byte 1 = winDown
fh_scl_call:
        move.w  d2, -(sp)       ; linesToScroll
        move.l  $52068, -(sp)   ; fieldP
        sys     #$14C           ; FldScrollField
        lea     8(sp), sp
fh_scl_sync:
        bsr     lic_updscl
        moveq   #1, d0
        rts
; ---- keyDown: hardware up/down buttons page the Licences field ----
; Event data: chr @8 (chrPageUp $0B / chrPageDown $0C, the rocker
; keys). Only the Licences form (4000) has scrollable content; on
; the other panels the key is left unhandled. The field is scrolled
; by one page (fieldHeight - 1 lines, from FldGetScrollValues via
; lic_updscl) and the scrollbar is re-synced, the same end state
; the scrollbar arrows produce. $52074 stashes the chr across the
; trap calls (lic_updscl uses $5206C/$52078-$5207E).
fh_key:
        move.w  $52062, d0      ; current form
        cmp.w   #4000, d0
        bne     fh_key_no
        move.w  8(a0), d0       ; chr
        cmp.w   #$0B, d0        ; chrPageUp
        beq     fh_key_go
        cmp.w   #$0C, d0        ; chrPageDown
        bne     fh_key_no
fh_key_go:
        move.w  d0, $52074      ; stash chr
        move.w  #4, -(sp)       ; FrmGetObjectPtr(formP, 4) = the field
        move.l  $52064, -(sp)
        sys     #$183
        lea     6(sp), sp
        move.l  d0, $52068      ; fieldP
        bsr     lic_updscl      ; fills $5207C = fieldHeight (lines)
        move.w  $5207C, d2      ; lines = fieldHeight - 1 (one page)
        subq.w  #1, d2
        bgt     fh_key_lines
        moveq   #1, d2          ; never scroll zero lines
fh_key_lines:
        move.w  $52074, d0      ; chr
        cmp.w   #$0C, d0
        beq     fh_key_down
        move.w  #0, -(sp)       ; direction slot: high byte 0 = winUp
        bra     fh_key_call
fh_key_down:
        move.w  #$100, -(sp)    ; direction slot: high byte 1 = winDown
fh_key_call:
        move.w  d2, -(sp)       ; linesToScroll
        move.l  $52068, -(sp)   ; fieldP
        sys     #$14C           ; FldScrollField
        lea     8(sp), sp
        bsr     lic_updscl      ; scrollbar follows the field
        moveq   #1, d0
        rts
fh_key_no:
        moveq   #0, d0
        rts
; ---- ctlSelect: Done quits back to the Launcher ----
fh_ctl:
        move.w  8(a0), d0       ; data.ctlSelect.controlID
        cmp.w   #1099, d0       ; Done button
        beq     fh_quit
        moveq   #0, d0
        rts
fh_quit:
        move.w  #0, -(sp)       ; MemSet(postbuf, 22, 0)
        move.l  #22, -(sp)
        move.l  #$52100, -(sp)
        sys     #$27
        lea     10(sp), sp
        move.w  #22, $52100     ; eType = appStopEvent
        move.l  #$52100, -(sp)  ; EvtAddEventToQueue(postbuf)
        sys     #$11B
        addq.l  #4, sp
        moveq   #1, d0
        rts
; tblpeek: in a0 = byte table, d0 = index; out d0 = table[index]
tblpeek:
        movea.l a0, a1
        move.w  d0, d1
tp_loop:
        tst.w   d1
        beq     tp_done
        addq.l  #1, a1
        subq.w  #1, d1
        bra     tp_loop
tp_done:
        moveq   #0, d0
        move.b  (a1), d0
        rts
; ---- mapping tables ----
; Row order: 0 short date, 1 long date, 2 time, 3 week start,
; 4 number format, 5 units. CHOICES holds each row's
; SystemPreferencesChoice pre-shifted <<8 for the stack push.
CHOICES: .dc.w $0200, $0300, $0500, $0400, $0600, $2800
FWDPTRS: .dc.l FWD0, FWD1, FWD2, FWD3, FWD4, FWD5
REVPTRS: .dc.l REV0, REV1, REV2, REV3, REV4, REV5
; Short date: list index == DateFormatType value (0..6).
FWD0:   .dc.b 0, 1, 2, 3, 4, 5, 6
REV0:   .dc.b 0, 1, 2, 3, 4, 5, 6
; Long date: items are "Month D, Y" (dfMDYLongWithComma 7),
; "D Month, Y" (dfDMYLongWithComma 11), "D Month Y" (dfDMYLong 8),
; "Y Month D" (dfYMDLongWithSpace 13) -- official DateTime.h
; numbering (ToDo 326; Parm's old shifted numbering is retired).
FWD1:   .dc.b 7, 11, 8, 13
REV1:   .dc.b 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 1, 0, 3, 0, 0
; Time: items are the real panel's five strings, mapped to the
; official DateTime.h TimeFormatType values (ToDo 365; Parm's old
; private numbering 4/0/3/2/1 is retired): "HH:MM am/pm" =
; tfColonAMPM 1, "HH:MM" = tfColon24h 2, "HH.MM am/pm" =
; tfDotAMPM 4, "HH.MM" = tfDot24h 5, "HH,MM" = tfComma24h 8.
; REV2 is indexed by the TimeFormatType value (0..8); values the
; panel does not offer fall back to item 0.
FWD2:   .dc.b 1, 2, 4, 5, 8
REV2:   .dc.b 0, 0, 1, 0, 2, 3, 0, 0, 4
; Week starts: Sunday = 0, Monday = 1.
FWD3:   .dc.b 0, 1
REV3:   .dc.b 0, 1
; Number format: list index == NumberFormatType value (0..4).
FWD4:   .dc.b 0, 1, 2, 3, 4
REV4:   .dc.b 0, 1, 2, 3, 4
; Units: English (measurementSystem 0), Metric (1).
FWD5:   .dc.b 0, 1
REV5:   .dc.b 0, 1
; Language panel: no baked index<->LanguageType tables remain
; (ToDo 599-25). The popup items and the selection mapping come
; from the OS-owned list in 'Parm' feature 4 at panel open.
; ---- Licences panel text (form 4000, ToDo 82) ----
; Set into the read-only field with FldSetTextPtr at frmOpen. Short
; credit + license lines only; the full license texts live in
; fonts/ in the repo. Lines are narrow enough for the 144-wide
; field, so each source line is one visual line -- except the
; closing line added in ToDo 108 (the user's own wording, kept
; verbatim on one source line), which the field wraps.
LIC_TEXT:
; Amida de Go entry removed 2026-12-23 (user instruction): Amida
; is no longer bundled (remote-download target) and its licence
; is unconfirmed, so it must not appear in the Licences panel.
        .dc.b   "Misaki Gothic", 10
        .dc.b   "8-dot Japanese font", 10
        .dc.b   "by Num Kadoma", 10
        .dc.b   "License: free use / copy /", 10
        .dc.b   "redistribution permitted", 10
        .dc.b   "with or without modification.", 10
        .dc.b   10
        .dc.b   "Shinonome Gothic 12", 10
        .dc.b   "12-dot Japanese font", 10
        .dc.b   "License: Public Domain.", 10
        .dc.b   10
        .dc.b   "Address2 / Date2 /", 10
        .dc.b   "Memo2 / ToDo2", 10
        .dc.b   "Portions copyright (c) 1998", 10
        .dc.b   "3Com Corporation or its", 10
        .dc.b   "subsidiaries.", 10
        .dc.b   "All rights reserved.", 10
        .dc.b   10
; ToDo 599-15: LLM-translation disclosure. The translation
; tables are provided ones (not made here), native-speaker
; review has not been done yet.
        .dc.b   "Translations were made", 10
        .dc.b   "by an LLM from provided", 10
        .dc.b   "translation tables and", 10
        .dc.b   "have not been reviewed", 10
        .dc.b   "by native speakers yet.", 10
        .dc.b   "They may contain errors.", 10
        .dc.b   "Correction proposals:", 10
        .dc.b   "please file a GitHub", 10
        .dc.b   "Issue.", 10
        .dc.b   10
        .dc.b   "and Special thanks to all Palm OS related developper and users!", 0
