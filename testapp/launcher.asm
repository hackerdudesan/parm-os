; PARM OS 3.5 - Launcher app (self-authored .prc, creator 'NLCH').
; The device's application launcher, icon-grid edition (2026-11-24).
; On start it enumerates every installed 'appl' database with
; DmGetNextDatabaseByTypeCreator and reads each name / attributes /
; version with DmDatabaseInfo, then draws a scrollable icon grid.
; The displayed name is the app's 'tAIN' 1000 resource (its icon
; name) when it has one, falling back to the database name --
; the real launcher's behaviour (§4-90).
; each cell shows the app's own icon (the 'tAIB' 1000 resource of its
; database, drawn with WinDrawBitmap -- the OS layer picks the family
; member matching the current screen depth, so grayscale and color
; icons render in kind) above its name. Apps without an icon get a
; generic framed glyph.
;
; Interaction:
;   tap            launch the app (SysAppLaunch; the OS records the
;                  request in palm.launchRequest and stops this app
;                  with appStopEvent; the host performs the switch.
;                  HOME in a launched app is wired by the host to
;                  relaunch this launcher.)
;   drag           scroll the grid (pen drag), the on-screen rocker
;                  (pageUp / pageDown keyDown) pages by a screen, and
;                  tapping the scrollbar track above / below the
;                  thumb pages up / down.
;   long press     (pen held ~0.5 s without moving) opens a menu for
;                  the app: "Info" (name / creator / type / version /
;                  size / resource count), "Delete App" (with a
;                  confirm screen; deletes the app database and every
;                  other database with the same creator, i.e. its
;                  data), "Delete Data" (with a confirm screen;
;                  deletes only the other databases with the same
;                  creator -- the app itself stays), "Cancel".
;                  Built-in apps (the ones embedded in the host page;
;                  DmDatabaseInfo reports them with the read-only
;                  attribute, and DmDeleteDatabase refuses them) show
;                  an explanatory note instead of "Delete App", but
;                  their data databases can still be removed through
;                  "Delete Data" -- since §4-81 this is how the PIM
;                  data databases (DatebookDB, AddressDB, ToDoDB,
;                  MemoDB) are wiped, replacing the removed page-side
;                  PIM wipe of §4-67; the owning app recreates an
;                  empty database on its next launch.
; The launcher excludes itself (creator 'NLCH') from the list.
; ToDo 508 (user instruction 2026-12-22): after enumeration the
; entry table is sorted by application (display) name -- the
; tAIN icon name when present, else the database name -- so
; built-in and user-installed apps share one name order,
; independent of registration/install order. Comparison folds
; ASCII a-z to A-Z (caseless); other bytes (Shift-JIS lead and
; trail bytes, halfwidth kana) compare as unsigned bytes, so
; Japanese names sort after ASCII names in byte order. Ties
; break by creator, then dbID, for a stable deterministic
; order.
; §4-212 (ToDo 142): the Launcher also has a menu bar
; (Launcher > about Launcher, MBAR 1000) and adds the same item to
; the command bar on menuCmdBarOpenEvent; either path shows the
; Talt 1000 information dialog ("Launcher 1.0 2026"). Menu and
; command-bar events are passed to MenuHandleEvent in every event
; loop below, per the documented Palm OS event-loop order.
; §4-215 (ToDo 145): the screen is a standard form like the PIM
; apps' -- tFRM 1000 (title object "Launcher", menuRscId 1000)
; loaded the documented way (Palm OS SDK Reference, Document
; 3003-002): FrmGotoForm(1000) queues frmLoadEvent; the loop
; answers it with FrmInitForm / FrmSetActiveForm /
; FrmSetEventHandler, and every event then goes through
; MenuHandleEvent(NULL, ...) -- the menu bar comes from the
; form's menuRscId -- and FrmDispatchEvent, whose handler draws
; the form (FrmDrawForm: the standard title) and the icon grid
; under it on frmOpenEvent / frmUpdateEvent. A title tap opens
; the menu through that standard path; the command-bar info
; button sits at the left end (menuCmdBarOnLeft), like the
; buttons the PIM apps add (ToDo 191).
; §4-267 (audit after ToDo 194): every loop runs the documented
; chain SysHandleEvent -> MenuHandleEvent -> app events ->
; FrmDispatchEvent (the app events were intercepted ahead of
; Sys/MenuHandleEvent before), and the form handler paints the
; grid on frmOpen/frmUpdate only while the grid is the current
; screen -- the custom sub-screens (long-press menu, info,
; confirm, notices) set the screen mode at $53A7C so an OS
; frmUpdateEvent cannot paint the grid over them.
;
; Fixed RAM map:
;   $53000 event buffer (24 B)      $53040 Dm search state
;   $53060 name buffer (32 B)       $53090 creator out (4 B)
;   $53094 attr out (2 B)           $53096 version out (2 B)
;   $53098 type out (4 B)           $530A0 app count (2 B)
;   $530A2 total grid rows (2 B)    $530A4 launch result (4 B)
;   $530A8 top row (2 B)            $530AA selected entry (2 B)
;   $530AC press X (2 B)            $530AE press Y (2 B)
;   $530B0 rectangle scratch (8 B)  $530B8 press tick (4 B)
;   $530BC drag flag (2 B)          $530C0 top row at press (2 B)
;   $530C2 cell index scratch (2 B) $530C4 scrollbar thumb Y (2 B)
;   $530C6 scrollbar thumb H (2 B)  $530C8 scratch long (4 B)
;   $530CC scratch long 2 (4 B)     $530D0 line buffer (48 B)
;   $530F0 entry stack pointer (4 B)
;   $54000 entries: 128 x 44 B (dbID(4), creator(4), attr(2), ver(2),
;          name[32]) -- ends at $55600. The table used to sit at
;          $53100 with room for 48, but the capacity check never
;          fired (ToDo 202, see enumerate) and enumeration with
;          more installed apps overflowed into the scratch cells
;          above it; the table now lives clear of every scratch
;          cell with room for 128 apps.
;   $53980 delete list: 24 x LocalID (4 B)  $539F0 delete count (2 B)
;   $53948 DmGetNextDatabaseByTypeCreator dbID out (4 B)
;   $539F2 delete-failed flag (2 B)
;   $539F4 delete mode (2 B): 0 = app + data, 1 = data only (§4-81)
;   $53A00 'tver' buffer (40 B)
;   $53A30 icon open ref (4 B)      $53A34 icon handle (4 B)
;   $53A38 icon bitmap ptr (4 B)    $53A3C scratch X (2 B)
;   $53A3E scratch Y (2 B)          $53A40 scratch Y2 (2 B)
;   $53A42 scratch X2 (2 B)         $53A44 scratch W (2 B)
;   $53A46 scratch len (2 B)        $53A48 scratch H (2 B)
;   $53A4A-$53A4E unused (the fixed cell layout needs no icon metrics)
;   $53A50 info open ref (4 B)      $53A54 info total bytes (4 B)
;   $53A58 info handle (4 B)        $53A5C delete current ID (4 B)
;   $53A60 number buffer (16 B)
;   $53A70 name Y (2 B)             $53A72 icon draw X (2 B)
;   $53A74 icon draw Y (2 B)        $53A76 form ptr (4 B)
;   $53A7A MenuHandleEvent error out (2 B)
;   $53A7C screen mode (2 B): 0 = icon grid, nonzero = a custom
;          sub-screen (long-press menu / info / confirm / notice)
;          is up over the form -- the form handler must not paint
;          the grid over it on frmOpen/frmUpdate (audit §4-267)
;   $53A7E sort pass index (2 B)    $53A80 sort inner index (2 B)
;   $53A84 sort swap temp entry (44 B, ToDo 508)
;   $53AB0-$53FFF unused (the fixed cell layout needs no icon
;   metrics; this range held the removed ink-measurement scratch)
; Grid layout: the form's standard title occupies the top band
; (title box + rule, §4-215), cells from y=20; a cell is 53 x 35,
; so 4 rows x 35 = 140 fill y=20..160 under the title (user
; proposal 2026-11-25: four rows visible at once).
; Inside a cell the layout is hard-coded (user directives
; 2026-11-24/25): the icon area is 32 x 21 and the 11 rows
; under it are the app name's display area -- 32 rows of
; content in a 35-row cell, the spare 3 rows split as 1 row
; above the icon area and 2 rows below the name area. So the
; icon area is cellY+1 .. cellY+21 and the name area is
; cellY+22 .. cellY+32. Every app -- built-in or
; user-installed, they all reach drawCell through the one
; enumerate/draw path -- is drawn at the same place by the
; same code: the icon is centered horizontally in the cell
; (x = cellX + (53 - w) / 2) and placed in the 21-row icon
; area (centered vertically when shorter than 21 rows,
; starting at the area top when taller: the common 32x32
; icons carry their artwork in the top ~21 rows with
; transparency below, which then overlaps the name area's
; empty top rows harmlessly -- the name is drawn after the
; icon). The name is centered horizontally on the fixed line
; cellY + 22 and truncated to at most 50 px wide (drawName
; drops trailing characters until FntCharsWidth fits).
; Earlier revisions measured each icon's artwork bottom (from
; the framebuffer, then from the decoded bitmap data) to place
; the name; the user replaced that with this fixed layout.
; 3 columns, 4 visible rows. The grid spans y=20..160; the
; scrollbar track is (153,20,6,140).
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_main
        moveq   #0, d0
        rts
