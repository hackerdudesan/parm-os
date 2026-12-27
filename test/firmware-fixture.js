'use strict';
/*
 * Development fixture for the retired firmware runtime mode.
 *
 * User decision 2026-12-09: the shipped page no longer embeds or
 * boots the firmware, but firmware/firmware.asm and its dedicated
 * tests remain as a bare-metal CPU/assembler/framebuffer fixture.
 * This helper assembles that fixture in memory (code padded to the
 * font's fixed $8000 address, then the 5x7 font), replacing the
 * rom.bin that build.js used to emit.
 */
const fs = require('fs');
const path = require('path');
const { assembleWithSymbols } = require('../asm68k.js');
const { buildFont } = require('../font.js');

function buildFirmwareRom() {
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'firmware', 'firmware.asm'), 'utf8');
  const { bytes, symbols } = assembleWithSymbols(src);
  const codeEnd = symbols.get('code_end');
  if (codeEnd === undefined) throw new Error('code_end symbol missing');
  if (codeEnd >= 0x4000) {
    throw new Error('firmware code overlaps RAM vars: code_end=0x' +
      codeEnd.toString(16));
  }
  const font = buildFont();
  const rom = new Uint8Array(0x8000 + font.length);
  rom.set(bytes.subarray(0, 0x8000));
  rom.set(font, 0x8000);
  return rom;
}

module.exports = { buildFirmwareRom };
