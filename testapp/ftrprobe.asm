; PARM OS 3.5 - FtrGet audit probe (ToDo 65).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
; Queries the Feature Manager exactly per the public prototypes:
;   Err FtrGet(UInt32 creator, UInt16 featureNum, UInt32 *valueP)      trap $A27B
;   Err FtrSet(UInt32 creator, UInt16 featureNum, UInt32 value)        trap $A27C
;   Err FtrGetByIndex(UInt16 index, Boolean romTable,
;                     UInt32 *creatorP, UInt16 *numP, UInt32 *valueP)  trap $A27D
;   Err FtrUnregister(UInt32 creator, UInt16 featureNum)               trap $A27A
;   Err WinScreenMode(WinScreenModeType op, UInt32 *wP, UInt32 *hP,
;                     UInt32 *depthP, Boolean *colorP)                 trap $A33E
; (the WinScreenMode op is a byte enum: pushed in the HIGH byte of its
; word slot, $0300 = Set, $0200 = SetToDefaults, per the 68k ABI).
;
; Workspace: an $2200-byte frame carved out of the application's own
; stack at entry (block $2000 at (a4), scratch $100 at (a3) right
; above it). Absolute low-memory addresses must NOT be used for this:
; on the real OS that range is live heap, and writing there corrupts
; OS structures (heap-walking traps then fault). All result offsets
; below are relative to the block base (a4):
;   +$0000  'FTRP' completion magic (written last)
;   +$0004  word: FtrGetByIndex(romTable=false) success count
;   +$0006  word: its terminating err (first failing index)
;   +$0008  RAM-table entries, 12 bytes each, idx 0..39:
;           creator u32, num u16, err u16, value u32
;   +$0200  word: FtrGetByIndex(romTable=true) success count
;   +$0202  word: its terminating err
;   +$0208  ROM-table entries, 12 bytes each, idx 0..39 (same layout)
;   +$0400  entry-state dump: stack longs at +0,+4,...,+20,
;           entry D0 at +$20, entry SP at +$28
;   +$1000  FtrGet('psys', n) for n = 0..31, 8 bytes each:
;           err u16, pad u16, value u32 (slot poisoned $DEADBEEF first)
;   +$1800  FtrSet/Get/Unregister sequence, 8 bytes each
;           (err u16, pad u16, value u32; value poisoned for non-Get):
;             0 FtrSet('test',7,$12345678)   1 FtrGet('test',7)
;             2 FtrGet('test',8) unset       3 FtrUnregister('test',7)
;             4 FtrGet('test',7)             5 FtrUnregister('test',7) again
;             6 FtrSet('psys',1,$0BADF00D)   7 FtrGet('psys',1)
;             8 FtrUnregister('psys',1)      9 FtrGet('psys',1)
;            10 FtrGet('psys',1,NULL)       11 FtrGet('zzzz',0)
;   +$1C00  display-depth tracking, 8 bytes each:
;             0 FtrGet('psys',7) at boot
;             1 WinScreenMode(Set, depth=1) err
;             2 FtrGet('psys',7)
;             3 WinScreenMode(SetToDefaults) err
;             4 FtrGet('psys',7)
;   +$1FFC  'PRTF' tail magic (written last)
; After the queries, section F hex-encodes the block's meaningful
; regions into a series of database NAMES (see flush_region below),
; so a host can recover the results through the device's backup
; stream where direct RAM access is unavailable.
; Scratch (offsets from a3): VAL +0, CR +16, NUMW +20, DEPTHVAR +32,
;          PTR +48, CNT +52, NUM2 +54, ROMFLAG +62, HDRPTR +64,
;          DBREF +72, IDXW +76, DBID +80, RECP +84, HDL +88,
;          DBNAME +96, APPINFO +120, CMDPBP +124, LAUNCHFL +128,
;          FLUSHNAME +160 (32 bytes).
; Startup results are also mirrored into the block dump area:
;   +1072 appInfoP value, +1076 cmdPBP value, +1080 launchFlags slot,
;   +1084 SysAppStartup err, +1092/+1096/+1100 SysAppInfo longs
;   at +8/+16/+20 (diagnostic).
; NOTE on calling convention: the raw entry point has no app context
; yet, and under the reference emulator's launch-by-database-header
; path bare A-line traps fault even after SysAppStartup returns.
; Every call in this probe therefore uses the TRAP #15 form (0x4E4F
; followed by the trap word) -- the same form the genuine apps'
; startup code uses for SysAppStartup -- which works on both hosts.
; A5 is deliberately never loaded: the SysAppInfo layout the
; reference returns for this probe has no usable globals pointer
; at +2 (measured 0), and the Feature Manager calls below do not
; need one.
        .org $100000