pm_main:
        move.l  sp, $530F0      ; entry stack pointer (see exitApp)
        move.l  #0, $53A76      ; form ptr (set on frmLoadEvent)
        move.w  #0, $53A7C      ; screen mode = icon grid
        move.w  #0, $530A8      ; topRow = 0
        bsr     enumerate
        move.w  #1000, -(sp)    ; FrmGotoForm(1000): queues the
        sys     #$19B           ; frmLoadEvent the loop answers
        lea     2(sp), sp       ; (menuDispatch); the handler
                                ; draws form + grid on frmOpen
evloop:
        move.l  #-1, -(sp)      ; EvtGetEvent(evbuf, evtWaitForever)
        move.l  #$53000, -(sp)
        sys     #$11D
        lea     8(sp), sp
        bsr     menuDispatch    ; MenuHandleEvent / menu / cmd bar
        cmp.w   #2, d0          ; about dialog was shown: redraw
        beq     toGrid
        tst.w   d0
        bne     evloop          ; handled by the menu manager
        move.w  $53000, d0      ; eType
        cmp.w   #22, d0         ; appStopEvent
        beq     exitApp
        cmp.w   #1, d0          ; penDownEvent
        beq     evpen
        cmp.w   #4, d0          ; keyDownEvent
        beq     evkey
        bra     evloop
evkey:
        move.w  $53008, d0      ; chr (keyDown data @+8)
        cmp.w   #$0B, d0        ; pageUpChr
        beq     evPageUp
        cmp.w   #$0C, d0        ; pageDownChr
        beq     evPageDown
        bra     evloop
evPageUp:
        move.w  $530A8, d0
        subq.w  #4, d0
        bge     evPgSet
        moveq   #0, d0
evPgSet:
        move.w  d0, $530A8
        bsr     draw
        bra     evloop
evPageDown:
        move.w  $530A8, d0
        addq.w  #4, d0
        move.w  d0, $530A8      ; draw clamps to the last page
        bsr     draw
        bra     evloop
evpen:
        move.w  $53006, d0      ; pen y: above the grid is the form
        cmp.w   #20, d0         ; title -- a title tap already opened
        blt     evloop          ; the menu in menuDispatch (§4-215)
evpenGrid:
        move.w  $530A2, d2      ; without overflow there is no
        cmp.w   #4, d2          ; scrollbar: the full width is cells
        ble     evpenCell
        move.w  $53004, d0      ; pen x (event data @+4)
        cmp.w   #152, d0        ; scrollbar zone?
        blt     evpenCell
        bsr     sbGeom          ; thumb Y -> $530C4, thumb H -> $530C6
        move.w  $53006, d1      ; pen y (reloaded: sbGeom clobbers d1)
        cmp.w   $530C4, d1
        blt     evPageUp        ; tap above the thumb: page up
        move.w  $530C4, d2
        add.w   $530C6, d2
        cmp.w   d2, d1
        bge     evPageDown      ; tap below the thumb: page down
        bra     evloop          ; tap on the thumb itself: ignore
evpenCell:
        move.w  $53004, d0      ; pen x
        move.w  $53006, d1      ; pen y
        bsr     cellFromXY      ; d0 = entry index or -1
        tst.w   d0
        bmi     evloop
        move.w  d0, $530AA      ; selIdx
        move.w  $53004, $530AC  ; pressX
        move.w  $53006, $530AE  ; pressY
        move.w  $530A8, $530C0  ; topRow at press
        bra     pressTrack

; ---- press tracking: tap = launch, hold = menu, move = drag ----
pressTrack:
        bsr     invertCellSel   ; visual feedback on the pressed cell
        sys     #$F7            ; TimGetTicks
        move.l  d0, $530B8      ; pressTick
        move.w  #0, $530BC      ; dragFlag = 0
pressLoop:
        move.l  #5, -(sp)       ; EvtGetEvent(evbuf, 5 ticks)
        move.l  #$53000, -(sp)
        sys     #$11D
        lea     8(sp), sp
        bsr     menuDispatch
        tst.w   d0
        beq     pressEvent      ; not a menu/command-bar event
        tst.w   $530BC          ; menu took over mid-press: cancel
        bne     evloop          ; the press (drop its feedback)
        bsr     invertCellSel
        bra     evloop
pressEvent:
        move.w  $53000, d0      ; eType
        cmp.w   #22, d0         ; appStopEvent
        beq     exitApp
        cmp.w   #2, d0          ; penUpEvent
        beq     pressUp
        cmp.w   #3, d0          ; penMoveEvent
        beq     pressMove
        tst.w   d0              ; nilEvent (the 5-tick wait elapsed)
        bne     pressLoop
        tst.w   $530BC          ; no long press once a drag started
        bne     pressLoop
        sys     #$F7            ; TimGetTicks
        sub.l   $530B8, d0
        cmp.l   #50, d0         ; held for 50 ticks (0.5 s)?
        blt     pressLoop
        bsr     invertCellSel   ; restore the cell, then open the menu
        bra     appMenu
pressUp:
        tst.w   $530BC
        bne     evloop          ; a drag just ends; the grid is drawn
        bsr     invertCellSel   ; restore the cell
        move.w  $53004, d0      ; up x
        move.w  $53006, d1      ; up y
        bsr     cellFromXY
        cmp.w   $530AA, d0      ; released over the same cell?
        bne     evloop
        ; SysAppLaunch(cardNo=0, dbID, launchFlags=$000E, cmd=0,
        ;              cmdPBP=NULL, resultP) -- the OS records the
        ; request and queues appStopEvent, so the loop exits next.
        move.w  $530AA, d0
        bsr     entryPtr        ; a2 = entry
        move.l  #$530A4, -(sp)  ; resultP
        move.l  #0, -(sp)       ; cmdPBP
        move.w  #0, -(sp)       ; cmd = sysAppLaunchCmdNormalLaunch
        move.w  #$000E, -(sp)   ; launchFlags: NewStack|NewGlobals|UIApp
        move.l  (a2), -(sp)     ; dbID of the tapped entry
        move.w  #0, -(sp)       ; cardNo
        sys     #$8E
        lea     18(sp), sp
        bra     evloop
pressMove:
        move.w  $53004, d0      ; current x
        move.w  $53006, d1      ; current y
        tst.w   $530BC
        bne     dragMove
        move.w  d0, d2          ; |dx| past the drag threshold (8 px)?
        sub.w   $530AC, d2
        bpl     pmDxPos
        neg.w   d2
pmDxPos:
        cmp.w   #8, d2
        bgt     dragStart
        move.w  d1, d2          ; |dy| past the threshold?
        sub.w   $530AE, d2
        bpl     pmDyPos
        neg.w   d2
pmDyPos:
        cmp.w   #8, d2
        bgt     dragStart
        bra     pressLoop
dragStart:
        move.w  #1, $530BC      ; dragFlag = 1
        bsr     invertCellSel   ; drop the press feedback
dragMove:
        move.w  $53006, d0      ; totalDy = current y - pressY
        sub.w   $530AE, d0
        bsr     sdiv35          ; d0 = trunc(totalDy / 35)
        move.w  $530C0, d1      ; newTop = topAtStart - rows
        sub.w   d0, d1
        bpl     dmClampHi
        moveq   #0, d1
