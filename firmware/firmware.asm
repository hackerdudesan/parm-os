; =====================================================================
; PARM OS 3.5 - clean-room Palm-style firmware for the hand-built
; 68000 emulator. All code written from scratch; no Palm ROM is used.
;
; Memory map:
;   $000000  ROM image (vectors, code, strings)
;   $004000  RAM variables
;   $080000  stack top (grows down)
;   $F00000  framebuffer 160x160 1bpp (20 bytes/row)
;   $FF0000  pen down (byte)   $FF0002 pen X (word)   $FF0004 pen Y (word)
;   $FF0006  buttons (byte, bit0 = Home)
;   $FF0010  cycle counter (long, written by the host CPU core)
;   $008000  font data (5x7, 95 glyphs x 7 bytes, added by build script)
;
; Calling conventions:
;   plot(x=d0, y=d1, color=d2)            clobbers d0, a0; preserves others
;   fill_rect(x=d0, y=d1, w=d2, h=d3, color=d4)   preserves all
;   draw_rect(x=d0, y=d1, w=d2, h=d3, color=d4)   preserves all
;   draw_char(x=d0, y=d1, char=d5, fg=d3, bg=d4)  preserves all
;   draw_text(x=d0, y=d1, ptr=a0, fg=d3, bg=d4)   preserves all
;   draw_text_center(y=d1, ptr=a0, fg=d3, bg=d4)  preserves all
;   print_dec(x=d0, y=d1, value=d2, fg=d3, bg=d4) preserves all
;   divmod10(value=d0) -> quotient=d0, remainder=d1; preserves d2-d7/a0-a6
;   evt_tap() -> d0 = 0 tap (tap_x/tap_y set), 1 = home button
; =====================================================================

        .equ FB_ADDR, $F00000
        .equ PEN_DOWN, $FF0000
        .equ PEN_X, $FF0002
        .equ PEN_Y, $FF0004
        .equ BTN_REG, $FF0006
        .equ CYCLES, $FF0010
        .equ FONT_ADDR, $8000

        .org $0
        .dc.l $80000
        .dc.l start

start:
        bsr draw_launcher
main_loop:
        bsr evt_tap
        tst.l d0
        bne main_loop
        ; hit test: MEMO icon (26,34)-(61,69)
        move.w tap_x, d0
        andi.l $FFFF, d0
        cmpi.l #26, d0
        blo hit_2
        cmpi.l #62, d0
        bhs hit_2
        move.w tap_y, d0
        andi.l $FFFF, d0
        cmpi.l #34, d0
        blo hit_2
        cmpi.l #70, d0
        bhs hit_2
        bsr app_memo
        bra start
hit_2:
        ; DRAW icon (98,34)-(133,69)
        move.w tap_x, d0
        andi.l $FFFF, d0
        cmpi.l #98, d0
        blo hit_3
        cmpi.l #134, d0
        bhs hit_3
        move.w tap_y, d0
        andi.l $FFFF, d0
        cmpi.l #34, d0
        blo hit_3
        cmpi.l #70, d0
        bhs hit_3
        bsr app_draw
        bra start
hit_3:
        ; CPU icon (26,96)-(61,131)
        move.w tap_x, d0
        andi.l $FFFF, d0
        cmpi.l #26, d0
        blo hit_4
        cmpi.l #62, d0
        bhs hit_4
        move.w tap_y, d0
        andi.l $FFFF, d0
        cmpi.l #96, d0
        blo hit_4
        cmpi.l #132, d0
        bhs hit_4
        bsr app_cpu
        bra start
hit_4:
        ; ABOUT icon (98,96)-(133,131)
        move.w tap_x, d0
        andi.l $FFFF, d0
        cmpi.l #98, d0
        blo main_loop
        cmpi.l #134, d0
        bhs main_loop
        move.w tap_y, d0
        andi.l $FFFF, d0
        cmpi.l #96, d0
        blo main_loop
        cmpi.l #132, d0
        bhs main_loop
        bsr app_about
        bra start

