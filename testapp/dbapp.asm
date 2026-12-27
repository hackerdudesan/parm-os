; PARM OS 3.5 - phase 2-5 verification app: data manager end-to-end.
; Creates a database, opens it by type/creator, writes two records with
; DmWrite, reads one back and string-compares it, fetches a 'tSTR'
; resource from its own PRC via DmGetResource, removes a record, closes
; the database, and confirms a duplicate create fails. Results are left
; at $50000 for the host test:
;   $50000 'DBOK' magic, $50004 records after creates (word),
;   $50006 records after remove (word), $50008 record compare result,
;   $5000A resource compare result, $50010 uniqueID of record 0 (long),
;   $50014 first DmCreateDatabase result, $50016 duplicate create result.
; Fixed RAM: db ref $53000, index $53010, handle $53020, ptr $53030,
; uniqueID $53040.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_main
        moveq   #0, d0
        rts
pm_main:
        move.w  #0, -(sp)       ; DmCreateDatabase(0, name, 'NERO', 'DATA', false)
        move.l  #$44415441, -(sp)
        move.l  #$4E45524F, -(sp)
        pea     dbname
        move.w  #0, -(sp)
        sys     #$41
        lea     16(sp), sp
        move.w  d0, $50014
        move.w  #3, -(sp)       ; DmOpenDatabaseByTypeCreator('DATA', 'NERO', readWrite)
        move.l  #$4E45524F, -(sp)
        move.l  #$44415441, -(sp)
        sys     #$75
        lea     10(sp), sp
        move.l  d0, $53000
        tst.l   d0
        beq     pm_fail
        lea     strhello, a3    ; record 1: "HELLO-DM!" (10 bytes incl NUL)
        move.l  #10, d3
        bsr     MakeRec
        lea     strsecond, a3   ; record 2: "SECOND-REC" (11 bytes incl NUL)
        move.l  #11, d3
        bsr     MakeRec
        move.l  $53000, -(sp)   ; DmNumRecords -> expect 2
        sys     #$4F
        addq.l  #4, sp
        move.w  d0, $50004
        move.l  #0, -(sp)       ; DmRecordInfo(ref, 0, NULL, &uid, NULL)
        move.l  #$53040, -(sp)
        move.l  #0, -(sp)
        move.w  #0, -(sp)
        move.l  $53000, -(sp)
        sys     #$50
        lea     18(sp), sp      ; ToDo 213: args are 4+2+4+4+4=18 bytes;
                                ; cleaning 20 misaligned SP by 2, so the
                                ; final RTS jumped into garbage (the
                                ; monkey test's phantom $A500 trap)
        move.l  $53040, d0
        move.l  d0, $50010
        move.w  #0, -(sp)       ; DmQueryRecord(ref, 0)
        move.l  $53000, -(sp)
        sys     #$5B
        lea     6(sp), sp
        move.l  d0, $53020
        move.l  d0, -(sp)       ; MemHandleLock
        sys     #$21
        addq.l  #4, sp
        move.l  d0, $53030
        pea     strhello        ; StrCompare(record, expected)
        move.l  $53030, -(sp)
        sys     #$C8
        lea     8(sp), sp
        move.w  d0, $50008
        move.l  $53020, -(sp)   ; MemHandleUnlock
        sys     #$22
        addq.l  #4, sp
        move.w  #1000, -(sp)    ; DmGetResource('tSTR', 1000)
        move.l  #$74535452, -(sp)
        sys     #$5F
        lea     6(sp), sp
        move.l  d0, $53020
        move.l  d0, -(sp)       ; MemHandleLock
        sys     #$21
        addq.l  #4, sp
        move.l  d0, $53030
        pea     strres          ; StrCompare(resource, expected)
        move.l  $53030, -(sp)
        sys     #$C8
        lea     8(sp), sp
        move.w  d0, $5000A
        move.l  $53020, -(sp)   ; MemHandleUnlock
        sys     #$22
        addq.l  #4, sp
        move.l  $53020, -(sp)   ; DmReleaseResource(handle)
        sys     #$61
        addq.l  #4, sp
        move.w  #1, -(sp)       ; DmRemoveRecord(ref, 1)
        move.l  $53000, -(sp)
        sys     #$56
        lea     6(sp), sp
        move.l  $53000, -(sp)   ; DmNumRecords -> expect 1
        sys     #$4F
        addq.l  #4, sp
        move.w  d0, $50006
        move.l  $53000, -(sp)   ; DmCloseDatabase(ref)
        sys     #$4A
        addq.l  #4, sp
        move.w  #0, -(sp)       ; DmCreateDatabase again -> must fail
        move.l  #$44415441, -(sp)
        move.l  #$4E45524F, -(sp)
        pea     dbname
        move.w  #0, -(sp)
        sys     #$41
        lea     16(sp), sp
        move.w  d0, $50016
        move.l  #$44424F4B, $50000      ; 'DBOK'
        moveq   #0, d0
        rts
pm_fail:
        moveq   #1, d0
        rts
; MakeRec: append a 16-byte record and write the string at a3 (d3 bytes).
MakeRec:
        move.w  #$FFFF, $53010  ; index = append
        move.l  #16, -(sp)      ; DmNewRecord(ref, &index, 16)
        move.l  #$53010, -(sp)
        move.l  $53000, -(sp)
        sys     #$55
        lea     12(sp), sp
        move.l  d0, $53020
        move.l  d0, -(sp)       ; MemHandleLock(handle)
        sys     #$21
        addq.l  #4, sp
        move.l  d0, $53030
        move.l  d3, -(sp)       ; DmWrite(ptr, 0, str, len)
        move.l  a3, -(sp)
        move.l  #0, -(sp)
        move.l  $53030, -(sp)
        sys     #$76
        lea     16(sp), sp
        move.l  $53020, -(sp)   ; MemHandleUnlock(handle)
        sys     #$22
        addq.l  #4, sp
        move.w  #1, -(sp)       ; DmReleaseRecord(ref, index, dirty)
        move.w  $53010, -(sp)
        move.l  $53000, -(sp)
        sys     #$5E
        lea     8(sp), sp
        rts
dbname:
        .dc.b "NeiroDB", 0
strhello:
        .dc.b "HELLO-DM!", 0
strsecond:
        .dc.b "SECOND-REC", 0
strres:
        .dc.b "RESOURCE-OK", 0