dmClampHi:
        move.w  $530A2, d0      ; maxTop = totalRows - 4 (draw clamps
        subq.w  #4, d0          ; too, this keeps the compare honest)
        bge     dmCmp
        moveq   #0, d0
dmCmp:
        cmp.w   d0, d1
        ble     dmSet
        move.w  d0, d1
dmSet:
        cmp.w   $530A8, d1
        beq     pressLoop
        move.w  d1, $530A8
        bsr     draw
        bra     pressLoop

; ---- long-press menu: Info / Delete App / Delete Data / Cancel ----
appMenu:
        move.w  #1, $53A7C      ; sub-screen up (long-press menu)
        bsr     drawMenu
menuLoop:
        move.l  #-1, -(sp)
        move.l  #$53000, -(sp)
        sys     #$11D
        lea     8(sp), sp
        bsr     menuDispatch
        cmp.w   #2, d0
        beq     appMenu         ; about shown: redraw this menu
        tst.w   d0
        bne     menuLoop
        move.w  $53000, d0
        cmp.w   #22, d0
        beq     exitApp
        cmp.w   #1, d0
        bne     menuLoop
        move.w  $53004, d0      ; pen x
        move.w  $53006, d1      ; pen y
        moveq   #28, d2         ; Info button (28,36,104,16)
        moveq   #36, d3
        move.w  #104, d4
        moveq   #16, d5
        bsr     hitBtn
        tst.w   d0
        bne     menuInfo
        move.w  $530AA, d0      ; built-in apps have no Delete App button
        bsr     entryPtr
        move.w  8(a2), d0       ; attr
        and.w   #2, d0          ; dmHdrAttrReadOnly
        bne     menuDataHit
        move.w  $53004, d0
        move.w  $53006, d1
        moveq   #28, d2         ; Delete App button (28,60,104,16)
        moveq   #60, d3
        move.w  #104, d4
        moveq   #16, d5
        bsr     hitBtn
        tst.w   d0
        bne     confirmScreen
menuDataHit:
        move.w  $53004, d0
        move.w  $53006, d1
        moveq   #28, d2         ; Delete Data button (28,84,104,16)
        moveq   #84, d3
        move.w  #104, d4
        moveq   #16, d5
        bsr     hitBtn
        tst.w   d0
        bne     menuData
menuCancelHit:
        move.w  $53004, d0
        move.w  $53006, d1
        moveq   #28, d2         ; Cancel button (28,108,104,16)
        move.w  #108, d3
        move.w  #104, d4
        moveq   #16, d5
        bsr     hitBtn
        tst.w   d0
        bne     toGrid
        bra     menuLoop
menuInfo:
        bsr     infoScreen
        bra     appMenu
menuData:
        move.w  #1, $539F4      ; delete mode = data only
        bsr     collectDbs
        tst.w   $539F0
        beq     noDataScreen
        bra     confirmDataScreen
toGrid:
        bsr     draw
        bra     evloop

drawMenu:
        bsr     eraseScreen
        move.w  $530AA, d0
        bsr     entryPtr        ; a2 = entry
        lea     12(a2), a0      ; title: the app name, truncated
        moveq   #6, d2          ; field x
        move.w  #148, d3        ; field width
        moveq   #4, d1          ; y
        bsr     drawFitText     ; (a0, y=d1, fieldX=d2, fieldW=d3)
        bsr     drawTitleLine
        lea     lblInfo, a0     ; Info button
        moveq   #28, d1
        moveq   #36, d2
        move.w  #104, d3
        moveq   #16, d4
        bsr     drawBtnS
        move.w  $530AA, d0
        bsr     entryPtr
        move.w  8(a2), d0       ; attr
        and.w   #2, d0
        bne     dmBuiltin
        lea     lblDeleteApp, a0 ; Delete App button
        moveq   #28, d1
        moveq   #60, d2
        move.w  #104, d3
        moveq   #16, d4
        bsr     drawBtnS
        bra     dmData
dmBuiltin:
        lea     lblBuiltin1, a0 ; "Built-in app."
        moveq   #62, d1
        moveq   #0, d2
        move.w  #160, d3
        bsr     drawCtrS
        lea     lblBuiltin2, a0 ; "It cannot be deleted."
        moveq   #74, d1
        moveq   #0, d2
        move.w  #160, d3
        bsr     drawCtrS
dmData:
        lea     lblDeleteData, a0 ; Delete Data button
        moveq   #28, d1
        moveq   #84, d2
        move.w  #104, d3
        moveq   #16, d4
        bsr     drawBtnS
        lea     lblCancel, a0   ; Cancel button
        moveq   #28, d1
        moveq   #108, d2
        move.w  #104, d3
        moveq   #16, d4
        bsr     drawBtnS
        rts

; ---- info screen (bsr; returns on Back) ----
infoScreen:
        move.w  #2, $53A7C      ; sub-screen up (info)
        move.w  $530AA, d0
        bsr     entryPtr        ; a2 = entry (kept throughout)
        move.l  #0, $53A50      ; infoRef = 0
        move.l  #0, $530CC      ; resource count = 0
        move.l  #0, $53A54      ; total bytes = 0
        move.b  #0, $53A00      ; 'tver' buffer empty
        move.w  #1, -(sp)       ; DmOpenDatabase(0, dbID, readOnly)
        move.l  (a2), -(sp)
        move.w  #0, -(sp)
        sys     #$49
        lea     8(sp), sp
        move.l  d0, $53A50
        beq     infoDraw
        ; DmDatabaseSize(0, dbID, &numRecords, &dataBytes, &totalBytes)
        move.l  #$53A54, -(sp)  ; totalBytesP
        move.l  #$530C8, -(sp)  ; dataBytesP (scratch)
        move.l  #$530CC, -(sp)  ; numRecordsP
        move.l  (a2), -(sp)     ; dbID
        move.w  #0, -(sp)       ; cardNo
        sys     #$48
        lea     18(sp), sp
        ; 'tver' 1000: the app's own version string, when present
        move.l  #0, -(sp)       ; DmFindResource(ref, 'tver', 1000, 0)
        move.w  #1000, -(sp)
        move.l  #$74766572, -(sp)
        move.l  $53A50, -(sp)
        sys     #$65
        lea     14(sp), sp
        cmp.w   #-1, d0
        beq     infoClose
        move.w  d0, -(sp)       ; DmGetResourceIndex(ref, index)
        move.l  $53A50, -(sp)
        sys     #$6E
        lea     6(sp), sp
        move.l  d0, $53A58      ; handle
        beq     infoClose
        move.l  $53A58, -(sp)   ; MemHandleLock(handle)
        sys     #$21
        lea     4(sp), sp
        tst.l   d0
        beq     infoClose
        movea.l d0, a0          ; copy the string (max 38 chars)
        lea     $53A00, a1
        moveq   #38, d1
infoTverCp:
        move.b  (a0)+, d0
        move.b  d0, (a1)+
        beq     infoTverDone
        subq.w  #1, d1
        bgt     infoTverCp
        move.b  #0, (a1)
infoTverDone:
        move.l  $53A58, -(sp)   ; MemHandleUnlock(handle)
        sys     #$22
        lea     4(sp), sp
infoClose:
        move.l  $53A50, -(sp)   ; DmCloseDatabase(ref)
        sys     #$4A
        lea     4(sp), sp
infoDraw:
        bsr     eraseScreen
        lea     lblInfoTitle, a0 ; "App Info"
        moveq   #6, d1
        moveq   #4, d2
        bsr     drawTxtS
        bsr     drawTitleLine
        ; Name: <name>
        lea     $530D0, a0
        lea     lblName, a1
        bsr     appendStr
        move.w  $530AA, d0
        bsr     entryPtr
        lea     12(a2), a1
        bsr     appendStr
        lea     $530D0, a0
        moveq   #32, d1
        bsr     drawLine8S
        ; Creator: <creator>
        lea     $530D0, a0
        lea     lblCreator, a1
        bsr     appendStr
        move.w  $530AA, d0
        bsr     entryPtr
        lea     4(a2), a1       ; creator: 4 chars, not NUL-terminated
        moveq   #3, d1
infoCrCp:
        move.b  (a1)+, (a0)+
        subq.w  #1, d1
        bge     infoCrCp
        move.b  #0, (a0)
        lea     $530D0, a0
        moveq   #45, d1
        bsr     drawLine8S
        ; Type: appl
        lea     lblType, a0
        moveq   #58, d1
        bsr     drawLine8S
        ; Version: <'tver' string, else the header version number>
        lea     $530D0, a0
        lea     lblVersion, a1
        bsr     appendStr
        tst.b   $53A00
        beq     infoVerNum
        lea     $53A00, a1
        bsr     appendStr
        bra     infoVerDraw
infoVerNum:
        move.w  $530AA, d0
        bsr     entryPtr
        move.w  10(a2), d0      ; header version
        ext.l   d0
        lea     $53A60, a0      ; number buffer
        bsr     numToStr
        bsr     lineCursor      ; a0 -> NUL of the line being built
        lea     $53A60, a1
        bsr     appendStr
infoVerDraw:
        lea     $530D0, a0
        moveq   #71, d1
        bsr     drawLine8S
        ; Size: <totalBytes> bytes
        lea     $530D0, a0
        lea     lblSize, a1
        bsr     appendStr
        move.l  $53A54, d0
        lea     $53A60, a0
        bsr     numToStr
        bsr     lineCursor      ; a0 -> NUL of the line being built
        lea     $53A60, a1
        bsr     appendStr
        lea     lblBytes, a1
        bsr     appendStr
        lea     $530D0, a0
        moveq   #84, d1
        bsr     drawLine8S
        ; Resources: <count>
        lea     $530D0, a0
        lea     lblRes, a1
        bsr     appendStr
        move.l  $530CC, d0
        lea     $53A60, a0
        bsr     numToStr
        bsr     lineCursor
        lea     $53A60, a1
        bsr     appendStr
        lea     $530D0, a0
        moveq   #97, d1
        bsr     drawLine8S
        ; Back button (52,138,56,16)
        lea     lblBack, a0
        moveq   #52, d1
        move.w  #138, d2
        moveq   #56, d3
        moveq   #16, d4
        bsr     drawBtnS
        bra     infoLoop        ; ToDo 171: without this the draw
                                ; fell into infoRedraw and the info
                                ; screen erased/redrew forever,
                                ; never reaching EvtGetEvent
infoRedraw:
        move.w  $530AA, d0
        bsr     entryPtr        ; a2 = entry (menuDispatch may
        bra     infoDraw        ; have clobbered registers)
infoLoop:
        move.l  #-1, -(sp)
        move.l  #$53000, -(sp)
        sys     #$11D
        lea     8(sp), sp
        bsr     menuDispatch
        cmp.w   #2, d0
        beq     infoRedraw      ; about shown: redraw this screen
        tst.w   d0
        bne     infoLoop
        move.w  $53000, d0
        cmp.w   #22, d0
        beq     exitApp
        cmp.w   #1, d0
        bne     infoLoop
        move.w  $53004, d0
        move.w  $53006, d1
        moveq   #52, d2         ; Back button (52,138,56,16)
        move.w  #138, d3
        moveq   #56, d4
        moveq   #16, d5
        bsr     hitBtn
        tst.w   d0
        beq     infoLoop
        rts

; ---- delete confirmation (entered by bra from the menu) ----
confirmScreen:
        move.w  #3, $53A7C      ; sub-screen up (delete confirm)
        bsr     eraseScreen
        lea     $530D0, a0      ; "Delete <name>?"
        lea     lblDeletePre, a1
        bsr     appendStr
        move.w  $530AA, d0
        bsr     entryPtr
        lea     12(a2), a1
        bsr     appendStr
        lea     lblQ, a1
        bsr     appendStr
        lea     $530D0, a0
        moveq   #44, d1
        moveq   #0, d2
        move.w  #160, d3
        bsr     drawCtrS
        lea     lblDelData1, a0 ; "Its records and data"
        moveq   #58, d1
        moveq   #0, d2
        move.w  #160, d3
        bsr     drawCtrS
        lea     lblDelData2, a0 ; "will also be deleted."
        moveq   #70, d1
        moveq   #0, d2
        move.w  #160, d3
        bsr     drawCtrS
        lea     lblDelete, a0   ; Delete button (14,100,60,16)
        moveq   #14, d1
        moveq   #100, d2
        moveq   #60, d3
        moveq   #16, d4
        bsr     drawBtnS
        lea     lblCancel, a0   ; Cancel button (86,100,60,16)
        moveq   #86, d1
        moveq   #100, d2
        moveq   #60, d3
        moveq   #16, d4
        bsr     drawBtnS
confLoop:
        move.l  #-1, -(sp)
        move.l  #$53000, -(sp)
        sys     #$11D
        lea     8(sp), sp
        bsr     menuDispatch
        cmp.w   #2, d0
        beq     confirmScreen        ; about shown: redraw this screen
        tst.w   d0
        bne     confLoop
        move.w  $53000, d0
        cmp.w   #22, d0
        beq     exitApp
        cmp.w   #1, d0
        bne     confLoop
        move.w  $53004, d0
        move.w  $53006, d1
        moveq   #14, d2         ; Delete button (14,100,60,16)
        moveq   #100, d3
        moveq   #60, d4
        moveq   #16, d5
        bsr     hitBtn
        tst.w   d0
        bne     doDelete
        move.w  $53004, d0
        move.w  $53006, d1
        moveq   #86, d2         ; Cancel button (86,100,60,16)
        moveq   #100, d3
        moveq   #60, d4
        moveq   #16, d5
        bsr     hitBtn
        tst.w   d0
        bne     appMenu
        bra     confLoop

; ---- data-delete confirmation (entered by bra from the menu) ----
confirmDataScreen:
        move.w  #4, $53A7C      ; sub-screen up (data confirm)
        bsr     eraseScreen
        lea     $530D0, a0      ; "Delete data of <name>?"
        lea     lblDelDataPre, a1
        bsr     appendStr
        move.w  $530AA, d0
        bsr     entryPtr
        lea     12(a2), a1
        bsr     appendStr
        lea     lblQ, a1
        bsr     appendStr
        lea     $530D0, a0
        moveq   #44, d1
        moveq   #0, d2
        move.w  #160, d3
        bsr     drawCtrS
        lea     lblDataDel1, a0 ; "Its data databases will"
        moveq   #58, d1
        moveq   #0, d2
        move.w  #160, d3
        bsr     drawCtrS
        lea     lblDataDel2, a0 ; "be deleted. The app stays."
        moveq   #70, d1
        moveq   #0, d2
        move.w  #160, d3
        bsr     drawCtrS
        lea     lblDelete, a0   ; Delete button (14,100,60,16)
        moveq   #14, d1
        moveq   #100, d2
        moveq   #60, d3
        moveq   #16, d4
        bsr     drawBtnS
        lea     lblCancel, a0   ; Cancel button (86,100,60,16)
        moveq   #86, d1
        moveq   #100, d2
        moveq   #60, d3
        moveq   #16, d4
        bsr     drawBtnS
confDataLoop:
        move.l  #-1, -(sp)
        move.l  #$53000, -(sp)
        sys     #$11D
        lea     8(sp), sp
        bsr     menuDispatch
        cmp.w   #2, d0
        beq     confirmDataScreen        ; about shown: redraw this screen
        tst.w   d0
        bne     confDataLoop
        move.w  $53000, d0
        cmp.w   #22, d0
        beq     exitApp
        cmp.w   #1, d0
        bne     confDataLoop
        move.w  $53004, d0
        move.w  $53006, d1
        moveq   #14, d2         ; Delete button (14,100,60,16)
        moveq   #100, d3
        moveq   #60, d4
        moveq   #16, d5
        bsr     hitBtn
        tst.w   d0
        bne     doDeleteData
        move.w  $53004, d0
        move.w  $53006, d1
        moveq   #86, d2         ; Cancel button (86,100,60,16)
        moveq   #100, d3
        moveq   #60, d4
        moveq   #16, d5
        bsr     hitBtn
        tst.w   d0
        bne     appMenu
        bra     confDataLoop

; ---- "no data databases" notice (entered by bra from the menu) ----
noDataScreen:
        move.w  #5, $53A7C      ; sub-screen up (no-data notice)
        bsr     eraseScreen
        lea     lblNoData, a0   ; "No data databases."
        moveq   #60, d1
        moveq   #0, d2
        move.w  #160, d3
        bsr     drawCtrS
        lea     lblOK, a0       ; OK button (52,96,56,16)
        moveq   #52, d1
        moveq   #96, d2
        moveq   #56, d3
        moveq   #16, d4
        bsr     drawBtnS
noDataLoop:
        move.l  #-1, -(sp)
        move.l  #$53000, -(sp)
        sys     #$11D
        lea     8(sp), sp
        bsr     menuDispatch
        cmp.w   #2, d0
        beq     noDataScreen        ; about shown: redraw this screen
        tst.w   d0
        bne     noDataLoop
        move.w  $53000, d0
        cmp.w   #22, d0
        beq     exitApp
        cmp.w   #1, d0
        bne     noDataLoop
        move.w  $53004, d0
        move.w  $53006, d1
        moveq   #52, d2
        moveq   #96, d3
        moveq   #56, d4
        moveq   #16, d5
        bsr     hitBtn
        tst.w   d0
        beq     noDataLoop
        bra     appMenu

; ---- collect every database with the selected app's creator ----
; Delete mode ($539F4): 0 = the app itself plus its data (Delete
; App), 1 = data only (Delete Data: the app database is skipped).
; Result: LocalIDs at $53980, count at $539F0; the app's own dbID
; is left at $530C8. Clobbers a2, a3, d0, d3.
collectDbs:
        move.w  #0, $539F0      ; delete count
        move.w  $530AA, d0
        bsr     entryPtr
        move.l  (a2), $530C8    ; the app's own dbID
        movea.l #$53980, a3     ; list cursor
        move.w  #$100, d3       ; newSearch (Boolean: value in the high byte of its word slot)
delCollLoop:
        move.l  #$53948, -(sp)  ; dbIDP (the documented ABI delivers the
        move.l  #0, -(sp)       ;   result through the out-parameters)
        move.w  #0, -(sp)       ; onlyLatestVersion = false
        move.w  $530AA, d0
        bsr     entryPtr
        move.l  4(a2), -(sp)    ; creator
        move.l  #0, -(sp)       ; type = 0: any
        move.l  #$53040, -(sp)  ; stateP
        move.w  d3, -(sp)       ; newSearch
        sys     #$78            ; DmGetNextDatabaseByTypeCreator
        lea     24(sp), sp
        tst.w   d0              ; Err: nonzero = no more databases
        bne     delCollDone
        tst.w   $539F4          ; data-only mode skips the app itself
        beq     delCollStore
        move.l  $53948, d0
        cmp.l   $530C8, d0
        beq     delCollNext
delCollStore:
        move.l  $53948, (a3)+   ; the found dbID
        addq.w  #1, $539F0
delCollNext:
        moveq   #0, d3
        cmpi.w  #24, $539F0
        blt     delCollLoop
delCollDone:
        rts

; ---- perform the app deletion: the app database and every other
; ---- database with its creator (its data) ----
doDelete:
        move.w  #0, $539F4      ; delete mode = app + data
        move.w  #0, $539F2      ; delete-failed flag
        bsr     collectDbs
        movea.l #$53980, a3
        move.w  $539F0, d4      ; remaining
delLoop:
        tst.w   d4
        beq     delDone
        move.l  (a3)+, d0
        move.l  d0, $53A5C      ; current ID
        move.l  d0, -(sp)       ; DmDeleteDatabase(0, dbID)
        move.w  #0, -(sp)
        sys     #$42
        lea     6(sp), sp
        tst.w   d0
        beq     delNext
        move.l  $53A5C, d0      ; a failure on the app itself counts
        cmp.l   $530C8, d0
        bne     delNext
        move.w  #1, $539F2
delNext:
        subq.w  #1, d4
        bra     delLoop
delDone:
        tst.w   $539F2
        bne     errorScreen
        bsr     enumerate       ; the list changed; rebuild it
        bra     toGrid

; ---- perform the data deletion: the list collectDbs gathered in
; ---- data-only mode (the app itself is not in it) ----
doDeleteData:
        move.w  #0, $539F2      ; delete-failed flag
        movea.l #$53980, a3
        move.w  $539F0, d4      ; remaining
ddLoop:
        tst.w   d4
        beq     ddDone
        move.l  (a3)+, d0
        move.l  d0, -(sp)       ; DmDeleteDatabase(0, dbID)
        move.w  #0, -(sp)
        sys     #$42
        lea     6(sp), sp
        tst.w   d0
        beq     ddNext
        move.w  #1, $539F2      ; any data failure is reported
ddNext:
        subq.w  #1, d4
        bra     ddLoop
ddDone:
        tst.w   $539F2
        bne     errorScreen
        bra     toGrid          ; the app list itself did not change

; ---- deletion failure notice ----
errorScreen:
        move.w  #6, $53A7C      ; sub-screen up (error notice)
        bsr     eraseScreen
        tst.w   $539F4          ; the wording follows the delete mode
        bne     errDataLabel
        lea     lblErrDel, a0   ; "Could not delete this app."
        bra     errDraw
errDataLabel:
        lea     lblErrData, a0  ; "Could not delete the data."
errDraw:
        moveq   #60, d1
        moveq   #0, d2
        move.w  #160, d3
        bsr     drawCtrS
        lea     lblOK, a0       ; OK button (52,96,56,16)
        moveq   #52, d1
        moveq   #96, d2
        moveq   #56, d3
        moveq   #16, d4
        bsr     drawBtnS
errLoop:
        move.l  #-1, -(sp)
        move.l  #$53000, -(sp)
        sys     #$11D
        lea     8(sp), sp
        bsr     menuDispatch
        cmp.w   #2, d0
        beq     errorScreen        ; about shown: redraw this screen
        tst.w   d0
        bne     errLoop
        move.w  $53000, d0
        cmp.w   #22, d0
        beq     exitApp
        cmp.w   #1, d0
        bne     errLoop
        move.w  $53004, d0
        move.w  $53006, d1
        moveq   #52, d2
        moveq   #96, d3
        moveq   #56, d4
        moveq   #16, d5
        bsr     hitBtn
        tst.w   d0
        beq     errLoop
        bra     toGrid

; ---- form / menu / command-bar event dispatch (§4-212, §4-215) ----
; Called with the fresh event at $53000 in every event loop.
; Returns d0 = 0 (not handled; the caller processes the event),
; 1 (handled by the form load, MenuHandleEvent, FrmDispatchEvent
; or the command-bar setup), or 2 (the about dialog was shown;
; the caller redraws its screen).
; Official basis (Palm OS SDK Reference, Document 3003-002):
; frmLoadEvent carries the form ID at event+8 and is answered
; with FrmInitForm(formID) / FrmSetActiveForm(formP) /
; FrmSetEventHandler(formP, handler); MenuHandleEvent(NULL,
; eventP, errorP) drives the active form's menu bar (its
; menuRscId) and the command bar; FrmDispatchEvent(eventP)
; delivers the event to the active form. On menuCmdBarOpenEvent
; the application adds its buttons with
; MenuCmdBarAddButton(where, bitmapId, resultType, result, nameP)
; and then passes the event to FrmDispatchEvent so FrmHandleEvent
; broadcasts sysNotifyMenuCmdBarOpenEvent ('cbar', NotifyMgr.h:
; "Sent by FormHandleEvent when a menuCmdBarOpenEvent passes
; through") -- resident utilities such as DA Launcher add their
; own button from that notification (ToDo 194) -- and displays
; the bar; selecting a menu item (or a
; command-bar button whose result type is
; menuCmdBarResultMenuItem) queues menuEvent with the item ID at
; event+8. FrmAlert(alertId) shows the Talt dialog.
menuDispatch:
        ; The documented event-loop order (SDK Reference, Event
        ; Loop): SysHandleEvent, then MenuHandleEvent, then the
        ; application's own handling (frmLoad / menuCmdBarOpen /
        ; menuEvent below), then FrmDispatchEvent. The app events
        ; used to be intercepted ahead of Sys/MenuHandleEvent
        ; (audit §4-267); neither consumes them, but the chain
        ; order is the OS contract other resident code relies on.
        pea     $53000          ; SysHandleEvent(eventP): the standard
        sys     #$0A9           ; chain head -- a hard application
        lea     4(sp), sp       ; button press launches its PIM app
        tst.w   d0              ; here (§4-219, ToDo 149)
        bne     mdHandled
        pea     $53A7A          ; MenuHandleEvent(NULL, eventP,
        pea     $53000          ;   &error): the active form's menu
        move.l  #0, -(sp)
        sys     #$1BF
        lea     12(sp), sp
        tst.w   d0
        bne     mdHandled
        move.w  $53000, d0      ; eType: the application's share
        cmp.w   #23, d0         ; frmLoadEvent
        beq     mdFrmLoad
        cmp.w   #$800, d0       ; menuCmdBarOpenEvent
        beq     mdCmdBar
        cmp.w   #21, d0         ; menuEvent
        beq     mdMenu
        pea     $53000          ; FrmDispatchEvent(eventP)
        sys     #$1A0
        lea     4(sp), sp
        move.w  $53000, d0      ; frmOpen / frmUpdate were drawn by
        cmp.w   #24, d0         ; the form handler; anything else
        beq     mdHandled       ; falls through to the caller
        cmp.w   #26, d0
        beq     mdHandled
