; PARM OS 3.5 - MemHeap info traps argument-layout verification app (ToDo 7).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
; The public prototypes (Palm OS SDK documentation) are:
;   Err   MemHeapFreeBytes(UInt16 heapID, UInt32 *freeP, UInt32 *maxP)
;   UInt32 MemHeapSize(UInt16 heapID)
;   UInt16 MemHeapID(UInt16 cardNo, UInt16 heapIndex)
;   UInt16 MemNumHeaps(UInt16 cardNo)
; MemHeapFreeBytes and MemHeapSize have NO cardNo parameter. This app
; calls them exactly the way the PilotFan games do (heapID pushed last,
; 10-byte stack cleanup for FreeBytes) with poisoned result slots, and
; records the outcomes at $52000..:
;   $52000  'MHEK' completion magic
;   $52004  FreeBytes(1) *freeP      $52008  FreeBytes(1) *maxP
;   $5200C  FreeBytes(1) err (word)
;   $52010  FreeBytes(0) *freeP      $52014  FreeBytes(0) *maxP
;   $52018  FreeBytes(0) err (word)
;   $52020  MemHeapSize(0)           $52024  MemHeapSize(1)
;   $52028  MemHeapID(0,1)           $5202C  MemHeapID(0,0)
;   $52030  MemNumHeaps(0)
;   $52034  MemHeapID(0,2)           $52038  MemHeapFlags(2) (ROM)
;   $5203C  MemHeapSize(2)           $52040  FreeBytes(2) *freeP
;   $52044  FreeBytes(2) *maxP       $52048  MemHeapDynamic(2)
;   $5204C  MemNumRAMHeaps(0)        $52050  MemHeapFlags(1)
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        ; --- MemHeapFreeBytes(heapID=1 storage, &free, &max) ---
        move.l  #$AAAAAAAA, $52100      ; poison
        move.l  #$BBBBBBBB, $52104      ; poison
        pea     $52104                  ; maxP
        pea     $52100                  ; freeP
        move.w  #1, -(sp)               ; heapID
        sys     #$0B                    ; MemHeapFreeBytes
        lea     10(sp), sp              ; 10-byte cleanup, as in the games
        move.w  d0, $5200C
        move.l  $52100, $52004
        move.l  $52104, $52008
        ; --- MemHeapFreeBytes(heapID=0 dynamic, &free, &max) ---
        move.l  #$AAAAAAAA, $52100
        move.l  #$BBBBBBBB, $52104
        pea     $52104
        pea     $52100
        move.w  #0, -(sp)
        sys     #$0B
        lea     10(sp), sp
        move.w  d0, $52018
        move.l  $52100, $52010
        move.l  $52104, $52014
        ; --- MemHeapSize(0) / MemHeapSize(1): one word argument ---
        move.w  #0, -(sp)
        sys     #$0C                    ; MemHeapSize
        addq.l  #2, sp
        move.l  d0, $52020
        move.w  #1, -(sp)
        sys     #$0C
        addq.l  #2, sp
        move.l  d0, $52024
        ; --- MemHeapID(cardNo=0, heapIndex=1) / (0, 0) ---
        move.w  #1, -(sp)               ; heapIndex
        move.w  #0, -(sp)               ; cardNo
        sys     #$09                    ; MemHeapID
        addq.l  #4, sp
        move.l  d0, $52028
        move.w  #0, -(sp)
        move.w  #0, -(sp)
        sys     #$09
        addq.l  #4, sp
        move.l  d0, $5202C
        ; --- MemNumHeaps(0) ---
        move.w  #0, -(sp)
        sys     #$07                    ; MemNumHeaps
        addq.l  #2, sp
        move.l  d0, $52030
        ; --- ROM heap (index/ID 2, §4-250 ToDo 172) ---
        move.w  #2, -(sp)               ; heapIndex
        move.w  #0, -(sp)               ; cardNo
        sys     #$09                    ; MemHeapID
        addq.l  #4, sp
        move.l  d0, $52034
        move.w  #2, -(sp)
        sys     #$0D                    ; MemHeapFlags
        addq.l  #2, sp
        move.l  d0, $52038
        move.w  #2, -(sp)
        sys     #$0C                    ; MemHeapSize
        addq.l  #2, sp
        move.l  d0, $5203C
        move.l  #$AAAAAAAA, $52100      ; poison
        move.l  #$BBBBBBBB, $52104      ; poison
        pea     $52104                  ; maxP
        pea     $52100                  ; freeP
        move.w  #2, -(sp)               ; heapID
        sys     #$0B                    ; MemHeapFreeBytes
        lea     10(sp), sp
        move.l  $52100, $52040
        move.l  $52104, $52044
        move.w  #2, -(sp)
        sys     #$3E                    ; MemHeapDynamic
        addq.l  #2, sp
        move.l  d0, $52048
        move.w  #0, -(sp)
        sys     #$08                    ; MemNumRAMHeaps
        addq.l  #2, sp
        move.l  d0, $5204C
        move.w  #1, -(sp)
        sys     #$0D                    ; MemHeapFlags(storage)
        addq.l  #2, sp
        move.l  d0, $52050
        move.l  #$4D48454B, $52000      ; 'MHEK'
        moveq   #0, d0
        rts