; ---------------------------------------------------------------------
draw_launcher:
        bsr clear_fb
        ; title bar
        move.l #0, d0
        move.l #0, d1
        move.l #160, d2
        move.l #12, d3
        move.l #1, d4
        bsr fill_rect
        move.l #2, d1
        lea str_title, a0
        move.l #0, d3
        move.l #1, d4
        bsr draw_text_center
        ; ---- MEMO icon at (26,34)
        move.l #26, d0
        move.l #34, d1
        move.l #36, d2
        move.l #36, d3
        move.l #1, d4
        bsr draw_rect
        move.l #33, d0
        move.l #43, d1
        move.l #22, d2
        move.l #2, d3
        move.l #1, d4
        bsr fill_rect
        move.l #33, d0
        move.l #50, d1
        move.l #22, d2
        move.l #2, d3
        move.l #1, d4
        bsr fill_rect
        move.l #33, d0
        move.l #57, d1
        move.l #14, d2
        move.l #2, d3
        move.l #1, d4
        bsr fill_rect
        move.l #32, d0
        move.l #74, d1
        lea str_memo, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        ; ---- DRAW icon at (98,34): diagonal stroke
        move.l #98, d0
        move.l #34, d1
        move.l #36, d2
        move.l #36, d3
        move.l #1, d4
        bsr draw_rect
        move.l #16, d7
dl_draw_loop:
        move.l #106, d0
        add.l d7, d0
        move.l #60, d1
        sub.l d7, d1
        move.l #1, d2
        bsr plot
        subq.l #1, d7
        bpl dl_draw_loop
        move.l #104, d0
        move.l #74, d1
        lea str_draw, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        ; ---- CPU icon at (26,96): chip
        move.l #26, d0
        move.l #96, d1
        move.l #36, d2
        move.l #36, d3
        move.l #1, d4
        bsr draw_rect
        move.l #36, d0
        move.l #106, d1
        move.l #16, d2
        move.l #16, d3
        move.l #1, d4
        bsr draw_rect
        move.l #30, d0
        move.l #110, d1
        move.l #6, d2
        move.l #2, d3
        move.l #1, d4
        bsr fill_rect
        move.l #30, d0
        move.l #118, d1
        move.l #6, d2
        move.l #2, d3
        move.l #1, d4
        bsr fill_rect
        move.l #52, d0
        move.l #110, d1
        move.l #6, d2
        move.l #2, d3
        move.l #1, d4
        bsr fill_rect
        move.l #52, d0
        move.l #118, d1
        move.l #6, d2
        move.l #2, d3
        move.l #1, d4
        bsr fill_rect
        move.l #35, d0
        move.l #136, d1
        lea str_cpu, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        ; ---- ABOUT icon at (98,96): "I" letter
        move.l #98, d0
        move.l #96, d1
        move.l #36, d2
        move.l #36, d3
        move.l #1, d4
        bsr draw_rect
        move.l #113, d0
        move.l #110, d1
        move.l #$49, d5
        move.l #1, d3
        move.l #0, d4
        bsr draw_char
        move.l #101, d0
        move.l #136, d1
        lea str_about, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        ; bottom hint
        move.l #150, d1
        lea str_tap, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text_center
        rts

; ---------------------------------------------------------------------
clear_fb:
        movea.l #FB_ADDR, a0
        move.l #799, d7
cf_loop:
        clr.l (a0)+
        dbra d7, cf_loop
        rts

; ---------------------------------------------------------------------
plot:
        move.l d1, -(sp)
        mulu #20, d1
        move.l d0, -(sp)
        lsr.l #3, d0
        add.l d0, d1
        movea.l #FB_ADDR, a0
        adda.l d1, a0
        move.l (sp)+, d0
        andi.l #7, d0
        moveq #$80, d1
        lsr.b d0, d1
        tst.l d2
        beq plot_off
        or.b d1, (a0)
        bra plot_done
plot_off:
        not.b d1
        and.b d1, (a0)
plot_done:
        move.l (sp)+, d1
        rts

; ---------------------------------------------------------------------
fill_rect:
        tst.l d2
        beq fr_ret
        tst.l d3
        beq fr_ret
        movem.l d5-d7, -(sp)
        move.l d2, -(sp)
        move.l d0, d5
        move.l d1, d6
        subq.l #1, d3
fr_row:
        move.l (sp), d7
        subq.l #1, d7
        movea.l d5, a1
fr_col:
        move.l a1, d0
        move.l d6, d1
        move.l d4, d2
        bsr plot
        addq.l #1, a1
        dbra d7, fr_col
        addq.l #1, d6
        dbra d3, fr_row
        addq.l #4, sp
        movem.l (sp)+, d5-d7
fr_ret:
        rts

; ---------------------------------------------------------------------
draw_rect:
        movem.l d0-d4, -(sp)
        move.l #1, d3
        bsr fill_rect
        movem.l (sp), d0-d4
        add.l d3, d1
        subq.l #1, d1
        move.l #1, d3
        bsr fill_rect
        movem.l (sp), d0-d4
        move.l #1, d2
        bsr fill_rect
        movem.l (sp), d0-d4
        add.l d2, d0
        subq.l #1, d0
        move.l #1, d2
        bsr fill_rect
        lea 20(sp), sp
        rts