mdUnhandled:
        moveq   #0, d0
        rts
mdHandled:
        moveq   #1, d0
        rts
mdFrmLoad:
        move.w  $53008, -(sp)   ; FrmInitForm(formID)
        sys     #$16F
        lea     2(sp), sp
        move.l  d0, $53A76      ; form ptr
        beq     mdHandled
        move.l  d0, -(sp)       ; FrmSetActiveForm(formP)
        sys     #$174
        lea     4(sp), sp
        pea     LauncherFormHandler ; FrmSetEventHandler(formP,
        move.l  $53A76, -(sp)   ;   LauncherFormHandler)
        sys     #$19F
        lea     8(sp), sp
        bra     mdHandled

; Boolean LauncherFormHandler(EventType *eventP) -- eventP at
; 4(sp). frmOpenEvent / frmUpdateEvent: draw the standard form
; and the icon grid under its title (draw) -- but only while
; the grid is the current screen. The long-press menu and the
; info / confirm / notice screens are custom-drawn over the
; form (screen mode $53A7C nonzero); an frmUpdateEvent the OS
; queues when a dialog or DA above them closes (FrmReturnToForm
; / exposed-form redraw) must not paint the grid over the
; sub-screen while its loop is still the one answering taps
; (audit §4-267). The sub-screen's own loop redraws it when
; the about dialog returns (menuDispatch result 2), and the
; save-behind restore brings it back verbatim otherwise, so
; the update is simply consumed here. Everything else is
; left unhandled for the Launcher's own loops.
LauncherFormHandler:
        movea.l 4(sp), a0
        move.w  (a0), d0        ; eType
        cmp.w   #24, d0         ; frmOpenEvent
        beq     lfhDraw
        cmp.w   #26, d0         ; frmUpdateEvent
        beq     lfhDraw
        moveq   #0, d0
        rts
