# Fonts for Parm OS

## Parm OS Latin system fonts

- Files: `parmfont-9000-std.bdf` … `parmfont-9007-largeBold.bdf`
  (std / bold / large / symbol / symbol11 / symbol7 / led /
  largeBold), converted by `tools/build-fonts.js` into
  `parmfont.js` (NFNT resources 9000–9007).
- All eight fonts, symbol and led included, have been revised by
  the author for Parm OS (confirmed 2026-12-20, ToDo 484). Advances
  keep the compatible metrics so application layout is unchanged.

## Japanese fonts (ToDo 8)

Glyph data for the Japanese display mode, converted by
`tools/convert-jp-fonts.js` into `jpfont.js` (dense JIS X 0208 order).
The BDF sources are kept here so the embedded data is reproducible:
`node tools/convert-jp-fonts.js`.

## 美咲ゴシック (Misaki Gothic) — Normal font (8×8)

- Files: `misaki_gothic.bdf` (JIS X 0208 level 1 + symbols + kana),
  `misaki_gothic_2nd.bdf` (level 2), `misaki_mincho.bdf` (unused,
  kept with the distribution), `misaki.txt`, `readme.txt`.
- Source: the author's BDF distribution,
  https://littlelimit.net/misaki.htm
  (`misaki_bdf_2021-05-05.zip`). The BDFs are Unicode-encoded; the
  converter maps codepoints to JIS X 0208 positions through
  `tools/jisx0208-unicode.json`.
- License: M+ FONTS-style license (see `misaki.txt` / `readme.txt`) —
  free use, modification, commercial use and redistribution, with no
  attribution requirement.

## 東雲ゴシック (Shinonome Gothic) — Large font (12×12)

- Files: `shnmk12.bdf` (JIS X 0208, regular), `shnmk12b.bdf` (bold),
  `shnm6x12r.bdf` (JIS X 0201 halfwidth, 6×12), `LICENSE`, `README`.
- Source: the /efont/ Electronic Font Open Laboratory's shinonome
  0.9.11, fetched from the Debian/Ubuntu `xfonts-shinonome` source
  package (the project site, openlab.ring.gr.jp/efont, is down).
  The BDFs are JIS-encoded natively.
- License: Public Domain (see `LICENSE` — all font data in the
  package is offered as Public Domain, embedding explicitly
  permitted).

## Coverage

Both fonts cover JIS X 0208 levels 1+2 (6,879 glyphs) plus JIS X 0201
halfwidth kana. CP932 extension characters (NEC special characters,
IBM extensions, user-defined characters) have no glyphs in these
fonts and render blank; the machine identity still reports
charEncodingCP932, the documented Japanese-unit value.