PilotMain:
        ; Capture the entry state, then carve the workspace out of
        ; the stack. The battery runs unconditionally: this probe is
        ; only ever launched by the audit harness, and on the
        ; reference launcher the word at 4(sp) is not the launch
        ; code, so gating on it would skip the whole battery there.
        move.l  sp, a2                  ; entry SP
        move.l  d0, d1                  ; entry D0
        move.l  (sp), d2
        move.l  4(sp), d3
        move.l  8(sp), d4
        move.l  12(sp), d5
        move.l  16(sp), d6
        move.l  20(sp), d7
        suba.l  #$2200, a7
        move.l  sp, a4                  ; block base
        lea     8192(a4), a3            ; scratch base (block + $2000)
        move.l  d2, 1024(a4)
        move.l  d3, 1028(a4)
        move.l  d4, 1032(a4)
        move.l  d5, 1036(a4)
        move.l  d6, 1040(a4)
        move.l  d7, 1044(a4)
        move.l  d1, 1056(a4)            ; entry D0 at +$420
        move.l  a2, 1064(a4)            ; entry SP at +$428
pm_work:
        ; ---------- SysAppStartup (TRAP #15 form) ----------
        pea     128(a3)                 ; &launchFlags
        pea     124(a3)                 ; &cmdPBP
        pea     120(a3)                 ; &appInfoP
        .dc.w   $4E4F, $A08F            ; TRAP #15 + SysAppStartup
        lea     12(sp), sp
        move.l  d0, 1084(a4)            ; startup err
        move.l  120(a3), 1072(a4)       ; appInfoP value
        move.l  124(a3), 1076(a4)       ; cmdPBP value
        move.l  128(a3), 1080(a4)       ; launchFlags slot
        move.l  120(a3), a0
        move.l  8(a0), 1092(a4)         ; SysAppInfo fields (diagnostic)
        move.l  16(a0), 1096(a4)
        move.l  20(a0), 1100(a4)

        ; ---------- A. FtrGetByIndex enumeration ----------
        ; Pass 1: romTable=false (RAM table). Pass 2: romTable=true
        ; (ROM table). Entries are recorded for every call, including
        ; the failing one that ends a pass.
        move.w  #0, 62(a3)              ; ROMFLAG = false
        lea     8(a4), a0
        move.l  a0, 48(a3)              ; PTR = entries cursor
        lea     4(a4), a0
        move.l  a0, 64(a3)              ; HDRPTR = count/err slot
        move.w  #0, 52(a3)              ; CNT = index
enum_loop:
        move.l  #$DEADBEEF, 0(a3)       ; VAL poison
        move.l  #$DEADBEEF, 16(a3)      ; CR poison
        move.w  #$DEAD, 20(a3)          ; NUMW poison
        pea     0(a3)                   ; valueP
        pea     20(a3)                  ; numP
        pea     16(a3)                  ; creatorP
        move.w  62(a3), -(sp)           ; romTable (Boolean: high byte)
        move.w  52(a3), -(sp)           ; index
        .dc.w   $4E4F, $A27D                   ; FtrGetByIndex
        lea     16(sp), sp
        move.l  48(a3), a0
        move.l  16(a3), (a0)+           ; creator
        move.w  20(a3), (a0)+           ; num
        move.w  d0, (a0)+               ; err
        move.l  0(a3), (a0)+            ; value
        move.l  a0, 48(a3)
        move.l  64(a3), a0
        move.w  d0, 2(a0)               ; terminating err (last call)
        tst.w   d0
        bne     enum_done
        addq.w  #1, 52(a3)
        cmpi.w  #40, 52(a3)
        bne     enum_loop
enum_done:
        move.l  64(a3), a0
        move.w  52(a3), (a0)            ; success count
        tst.w   62(a3)
        bne     enum_all_done
        move.w  #$0100, 62(a3)          ; ROMFLAG = true (high byte)
        lea     520(a4), a0
        move.l  a0, 48(a3)              ; PTR = ROM entries cursor
        lea     512(a4), a0
        move.l  a0, 64(a3)              ; HDRPTR = ROM count/err slot
        move.w  #0, 52(a3)              ; CNT = index
        bra     enum_loop
enum_all_done:

        ; ---------- B. FtrGet('psys', 0..31) ----------
        lea     4096(a4), a0
        move.l  a0, 48(a3)
        move.w  #0, 54(a3)              ; NUM2
psys_loop:
        move.l  #$DEADBEEF, 0(a3)
        pea     0(a3)                   ; valueP
        move.w  54(a3), -(sp)           ; num
        move.l  #$70737973, -(sp)       ; creator 'psys'
        .dc.w   $4E4F, $A27B                   ; FtrGet
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+               ; err
        clr.w   (a0)+                   ; pad
        move.l  0(a3), (a0)+            ; value
        move.l  a0, 48(a3)
        addq.w  #1, 54(a3)
        cmpi.w  #32, 54(a3)
        bne     psys_loop

        ; ---------- C. FtrSet / Get / Unregister sequence ----------
        lea     6144(a4), a0
        move.l  a0, 48(a3)
        ; rec0: FtrSet('test', 7, $12345678)
        move.l  #$DEADBEEF, 0(a3)
        move.l  #$12345678, -(sp)       ; value
        move.w  #7, -(sp)               ; num
        move.l  #$74657374, -(sp)       ; creator 'test'
        .dc.w   $4E4F, $A27C                   ; FtrSet
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec1: FtrGet('test', 7)
        move.l  #$DEADBEEF, 0(a3)
        pea     0(a3)
        move.w  #7, -(sp)
        move.l  #$74657374, -(sp)
        .dc.w   $4E4F, $A27B
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec2: FtrGet('test', 8) -- never set
        move.l  #$DEADBEEF, 0(a3)
        pea     0(a3)
        move.w  #8, -(sp)
        move.l  #$74657374, -(sp)
        .dc.w   $4E4F, $A27B
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec3: FtrUnregister('test', 7)
        move.l  #$DEADBEEF, 0(a3)
        move.w  #7, -(sp)
        move.l  #$74657374, -(sp)
        .dc.w   $4E4F, $A27A                   ; FtrUnregister
        lea     6(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec4: FtrGet('test', 7) -- after unregister
        move.l  #$DEADBEEF, 0(a3)
        pea     0(a3)
        move.w  #7, -(sp)
        move.l  #$74657374, -(sp)
        .dc.w   $4E4F, $A27B
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec5: FtrUnregister('test', 7) -- again
        move.l  #$DEADBEEF, 0(a3)
        move.w  #7, -(sp)
        move.l  #$74657374, -(sp)
        .dc.w   $4E4F, $A27A
        lea     6(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec6: FtrSet('psys', 1, $0BADF00D) -- shadow a system feature
        move.l  #$DEADBEEF, 0(a3)
        move.l  #$0BADF00D, -(sp)
        move.w  #1, -(sp)
        move.l  #$70737973, -(sp)
        .dc.w   $4E4F, $A27C
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec7: FtrGet('psys', 1)
        move.l  #$DEADBEEF, 0(a3)
        pea     0(a3)
        move.w  #1, -(sp)
        move.l  #$70737973, -(sp)
        .dc.w   $4E4F, $A27B
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec8: FtrUnregister('psys', 1)
        move.l  #$DEADBEEF, 0(a3)
        move.w  #1, -(sp)
        move.l  #$70737973, -(sp)
        .dc.w   $4E4F, $A27A
        lea     6(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec9: FtrGet('psys', 1) -- ROM value back, or gone?
        move.l  #$DEADBEEF, 0(a3)
        pea     0(a3)
        move.w  #1, -(sp)
        move.l  #$70737973, -(sp)
        .dc.w   $4E4F, $A27B
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec10: FtrGet('psys', 1, NULL) -- existence check only
        move.l  #$DEADBEEF, 0(a3)
        clr.l   -(sp)                   ; valueP = NULL
        move.w  #1, -(sp)
        move.l  #$70737973, -(sp)
        .dc.w   $4E4F, $A27B
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec11: FtrGet('zzzz', 0) -- unknown creator
        move.l  #$DEADBEEF, 0(a3)
        pea     0(a3)
        move.w  #0, -(sp)
        move.l  #$7A7A7A7A, -(sp)       ; creator 'zzzz'
        .dc.w   $4E4F, $A27B
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)

        ; ---------- D. display-depth tracking ----------
        lea     7168(a4), a0
        move.l  a0, 48(a3)
        ; rec0: FtrGet('psys', 7) at boot depth
        move.l  #$DEADBEEF, 0(a3)
        pea     0(a3)
        move.w  #7, -(sp)
        move.l  #$70737973, -(sp)
        .dc.w   $4E4F, $A27B
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec1: WinScreenMode(Set, NULL, NULL, &depth=1, NULL)
        move.l  #$DEADBEEF, 0(a3)
        move.l  #1, 32(a3)              ; DEPTHVAR = 1
        clr.l   -(sp)                   ; colorP
        pea     32(a3)                  ; depthP
        clr.l   -(sp)                   ; hP
        clr.l   -(sp)                   ; wP
        move.w  #$0300, -(sp)           ; op = Set (byte in high half)
        .dc.w   $4E4F, $A33E                   ; WinScreenMode
        lea     18(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec2: FtrGet('psys', 7) after Set depth=1
        move.l  #$DEADBEEF, 0(a3)
        pea     0(a3)
        move.w  #7, -(sp)
        move.l  #$70737973, -(sp)
        .dc.w   $4E4F, $A27B
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec3: WinScreenMode(SetToDefaults, NULL, NULL, NULL, NULL)
        move.l  #$DEADBEEF, 0(a3)
        clr.l   -(sp)
        clr.l   -(sp)
        clr.l   -(sp)
        clr.l   -(sp)
        move.w  #$0200, -(sp)           ; op = SetToDefaults
        .dc.w   $4E4F, $A33E
        lea     18(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)
        ; rec4: FtrGet('psys', 7) after SetToDefaults
        move.l  #$DEADBEEF, 0(a3)
        pea     0(a3)
        move.w  #7, -(sp)
        move.l  #$70737973, -(sp)
        .dc.w   $4E4F, $A27B
        lea     10(sp), sp
        move.l  48(a3), a0
        move.w  d0, (a0)+
        clr.w   (a0)+
        move.l  0(a3), (a0)+
        move.l  a0, 48(a3)

        move.l  #$46545250, 0(a4)       ; 'FTRP'
        move.l  #$50525446, 8188(a4)    ; 'PRTF'

        ; ---------- F. flush the results as database NAMES ----------
        ; Readback channel: hosts that cannot read the emulated RAM
        ; (the reference emulator's memory accessors do not return
        ; live RAM) recover the results from the backup stream, so
        ; the block's meaningful regions are hex-encoded into a
        ; series of database names (31 chars max: section letter +
        ; 2 hex chunk digits + 28 hex chars = 14 bytes per name) and
        ; each name is registered with one DmCreateDatabase call.
        ; DmOpenDatabase/DmWrite are deliberately NOT used: opening a
        ; database from this raw launch context leaves it in a state
        ; the reference's backup serializer rejects.
        lea     1024(a4), a2            ; H: entry/startup dump
        move.l  #88, d5
        move.b  #$48, d3
        bsr     flush_region
        lea     0(a4), a2               ; R: FtrGetByIndex RAM table
        move.l  #152, d5
        move.b  #$52, d3
        bsr     flush_region
        lea     512(a4), a2             ; O: FtrGetByIndex ROM table
        move.l  #148, d5
        move.b  #$4F, d3
        bsr     flush_region
        lea     4096(a4), a2            ; P: FtrGet('psys', 0..31)
        move.l  #256, d5
        move.b  #$50, d3
        bsr     flush_region
        lea     6144(a4), a2            ; S: Set/Get/Unregister sequence
        move.l  #96, d5
        move.b  #$53, d3
        bsr     flush_region
        lea     7168(a4), a2            ; D: depth tracking
        move.l  #40, d5
        move.b  #$44, d3
        bsr     flush_region
        bra     ftr_exit

; flush_region: a2 = src cursor, d5 = bytes left in region,
; d3.b = section letter. Creates one database per 14-byte chunk.
; Clobbers d0, d1, d2, d4, d6, d7, a0, a1; advances a2, drains d5.
flush_region:
        moveq   #0, d4                  ; chunk index
fr_chunk:
        tst.l   d5
        ble     fr_done
        lea     160(a3), a0             ; name buffer (scratch +160)
        move.b  d3, (a0)+
        move.b  d4, d1
        lsr.b   #4, d1
        andi.b  #$0F, d1
        cmpi.b  #10, d1
        blt     fr_i1
        addi.b  #7, d1
fr_i1:  addi.b  #$30, d1
        move.b  d1, (a0)+
        move.b  d4, d1
        andi.b  #$0F, d1
        cmpi.b  #10, d1
        blt     fr_i2
        addi.b  #7, d1
fr_i2:  addi.b  #$30, d1
        move.b  d1, (a0)+
        moveq   #14, d6
        cmp.l   d6, d5
        bge     fr_full
        move.l  d5, d6
fr_full:
        move.l  d6, d7
        sub.l   d6, d5
fr_byte:
        tst.l   d7
        ble     fr_pad
        move.b  (a2)+, d1
        move.b  d1, d2
        lsr.b   #4, d2
        andi.b  #$0F, d2
        cmpi.b  #10, d2
        blt     fr_h1
        addi.b  #7, d2
fr_h1:  addi.b  #$30, d2
        move.b  d2, (a0)+
        move.b  d1, d2
        andi.b  #$0F, d2
        cmpi.b  #10, d2
        blt     fr_h2
        addi.b  #7, d2
fr_h2:  addi.b  #$30, d2
        move.b  d2, (a0)+
        subq.l  #1, d7
        bra     fr_byte
fr_pad:
        lea     191(a3), a1
        cmpa.l  a1, a0
        bge     fr_nul
        move.b  #$30, (a0)+
        bra     fr_pad
fr_nul: clr.b   (a0)
        move.w  #0, -(sp)               ; resDB = false
        move.l  #$64617461, -(sp)       ; type 'data'
        move.l  #$46545250, -(sp)       ; creator 'FTRP'
        pea     160(a3)                 ; nameP
        move.w  #0, -(sp)               ; cardNo
        .dc.w   $4E4F, $A041            ; DmCreateDatabase
        lea     16(sp), sp
        addq.l  #1, d4
        bra     fr_chunk
fr_done:
        rts
ftr_exit:

        adda.l  #$2200, a7
        moveq   #0, d0
        rts