lfhDraw:
        tst.w   $53A7C          ; a sub-screen is up: keep it
        bne     lfhHandled
        bsr     draw
lfhHandled:
        moveq   #1, d0
        rts
mdCmdBar:
        lea     lblAboutLauncher, a0
        move.l  a0, -(sp)       ; nameP
        move.l  #1000, -(sp)    ; result: the about item ID
        move.w  #$0200, -(sp)   ; resultType menuCmdBarResultMenuItem
        move.w  #10037, -(sp)   ; bitmapId BarInfoBitmap
        move.w  #$FF00, -(sp)   ; where menuCmdBarOnLeft (byte arg, high byte)
        sys     #$3C7           ; MenuCmdBarAddButton
        lea     14(sp), sp
        pea     $53000          ; FrmDispatchEvent(eventP): the
        sys     #$1A0           ; default handling broadcasts
        lea     4(sp), sp       ; 'cbar' (DA Launcher adds its
                                ; icon) and displays the bar
        moveq   #1, d0
        rts
mdMenu:
        move.w  $53008, d0      ; itemId: about Launcher?
        cmp.w   #1000, d0
        bne     mdUnhandled
        move.w  #1000, -(sp)    ; FrmAlert(1000)
        sys     #$192
        lea     2(sp), sp
        moveq   #2, d0
        rts

exitApp:
        sys     #$1A1           ; FrmCloseAllForms()
        movea.l $530F0, sp      ; restore the entry stack, then return
        moveq   #0, d0
        rts

; ---- enumerate installed 'appl' databases into the entry table ----
enumerate:
        move.w  #0, $530A0      ; count = 0
        movea.l #$54000, a2     ; entry cursor
        move.w  #$100, d3       ; newSearch: first call passes true (Boolean: high byte of its word slot)
enumloop:
        ; DmGetNextDatabaseByTypeCreator(newSearch, stateP, 'appl',
        ;   creator=0, onlyLatest=true, cardNoP=NULL, dbIDP=$53948)
        move.l  #$53948, -(sp)  ; dbIDP
        move.l  #0, -(sp)       ; cardNoP
        move.w  #1, -(sp)       ; onlyLatestVersion
        move.l  #0, -(sp)       ; creator: any
        move.l  #$6170706C, -(sp) ; type 'appl'
        move.l  #$53040, -(sp)  ; stateP
        move.w  d3, -(sp)       ; newSearch
        sys     #$78
        lea     24(sp), sp
        tst.w   d0              ; Err: nonzero = no more databases
        bne     enumdone
        move.l  $53948, (a2)    ; entry.dbID
        ; DmDatabaseInfo(cardNo=0, dbID, nameP, attrP, verP, NULL x5,
        ;                typeP, creatorP)
        move.l  #$53090, -(sp)  ; creatorP
        move.l  #$53098, -(sp)  ; typeP
        move.l  #0, -(sp)       ; sortInfoIDP
        move.l  #0, -(sp)       ; appInfoIDP
        move.l  #0, -(sp)       ; modNumP
        move.l  #0, -(sp)       ; bckUpDateP
        move.l  #0, -(sp)       ; modDateP
        move.l  #0, -(sp)       ; crDateP
        move.l  #$53096, -(sp)  ; verP
        move.l  #$53094, -(sp)  ; attrP
        move.l  #$53060, -(sp)  ; nameP
        move.l  (a2), -(sp)     ; dbID
        move.w  #0, -(sp)       ; cardNo
        sys     #$46
        lea     50(sp), sp
        move.l  $53090, d0      ; creator
        cmp.l   #$4E4C4348, d0  ; 'NLCH': the launcher itself, skip
        beq     enumnext
        move.l  d0, 4(a2)       ; entry.creator
        move.w  $53094, 8(a2)   ; entry.attr
        move.w  $53096, 10(a2)  ; entry.ver
        lea     $53060, a0      ; copy the name into the entry (32 B)
        lea     12(a2), a1
        moveq   #31, d0