; ---------------------------------------------------------------------
draw_char:
        movem.l d0-d7/a0-a1, -(sp)
        move.l d0, d6
        move.l d1, d7
        cmpi.b #$61, d5
        blo dc_nofold
        cmpi.b #$7A, d5
        bhi dc_nofold
        subi.b #$20, d5
dc_nofold:
        move.l d5, d0
        andi.l #$FF, d0
        subi.l #32, d0
        cmpi.l #94, d0
        bls dc_idxok
        moveq #0, d0
dc_idxok:
        move.l d0, d1
        lsl.l #3, d0
        sub.l d1, d0
        lea FONT_ADDR, a1
        adda.l d0, a1
        move.l #7, -(sp)
dc_row:
        move.b (a1), d5
        andi.l #$FF, d5
        clr.b tmp_col
dc_col:
        move.b tmp_col, d0
        andi.l #$FF, d0
        move.l #4, d2
        sub.l d0, d2
        btst d2, d5
        beq dc_bg
        move.l d3, d2
        bra dc_px
dc_bg:
        move.l d4, d2
dc_px:
        move.b tmp_col, d0
        andi.l #$FF, d0
        add.l d6, d0
        move.l d7, d1
        bsr plot
        addq.b #1, tmp_col
        cmpi.b #5, tmp_col
        blo dc_col
        addq.l #1, a1
        addq.l #1, d7
        subq.l #1, (sp)
        bne dc_row
        addq.l #4, sp
        movem.l (sp)+, d0-d7/a0-a1
        rts

; ---------------------------------------------------------------------
draw_text:
        movem.l d0-d7/a0-a1, -(sp)
        move.l d0, d6
        move.l d1, d7
        movea.l a0, a1
dt_loop:
        move.b (a1)+, d5
        beq dt_done
        andi.l #$FF, d5
        move.l d6, d0
        move.l d7, d1
        bsr draw_char
        addq.l #6, d6
        bra dt_loop
dt_done:
        movem.l (sp)+, d0-d7/a0-a1
        rts

; ---------------------------------------------------------------------
draw_text_center:
        movem.l d0-d7/a0-a1, -(sp)
        move.l d1, d7
        movea.l a0, a1
        moveq #0, d5
dtc_len:
        move.b (a1)+, d0
        beq dtc_got
        addq.l #1, d5
        bra dtc_len
dtc_got:
        move.l d5, d0
        lsl.l #1, d0
        move.l d5, d2
        lsl.l #2, d2
        add.l d2, d0
        subq.l #1, d0
        move.l #160, d2
        sub.l d0, d2
        lsr.l #1, d2
        move.l d2, d0
        move.l d7, d1
        bsr draw_text
        movem.l (sp)+, d0-d7/a0-a1
        rts

; ---------------------------------------------------------------------
divmod10:
        movem.l d2-d3, -(sp)
        move.l d0, d3
        swap d0
        andi.l #$FFFF, d0
        divu #10, d0
        move.l d0, d2
        andi.l #$FFFF, d2
        swap d0
        andi.l #$FFFF, d0
        swap d0
        move.l d3, d1
        andi.l #$FFFF, d1
        or.l d1, d0
        divu #10, d0
        move.l d0, d1
        swap d1
        andi.l #$FFFF, d1
        andi.l #$FFFF, d0
        swap d2
        or.l d2, d0
        movem.l (sp)+, d2-d3
        rts

; ---------------------------------------------------------------------
print_dec:
        movem.l d0-d7/a0-a1, -(sp)
        move.l d0, -(sp)
        move.l d1, -(sp)
        move.l d3, -(sp)
        move.l d4, -(sp)
        lea numbuf+16, a1
        clr.b -(a1)
pd_loop:
        move.l d2, d0
        bsr divmod10
        addi.b #$30, d1
        move.b d1, -(a1)
        move.l d0, d2
        bne pd_loop
        movea.l a1, a0
        move.l (sp)+, d4
        move.l (sp)+, d3
        move.l (sp)+, d1
        move.l (sp)+, d0
        bsr draw_text
        movem.l (sp)+, d0-d7/a0-a1
        rts

; ---------------------------------------------------------------------
evt_tap:
et_up:
        move.b BTN_REG, d0
        andi.b #1, d0
        bne et_home
        move.b PEN_DOWN, d0
        bne et_up
