; PARM OS 3.5 - KeySetMask semantics verification app (§4-112, ToDo 61).
; PilotMain sits at offset 0 of code resource 1 (load base $100000).
; The host holds hard button 2 (KeyCurrentState bit $10) for the whole
; run. The app records {value} longs at $50000:
;   rec0  KeyCurrentState before any mask      (expect $10)
;   rec1  KeySetMask($FFFFFF81) return value   (expect $FFFFFFFF = keyBitsAll, the previous mask)
;   rec2  KeyCurrentState under that mask      (expect $10 -- the mask gates keyDown
;                                               event generation only, never the state)
;   rec3  hardware key byte $F419.w under mask (expect $10, same reason)
;   rec4  KeySetMask($FFFFFFFF) return value   (expect $FFFFFF81)
;   rec5  KeyCurrentState after restore        (expect $10)
; Completion magic 'KMOK' at $50100.
        .org $100000
PilotMain:
        move.w  4(sp), d0       ; cmd
        beq     pm_work
        moveq   #0, d0
        rts
pm_work:
        movea.l #$50000, a1
        .dc.w   $4E4F, $A2A2    ; KeyCurrentState
        move.l  d0, (a1)+
        move.l  #$FFFFFF81, -(sp)
        .dc.w   $4E4F, $A2CF    ; KeySetMask
        lea     4(sp), sp
        move.l  d0, (a1)+
        .dc.w   $4E4F, $A2A2    ; KeyCurrentState under the mask
        move.l  d0, (a1)+
        move.b  $F419.w, d0     ; the memory-mapped key byte
        andi.l  #$FF, d0
        move.l  d0, (a1)+
        move.l  #$FFFFFFFF, -(sp)
        .dc.w   $4E4F, $A2CF    ; KeySetMask(keyBitsAll)
        lea     4(sp), sp
        move.l  d0, (a1)+
        .dc.w   $4E4F, $A2A2
        move.l  d0, (a1)+
        move.l  #$4B4D4F4B, $50100      ; 'KMOK'
        moveq   #0, d0
        rts