namecpy:
        move.b  (a0)+, (a1)+
        subq.w  #1, d0
        bge     namecpy
        ; §4-90: if the app carries a 'tAIN' 1000 resource (its
        ; icon name), the entry shows that instead of the database
        ; name, like the real launcher; no tAIN (or an empty one)
        ; keeps the database name. Uses the icon scratch cells
        ; ($53A30/$53A34): enumeration always precedes drawing.
        move.w  #1, -(sp)       ; DmOpenDatabase(0, dbID, readOnly)
        move.l  (a2), -(sp)
        move.w  #0, -(sp)
        sys     #$49
        lea     8(sp), sp
        move.l  d0, $53A30      ; open ref
        beq     tainDone
        move.l  #0, -(sp)       ; DmFindResource(ref, 'tAIN', 1000, 0)
        move.w  #1000, -(sp)
        move.l  #$7441494E, -(sp)
        move.l  $53A30, -(sp)
        sys     #$65
        lea     14(sp), sp
        cmp.w   #-1, d0
        beq     tainClose
        move.w  d0, -(sp)       ; DmGetResourceIndex(ref, index)
        move.l  $53A30, -(sp)
        sys     #$6E
        lea     6(sp), sp
        move.l  d0, $53A34      ; handle
        beq     tainClose
        move.l  $53A34, -(sp)   ; MemHandleLock(handle)
        sys     #$21
        lea     4(sp), sp
        tst.l   d0
        beq     tainClose
        movea.l d0, a0          ; tAIN string
        tst.b   (a0)            ; empty tAIN: keep the database name
        beq     tainUnlock
        lea     12(a2), a1      ; entry name field (32 B)
        moveq   #31, d1         ; copy at most 31 bytes, then fill
taincpy:
        move.b  (a0)+, d0
        move.b  d0, (a1)+
        tst.b   d0
        beq     tainfill
        subq.w  #1, d1
        bne     taincpy
        clr.b   (a1)            ; 31 chars, no NUL seen: terminate
        bra     tainUnlock
tainfill:                       ; NUL copied; zero-fill the rest
        clr.b   (a1)+
        subq.w  #1, d1
        bne     tainfill
tainUnlock:
        move.l  $53A34, -(sp)   ; MemHandleUnlock(handle)
        sys     #$22
        lea     4(sp), sp
tainClose:
        move.l  $53A30, -(sp)   ; DmCloseDatabase(ref)
        sys     #$4A
        lea     4(sp), sp
tainDone:
        addq.w  #1, $530A0      ; count++
        lea     44(a2), a2
        cmpi.w  #128, $530A0     ; table capacity (CMPI: immediate-to-memory; CMP has no such form -- ToDo 202)
        bge     enumdone
enumnext:
        moveq   #0, d3          ; newSearch = false from now on
        bra     enumloop
enumdone:
        bsr     sortEntries     ; ToDo 508: name order (see header)
        move.w  $530A0, d0      ; totalRows = (count + 2) / 3
        addq.w  #2, d0
        move.w  #3, d1
        bsr     udivW
        move.w  d0, $530A2
        rts

; ---- ToDo 508: sort the entry table by display name ----
; Bubble sort over adjacent 44 B entries at $54000. At most 128
; entries, so the quadratic pass count is trivial at launch.
; Clobbers d0-d2, a0-a3; enumeration is done and drawing has
; not started, so no live state is disturbed.
sortEntries:
        cmpi.w  #2, $530A0      ; fewer than 2 apps: nothing to do
        blt     sortDone
        move.w  #0, $53A7E      ; pass index i
sortOuter:
        move.w  $530A0, d0      ; i < count - 1 ?
        subq.w  #1, d0
        cmp.w   $53A7E, d0
        ble     sortDone
        move.w  #0, $53A80      ; inner index j
sortInner:
        move.w  $530A0, d0      ; j < count - 1 - i ?
        subq.w  #1, d0
        sub.w   $53A7E, d0
        cmp.w   $53A80, d0
        ble     sortNextPass
        move.w  $53A80, d0      ; a0 = entry j, a1 = entry j + 1
        mulu    #44, d0
        lea     $54000, a0
        adda.l  d0, a0
        lea     44(a0), a1
        bsr     cmpEntries      ; d0 > 0: out of order, swap
        tst.w   d0
        ble     sortNextInner
        lea     $53A84, a2      ; swap via the temp entry
        moveq   #43, d1
sortSwap1:
        move.b  (a0)+, (a2)+
        subq.w  #1, d1
        bge     sortSwap1
        lea     -44(a0), a0
        moveq   #43, d1
sortSwap2:
        move.b  (a1)+, (a0)+
        subq.w  #1, d1
        bge     sortSwap2
        lea     -44(a1), a1
        lea     $53A84, a2
        moveq   #43, d1
sortSwap3:
        move.b  (a2)+, (a1)+
        subq.w  #1, d1
        bge     sortSwap3
sortNextInner:
        addq.w  #1, $53A80
        bra     sortInner
sortNextPass:
        addq.w  #1, $53A7E
        bra     sortOuter
sortDone:
        rts

; Compare two entries (a0, a1) by display name: ASCII caseless,
; other bytes unsigned (Shift-JIS / halfwidth kana after ASCII,
; in byte order); ties by creator, then dbID. Returns d0 =
; -1 / 0 / 1. Preserves a0/a1; clobbers d1-d2, a2-a3.
cmpEntries:
        lea     12(a0), a2      ; name fields (32 B, NUL-padded)
        lea     12(a1), a3
cmpNameLoop:
        move.b  (a2)+, d1
        move.b  (a3)+, d2
        cmp.b   #$61, d1        ; fold 'a'-'z' to 'A'-'Z' (bytes
        blo     cmpFold2        ; >= $80 are unsigned-above 'z'
        cmp.b   #$7A, d1        ; and never fold)
        bhi     cmpFold2
        sub.b   #32, d1
cmpFold2:
        cmp.b   #$61, d2
        blo     cmpByte
        cmp.b   #$7A, d2
        bhi     cmpByte
        sub.b   #32, d2
cmpByte:
        cmp.b   d2, d1          ; unsigned byte compare
        bhi     cmpGreater
        blo     cmpLess
        tst.b   d1              ; equal bytes; NUL ends both names
        bne     cmpNameLoop
        move.l  4(a0), d1       ; tie: creator, unsigned
        cmp.l   4(a1), d1
        bhi     cmpGreater
        blo     cmpLess
        move.l  (a0), d1        ; then dbID, unsigned
        cmp.l   (a1), d1
        bhi     cmpGreater
        blo     cmpLess
        moveq   #0, d0
        rts
cmpGreater:
        moveq   #1, d0
        rts
cmpLess:
        moveq   #-1, d0
        rts

; ---- draw the grid screen ----
draw:
        move.w  #0, $53A7C      ; the grid is the current screen
        move.w  $530A2, d0      ; clamp topRow to [0, totalRows - 4]
        subq.w  #4, d0
        bge     drClampOk
        moveq   #0, d0
drClampOk:
        cmp.w   $530A8, d0
        bge     drClampDone
        move.w  d0, $530A8
drClampDone:
        bsr     eraseScreen
        move.l  $53A76, d0      ; the standard form (title object):
        beq     drGrid          ; FrmEraseForm + FrmDrawForm redraw
        move.l  d0, -(sp)       ; it (FrmDrawForm alone is a no-op
        sys     #$172           ; on an already-drawn form)
        lea     4(sp), sp
        move.l  $53A76, -(sp)
        sys     #$171           ; FrmDrawForm(formP)
        lea     4(sp), sp
drGrid:
        moveq   #0, d5          ; visible row
drLoop:
        move.w  $530A8, d0
        add.w   d5, d0          ; absolute row
        move.w  d0, d7
        lsl.w   #1, d7
        add.w   d0, d7          ; first entry index = row * 3
        moveq   #0, d6          ; column
drCol:
        move.w  d7, d0
        add.w   d6, d0          ; entry index
        cmp.w   $530A0, d0
        bge     drRowDone
        bsr     drawCell        ; (preserves d5-d7)
        addq.w  #1, d6
        cmp.w   #3, d6
        blt     drCol
drRowDone:
        addq.w  #1, d5
        cmp.w   #4, d5
        blt     drLoop
        bsr     drawScrollbar
        rts

; in: d0 = entry index. Clobbers d0-d4, a0-a2; preserves d5-d7.
drawCell:
        move.w  d0, $530C2      ; cell index
        mulu    #44, d0
        lea     $54000, a2
        adda.l  d0, a2          ; entry pointer
        move.w  $530C2, d0
        move.w  #3, d1
        bsr     udivW           ; absolute row = idx / 3
        move.w  d0, d1
        lsl.w   #1, d1
        add.w   d0, d1          ; row * 3
        move.w  $530C2, d2
        sub.w   d1, d2          ; column = idx - row * 3
        mulu    #53, d2
        move.w  d2, $53A3C      ; cell X
        sub.w   $530A8, d0      ; visible row
        mulu    #35, d0
        add.w   #20, d0
        move.w  d0, $53A3E      ; cell Y
        bsr     drawIcon
        bsr     drawName
        rts

; Draw the entry's icon (a2 = entry; cell X/Y in $53A3C/$53A3E).
; Opens the app's database, finds 'tAIB' 1000, locks it and draws
; it in the cell's fixed 32 x 21 icon area (cellY+1 .. cellY+21;
; centered horizontally in the cell; centered vertically in the
; 21 rows when shorter, starting at the area top when taller);
; any failure draws the generic glyph in the same area. Also
; leaves the name line for drawName at $53A70: the fixed line
; cellY + 22, the top of the 11-row name area under the icon
; area. Clobbers d0-d3, a0-a1; preserves a2.
drawIcon:
        move.w  $53A3E, d0      ; name line: cellY + 22 (fixed)
        add.w   #22, d0
        move.w  d0, $53A70
        move.w  #1, -(sp)       ; DmOpenDatabase(0, dbID, readOnly)
        move.l  (a2), -(sp)
        move.w  #0, -(sp)
        sys     #$49
        lea     8(sp), sp
        move.l  d0, $53A30
        beq     diGeneric
        move.l  #0, -(sp)       ; DmFindResource(ref, 'tAIB', 1000, 0)
        move.w  #1000, -(sp)
        move.l  #$74414942, -(sp)
        move.l  $53A30, -(sp)
        sys     #$65
        lea     14(sp), sp
        cmp.w   #-1, d0
        beq     diCloseGeneric
        move.w  d0, -(sp)       ; DmGetResourceIndex(ref, index)
        move.l  $53A30, -(sp)
        sys     #$6E
        lea     6(sp), sp
        move.l  d0, $53A34      ; handle
        beq     diCloseGeneric
        move.l  $53A34, -(sp)   ; MemHandleLock(handle)
        sys     #$21
        lea     4(sp), sp
        move.l  d0, $53A38      ; bitmap pointer
        beq     diCloseGeneric
        movea.l $53A38, a0
        move.w  (a0), d2        ; icon width
        move.w  2(a0), d3       ; icon height
        move.w  $53A3C, d0      ; x = cellX + (53 - w) / 2
        move.w  #53, d1
        sub.w   d2, d1
        asr.w   #1, d1
        add.w   d1, d0
        move.w  d0, $53A72      ; icon draw X
        move.w  $53A3E, d1      ; y = cellY + 1 + (21 - h) / 2 (h < 21);
        addq.w  #1, d1          ; taller icons start at cellY + 1
        cmp.w   #21, d3
        bge     diYDone
        move.w  #21, d2
        sub.w   d3, d2
        asr.w   #1, d2
        add.w   d2, d1