et_down:
        move.b BTN_REG, d0
        andi.b #1, d0
        bne et_home
        move.b PEN_DOWN, d0
        beq et_down
        move.w PEN_X, d0
        andi.l #$FFFF, d0
        move.w d0, tap_x
        move.w PEN_Y, d0
        andi.l #$FFFF, d0
        move.w d0, tap_y
        moveq #0, d0
        rts
et_home:
        moveq #1, d0
        rts

; ---------------------------------------------------------------------
app_memo:
        bsr clear_fb
        move.l #0, d0
        move.l #0, d1
        move.l #160, d2
        move.l #12, d3
        move.l #1, d4
        bsr fill_rect
        move.l #2, d1
        lea str_memo, a0
        move.l #0, d3
        move.l #1, d4
        bsr draw_text_center
        move.l #8, d0
        move.l #24, d1
        lea str_memo1, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l #8, d0
        move.l #36, d1
        lea str_memo2, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l #8, d0
        move.l #48, d1
        lea str_memo3, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l #8, d0
        move.l #60, d1
        lea str_memo4, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l #8, d0
        move.l #72, d1
        lea str_memo5, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l #8, d0
        move.l #96, d1
        lea str_back, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        bsr evt_tap
        rts

; ---------------------------------------------------------------------
app_draw:
        bsr clear_fb
        move.l #0, d0
        move.l #0, d1
        move.l #160, d2
        move.l #12, d3
        move.l #1, d4
        bsr fill_rect
        move.l #2, d1
        lea str_draw, a0
        move.l #0, d3
        move.l #1, d4
        bsr draw_text_center
        move.l #134, d0
        move.l #2, d1
        lea str_clr, a0
        move.l #0, d3
        move.l #1, d4
        bsr draw_text
        move.l #4, d0
        move.l #150, d1
        lea str_drawhint, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
ad_waitstart:
        move.b PEN_DOWN, d0
        bne ad_waitstart
ad_loop:
        move.b BTN_REG, d0
        andi.b #1, d0
        bne ad_exit
        move.b PEN_DOWN, d0
        beq ad_loop
        move.w PEN_X, d5
        andi.l #$FFFF, d5
        move.w PEN_Y, d6
        andi.l #$FFFF, d6
        cmpi.l #12, d6
        bls ad_bar
        cmpi.l #148, d6
        bhs ad_loop
        bra ad_paint
ad_bar:
        ; tap on title bar: CLR area or exit
        cmpi.l #128, d5
        bhs ad_clear
        rts
ad_clear:
        move.l #0, d0
        move.l #12, d1
        move.l #160, d2
        move.l #148, d3
        move.l #0, d4
        bsr fill_rect
        move.l #4, d0
        move.l #150, d1
        lea str_drawhint, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
ad_waitup:
        move.b PEN_DOWN, d0
        bne ad_waitup
        bra ad_loop
ad_paint:
        move.l d5, d0
        move.l d6, d1
        move.l #1, d2
        bsr plot
        move.l d5, d0
        addq.l #1, d0
        move.l d6, d1
        move.l #1, d2
        bsr plot
        move.l d5, d0
        move.l d6, d1
        addq.l #1, d1
        move.l #1, d2
        bsr plot
        move.l d5, d0
        addq.l #1, d0
        move.l d6, d1
        addq.l #1, d1
        move.l #1, d2
        bsr plot
        bra ad_loop
ad_exit:
        rts

; ---------------------------------------------------------------------
app_cpu:
        bsr clear_fb
        move.l #0, d0
        move.l #0, d1
        move.l #160, d2
        move.l #12, d3
        move.l #1, d4
        bsr fill_rect
        move.l #2, d1
        lea str_cputitle, a0
        move.l #0, d3
        move.l #1, d4
        bsr draw_text_center
        move.l CYCLES, d7
        ; fib(20) iterative -> d5
        moveq #0, d5
        moveq #1, d6
        move.l #20, d4
ac_fib:
        move.l d5, d0
        add.l d6, d0
        move.l d6, d5
        move.l d0, d6
        subq.l #1, d4
        bne ac_fib
        move.l d5, -(sp)
        ; primes <= 200 -> count in d5
        moveq #0, d5
        move.l #2, d6
ac_prime_outer:
        move.l #2, d4
        moveq #1, d3
ac_prime_inner:
        move.l d4, d0
        mulu d4, d0
        cmp.l d6, d0
        bhi ac_prime_next
        beq ac_prime_composite
        move.l d6, d0
        divu d4, d0
        swap d0
        andi.l #$FFFF, d0
        beq ac_prime_composite
        addq.l #1, d4
        bra ac_prime_inner
ac_prime_composite:
        moveq #0, d3