diYDone:
        move.w  d1, $53A74      ; icon draw Y
diDraw:
        move.w  $53A74, -(sp)   ; WinDrawBitmap(bmpP, x, y)
        move.w  $53A72, -(sp)
        move.l  $53A38, -(sp)
        sys     #$226
        lea     8(sp), sp
        move.l  $53A34, -(sp)   ; MemHandleUnlock(handle)
        sys     #$22
        lea     4(sp), sp
        move.l  $53A30, -(sp)   ; DmCloseDatabase(ref)
        sys     #$4A
        lea     4(sp), sp
        rts
diCloseGeneric:
        move.l  $53A30, -(sp)   ; DmCloseDatabase(ref)
        sys     #$4A
        lea     4(sp), sp
diGeneric:
        move.w  $53A3C, d0      ; generic glyph: a 22x21 frame with a
        add.w   #15, d0         ; filled 6x6 square, drawn in the
        move.w  d0, $530B0      ; same fixed icon area as real icons
        move.w  $53A3E, d0
        addq.w  #1, d0
        move.w  d0, $530B2
        move.w  #22, $530B4
        move.w  #21, $530B6
        move.l  #$530B0, -(sp)  ; WinDrawRectangleFrame(1, rect)
        move.w  #1, -(sp)
        sys     #$21B
        lea     6(sp), sp
        move.w  $53A3C, d0
        add.w   #23, d0
        move.w  d0, $530B0
        move.w  $53A3E, d0
        add.w   #8, d0
        move.w  d0, $530B2
        move.w  #6, $530B4
        move.w  #6, $530B6
        move.w  #0, -(sp)       ; WinDrawRectangle(rect, 0)
        move.l  #$530B0, -(sp)
        sys     #$218
        lea     6(sp), sp
        rts


; Draw the entry's name under the icon (a2 = entry; cell X/Y in
; $53A3C/$53A3E): centered horizontally in the cell, on the fixed
; name line at $53A70 (cellY + 22, the 11-row name area under the
; icon area), truncated to at most 50 px wide (44 px in the right
; column when the scrollbar is shown, ToDo 649) by dropping
; trailing characters until FntCharsWidth fits. Clobbers
; d0-d3, a0-a1.
drawName:
        move.w  #50, $53AB0     ; name max width / cell width
        move.w  #53, $53AB2
        cmpi.w  #106, $53A3C    ; right column?
        bne     dnLimDone
        cmpi.w  #4, $530A2      ; scrollbar shown (totalRows > 4)?
        ble     dnLimDone
        move.w  #44, $53AB0     ; keep the name clear of the
        move.w  #47, $53AB2     ; scrollbar track at x=153
dnLimDone:
        lea     12(a2), a0
        move.l  a0, -(sp)       ; StrLen(name)
        sys     #$C7
        lea     4(sp), sp
        move.w  d0, d3          ; len
dnTrunc:
        tst.w   d3
        beq     dnZero
        move.w  d3, -(sp)       ; FntCharsWidth(name, len)
        lea     12(a2), a0
        move.l  a0, -(sp)
        sys     #$16B
        lea     6(sp), sp
        cmp.w   $53AB0, d0
        ble     dnFit
        subq.w  #1, d3
        bra     dnTrunc
dnZero:
        moveq   #0, d0
dnFit:
        move.w  $53AB2, d1      ; x = cellX + (cellW - width) / 2
        sub.w   d0, d1
        asr.w   #1, d1
        add.w   $53A3C, d1
        move.w  $53A70, d2      ; y = the name line from drawIcon
        move.w  d2, -(sp)       ; WinDrawChars(name, len, x, y)
        move.w  d1, -(sp)
        move.w  d3, -(sp)
        lea     12(a2), a0
        move.l  a0, -(sp)
        sys     #$220
        lea     10(sp), sp
        rts

; Scrollbar geometry: thumb Y -> $530C4, thumb H -> $530C6.
; Call only when totalRows > 4. Clobbers d0-d2.
sbGeom:
        move.w  #560, d0        ; thumbH = max(12, 140*4 / totalRows)
        move.w  $530A2, d1
        bsr     udivW
        cmp.w   #12, d0
        bge     sbHok
        moveq   #12, d0
sbHok:
        move.w  d0, $530C6
        move.w  #140, d0        ; thumbY = 20 + (140 - thumbH) *
        sub.w   $530C6, d0      ;   topRow / (totalRows - 4)
        move.w  $530A8, d1
        mulu    d1, d0
        move.w  $530A2, d1
        subq.w  #4, d1
        bsr     udivW
        add.w   #20, d0
        move.w  d0, $530C4
        rts

drawScrollbar:
        move.w  $530A2, d0
        cmp.w   #4, d0
        ble     dsbDone
        bsr     sbGeom
        move.w  #153, $530B0    ; track frame (153,20,6,140)
        move.w  #20, $530B2
        move.w  #6, $530B4
        move.w  #140, $530B6
        move.l  #$530B0, -(sp)  ; WinDrawRectangleFrame(1, rect)
        move.w  #1, -(sp)
        sys     #$21B
        lea     6(sp), sp
        move.w  #154, $530B0    ; thumb (154, thumbY+1, 4, thumbH-2)
        move.w  $530C4, d0
        addq.w  #1, d0
        move.w  d0, $530B2
        move.w  #4, $530B4
        move.w  $530C6, d0
        subq.w  #2, d0
        move.w  d0, $530B6
        move.w  #0, -(sp)       ; WinDrawRectangle(rect, 0)
        move.l  #$530B0, -(sp)
        sys     #$218
        lea     6(sp), sp
dsbDone:
        rts

; Invert the selected entry's cell (press feedback; inverting twice
; restores it). Clobbers d0-d1.
invertCellSel:
        move.w  $530AA, d0
        move.w  #3, d1
        bsr     udivW           ; absolute row = idx / 3
        move.w  d0, d1
        lsl.w   #1, d1
        add.w   d0, d1          ; row * 3
        move.w  $530AA, d2
        sub.w   d1, d2          ; column = idx - row * 3
        mulu    #53, d2
        move.w  d2, $530B0      ; x
        sub.w   $530A8, d0
        mulu    #35, d0
        add.w   #20, d0
        move.w  d0, $530B2      ; y
        move.w  #53, $530B4
        cmpi.w  #106, $530B0    ; right column + scrollbar:
        bne     icsW            ; keep the invert clear of it
        cmpi.w  #4, $530A2
        ble     icsW
        move.w  #47, $530B4
icsW:
        move.w  #35, $530B6
        move.w  #0, -(sp)       ; WinInvertRectangle(rect, 0)
        move.l  #$530B0, -(sp)
        sys     #$21A
        lea     6(sp), sp
        rts

; in: d0 = x, d1 = y. out: d0 = entry index or -1.
; Clobbers d0-d4.
cellFromXY:
        move.w  d0, d3          ; save x
        move.w  d1, d0
        sub.w   #20, d0         ; y - grid top
        bmi     cfBad
        move.w  #35, d1
        bsr     udivW           ; visible row
        cmp.w   #4, d0
        bge     cfBad
        move.w  d0, d4
        move.w  d3, d0
        move.w  #53, d1
        bsr     udivW           ; column
        cmp.w   #3, d0
        bge     cfBad
        move.w  $530A8, d1      ; index = (topRow + row) * 3 + col
        add.w   d4, d1
        move.w  d1, d2
        lsl.w   #1, d1
        add.w   d2, d1
        add.w   d0, d1
        cmp.w   $530A0, d1
        bge     cfBad
        move.w  d1, d0
        rts
cfBad:
        move.w  #-1, d0
        rts