ac_prime_next:
        tst.l d3
        beq ac_prime_skip
        addq.l #1, d5
ac_prime_skip:
        addq.l #1, d6
        cmpi.l #201, d6
        blo ac_prime_outer
        move.l d5, -(sp)
        ; sum 1..1000 -> d5
        moveq #0, d5
        move.l #1000, d6
ac_sum:
        add.l d6, d5
        subq.l #1, d6
        bne ac_sum
        move.l d5, -(sp)
        ; cycles delta -> d5
        move.l CYCLES, d0
        sub.l d7, d0
        move.l d0, d5
        ; print results (stack: sum, primes, fib; d5 = cycles delta)
        move.l (sp)+, d6
        move.l (sp)+, d7
        move.l #8, d0
        move.l #24, d1
        lea str_fib, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l (sp)+, d2
        move.l #68, d0
        move.l #24, d1
        move.l #1, d3
        move.l #0, d4
        bsr print_dec
        move.l #8, d0
        move.l #38, d1
        lea str_sum, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l d6, d2
        move.l #92, d0
        move.l #38, d1
        move.l #1, d3
        move.l #0, d4
        bsr print_dec
        move.l #8, d0
        move.l #52, d1
        lea str_primes, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l d7, d2
        move.l #98, d0
        move.l #52, d1
        move.l #1, d3
        move.l #0, d4
        bsr print_dec
        move.l #8, d0
        move.l #66, d1
        lea str_cycles, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l d5, d2
        move.l #62, d0
        move.l #66, d1
        move.l #1, d3
        move.l #0, d4
        bsr print_dec
        move.l #8, d0
        move.l #96, d1
        lea str_back, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        bsr evt_tap
        rts

; ---------------------------------------------------------------------
app_about:
        bsr clear_fb
        move.l #0, d0
        move.l #0, d1
        move.l #160, d2
        move.l #12, d3
        move.l #1, d4
        bsr fill_rect
        move.l #2, d1
        lea str_about, a0
        move.l #0, d3
        move.l #1, d4
        bsr draw_text_center
        move.l #8, d0
        move.l #24, d1
        lea str_ab1, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l #8, d0
        move.l #36, d1
        lea str_ab2, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l #8, d0
        move.l #48, d1
        lea str_ab3, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l #8, d0
        move.l #60, d1
        lea str_ab4, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l #8, d0
        move.l #84, d1
        lea str_ab5, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l #8, d0
        move.l #96, d1
        lea str_ab6, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        move.l #8, d0
        move.l #120, d1
        lea str_back, a0
        move.l #1, d3
        move.l #0, d4
        bsr draw_text
        bsr evt_tap
        rts

; ---------------------------------------------------------------------
str_title:      .dc.b "Parm OS 1.0", 0
str_memo:       .dc.b "MEMO", 0
str_draw:       .dc.b "DRAW", 0
str_cpu:        .dc.b "CPU", 0
str_about:      .dc.b "ABOUT", 0
str_tap:        .dc.b "TAP AN ICON", 0
str_back:       .dc.b "TAP TO GO BACK.", 0
str_memo1:      .dc.b "HELLO FROM A TINY", 0
str_memo2:      .dc.b "68000 COMPUTER.", 0
str_memo3:      .dc.b "THIS MEMO LIVES IN", 0
str_memo4:      .dc.b "CLEAN-ROOM FIRMWARE.", 0
str_memo5:      .dc.b "NO PALM ROM INSIDE.", 0
str_clr:        .dc.b "CLR", 0
str_drawhint:   .dc.b "DRAG TO DRAW", 0
str_cputitle:   .dc.b "CPU TEST", 0
str_fib:        .dc.b "FIB(20) =", 0
str_primes:     .dc.b "PRIMES <= 200:", 0
str_sum:        .dc.b "SUM 1..1000 =", 0
str_cycles:     .dc.b "CYCLES =", 0
str_ab1:        .dc.b "Parm OS 1.0", 0
str_ab2:        .dc.b "A CLEAN-ROOM PALM-STYLE", 0
str_ab3:        .dc.b "OS ON A HAND-BUILT", 0
str_ab4:        .dc.b "68000 EMULATOR.", 0
str_ab5:        .dc.b "CPU 68000 - LCD 160X160", 0
str_ab6:        .dc.b "NO ROM. NO COPIED CODE.", 0

code_end:

; ---------------------------------------------------------------------
        .org $4000
tap_x:          .ds.w 1
tap_y:          .ds.w 1
tmp_col:        .ds.b 1
        .org $4100
numbuf:         .ds.b 16