; in: d0 = entry index. out: a2 = entry pointer. Clobbers d0.
entryPtr:
        mulu    #44, d0
        lea     $54000, a2
        adda.l  d0, a2
        rts

; Unsigned word division: in d0 = dividend, d1 = divisor (nonzero,
; small); out d0 = quotient. Clobbers d2.
udivW:
        moveq   #0, d2
udivWl:
        cmp.w   d1, d0
        blt     udivWd
        sub.w   d1, d0
        addq.w  #1, d2
        bra     udivWl
udivWd:
        move.w  d2, d0
        rts

; Signed divide by 35, truncated toward zero: in/out d0 (word).
sdiv35:
        tst.w   d0
        bpl     sdiv35p
        neg.w   d0
        move.w  #35, d1
        bsr     udivW
        neg.w   d0
        rts
sdiv35p:
        move.w  #35, d1
        bra     udivW

; in: a0 = string. out: d0 = StrLen(string). Clobbers d0 only.
strlenA0:
        move.l  a0, -(sp)
        sys     #$C7
        lea     4(sp), sp
        rts

; in: a0 = string, d0 = length. out: d0 = pixel width. Clobbers d0.
textWidth:
        move.w  d0, -(sp)
        move.l  a0, -(sp)
        sys     #$16B           ; FntCharsWidth
        lea     6(sp), sp
        rts

; in: a0 = string, d0 = length, d1 = x, d2 = y. Draws the text.
drawText:
        move.w  d2, -(sp)
        move.w  d1, -(sp)
        move.w  d0, -(sp)
        move.l  a0, -(sp)
        sys     #$220           ; WinDrawChars
        lea     10(sp), sp
        rts

; in: a0 = NUL-terminated string, d1 = x, d2 = y.
drawTxtS:
        bsr     strlenA0
        bra     drawText

; in: a0 = string, d1 = y, d2 = field X, d3 = field width.
; Truncates the string to fieldW - 2 px and draws it centered.
drawFitText:
        move.w  d1, $53A40      ; y
        move.w  d2, $53A42      ; field X
        move.w  d3, $53A44      ; field width
        bsr     strlenA0
        move.w  d0, $53A46      ; len
dftTrunc:
        move.w  $53A46, d0
        beq     dftZero
        bsr     textWidth       ; (a0 preserved)
        move.w  $53A44, d1
        subq.w  #2, d1
        cmp.w   d1, d0
        ble     dftFit
        subq.w  #1, $53A46
        bra     dftTrunc
dftZero:
        moveq   #0, d0
dftFit:
        move.w  $53A44, d1      ; x = fieldX + (fieldW - width) / 2
        sub.w   d0, d1
        asr.w   #1, d1
        add.w   $53A42, d1
        move.w  $53A40, d2      ; y
        move.w  $53A46, d0      ; len
        bra     drawText

; in: a0 = NUL-terminated string, d1 = y, d2 = field X, d3 = field W.
drawCtrS:
        bsr     strlenA0
        move.w  d0, $53A46
        bra     drawFitText2
; in: a0 = string, d0 = len, d1 = y, d2 = field X, d3 = field W.
drawCentered:
        move.w  d0, $53A46
drawFitText2:
        move.w  d1, $53A40
        move.w  d2, $53A42
        move.w  d3, $53A44
        bra     dftTrunc

; in: a0 = NUL-terminated label, d1 = x, d2 = y, d3 = w, d4 = h.
; Draws a framed button with the label centered.
drawBtnS:
        bsr     strlenA0        ; d0 = len (d1-d4 preserved)
        ; fall through to drawButton with (a0, d0=len, d1..d4)
drawButton:
        move.w  d0, $53A46      ; len
        move.w  d1, $53A3C      ; x
        move.w  d2, $53A3E      ; y
        move.w  d3, $53A44      ; w
        move.w  d1, $530B0
        move.w  d2, $530B2
        move.w  d3, $530B4
        move.w  d4, $530B6
        move.l  #$530B0, -(sp)  ; WinDrawRectangleFrame(1, rect)
        move.w  #1, -(sp)
        sys     #$21B
        lea     6(sp), sp
        move.w  $53A46, d0      ; label width
        bsr     textWidth
        move.w  $53A44, d1      ; x = btnX + (w - width) / 2
        sub.w   d0, d1
        asr.w   #1, d1
        add.w   $53A3C, d1
        move.w  $53A3E, d2      ; y = btnY + 2
        addq.w  #2, d2
        move.w  $53A46, d0      ; len
        bra     drawText

; in: d0 = pen x, d1 = pen y, d2 = rect x, d3 = rect y, d4 = w,
;     d5 = h. out: d0 = 1 when inside, else 0. Clobbers d0, d6.
hitBtn:
        cmp.w   d2, d0
        blt     hbNo
        move.w  d2, d6
        add.w   d4, d6
        cmp.w   d6, d0
        bge     hbNo
        cmp.w   d3, d1
        blt     hbNo
        move.w  d3, d6
        add.w   d5, d6
        cmp.w   d6, d1
        bge     hbNo
        moveq   #1, d0
        rts
hbNo:
        moveq   #0, d0
        rts

; in: a0 = NUL-terminated string, d1 = y. Draws it at x=8.
drawLine8S:
        bsr     strlenA0
        ; fall through: drawLine8 with (a0, d0=len, d1=y)
drawLine8:
        move.w  d1, d2          ; y
        moveq   #8, d1          ; x
        bra     drawText

; Append the NUL-terminated string at a1 to the string at a0 (a0
; points at its NUL). out: a0 points at the new NUL.
appendStr:
        move.b  (a1)+, d0
        move.b  d0, (a0)+
        tst.b   d0
        bne     appendStr
        subq.l  #1, a0
        rts

; Recompute the line cursor: the info screen builds lines in $530D0
; but numToStr writes into the number buffer, losing the cursor.
; in: (nothing) out: a0 = pointer to the NUL of the $530D0 line.
lineCursor:
        lea     $530D0, a0
lcScan:
        tst.b   (a0)+
        bne     lcScan
        subq.l  #1, a0
        rts

; in: d0 = value (long), a0 = destination. Writes the decimal string
; plus a NUL; out: d0 = length. Clobbers d1-d4, a1. Preserves a2.
numToStr:
        move.l  a2, -(sp)
        movea.l a0, a1          ; write cursor
        lea     pow10, a2
        moveq   #0, d3          ; any digit written yet
        moveq   #8, d2          ; powers remaining (10^7 .. 10^0)
ntPow:
        move.l  (a2)+, d1       ; divisor
        moveq   #$30, d4        ; digit '0'
ntSub:
        cmp.l   d1, d0
        blt     ntEmit
        sub.l   d1, d0
        addq.w  #1, d4
        bra     ntSub
ntEmit:
        subq.w  #1, d2
        tst.w   d3
        bne     ntWrite
        cmp.w   #$30, d4
        bne     ntStart
        tst.w   d2              ; leading zero: skip unless last digit
        bne     ntNext
        bra     ntWrite
ntStart:
        move.w  #1, d3
ntWrite:
        move.b  d4, (a1)+
ntNext:
        tst.w   d2
        bne     ntPow
        move.b  #0, (a1)
        move.l  a1, d0          ; length = end - start
        movea.l (sp)+, a2
        sub.l   a0, d0
        rts

; Erase the whole screen. Clobbers nothing but the stack.
eraseScreen:
        move.w  #0, $530B0
        move.w  #0, $530B2
        move.w  #160, $530B4
        move.w  #160, $530B6
        move.w  #0, -(sp)       ; WinEraseRectangle(rect, 0)
        move.l  #$530B0, -(sp)
        sys     #$219
        lea     6(sp), sp
        rts

; The separator line under the title, (0,17)-(159,17).
drawTitleLine:
        move.w  #17, -(sp)      ; WinDrawLine(0, 17, 159, 17)
        move.w  #159, -(sp)
        move.w  #17, -(sp)
        move.w  #0, -(sp)
        sys     #$213
        lea     8(sp), sp
        rts

lblInfo:        .dc.b   "Info", 0
lblDelete:      .dc.b   "Delete", 0
lblDeleteApp:   .dc.b   "Delete App", 0
lblDeleteData:  .dc.b   "Delete Data", 0
lblCancel:      .dc.b   "Cancel", 0
lblBack:        .dc.b   "Back", 0
lblOK:          .dc.b   "OK", 0
lblBuiltin1:    .dc.b   "Built-in app.", 0
lblBuiltin2:    .dc.b   "It cannot be deleted.", 0
lblDeletePre:   .dc.b   "Delete ", 0
lblQ:           .dc.b   "?", 0
lblDelData1:    .dc.b   "Its records and data", 0
lblDelData2:    .dc.b   "will also be deleted.", 0
lblDelDataPre:  .dc.b   "Delete data of ", 0
lblDataDel1:    .dc.b   "Its data databases will", 0
lblDataDel2:    .dc.b   "be deleted. The app stays.", 0
lblNoData:      .dc.b   "No data databases.", 0
lblErrDel:      .dc.b   "Could not delete this app.", 0
lblErrData:     .dc.b   "Could not delete the data.", 0
lblInfoTitle:   .dc.b   "App Info", 0
lblAboutLauncher: .dc.b "about Launcher", 0
lblName:        .dc.b   "Name: ", 0
lblCreator:     .dc.b   "Creator: ", 0
lblType:        .dc.b   "Type: appl", 0
lblVersion:     .dc.b   "Version: ", 0
lblSize:        .dc.b   "Size: ", 0
lblBytes:       .dc.b   " bytes", 0
lblRes:         .dc.b   "Resources: ", 0
pow10:          .dc.l   10000000, 1000000, 100000, 10000, 1000, 100, 10, 1
