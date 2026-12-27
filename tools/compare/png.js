'use strict';
// Minimal PNG writers (grayscale 8-bit and RGB 8-bit) for the compare
// harness. No external dependencies: zlib + a hand-rolled CRC32, the
// same approach the project's spikes used.

const zlib = require('zlib');

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(px, W, H, channels) {
  // channels: 1 = grayscale (color type 0), 3 = RGB (color type 2)
  const stride = W * channels;
  const raw = Buffer.alloc((stride + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    px.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;                        // bit depth
  ihdr[9] = channels === 1 ? 0 : 2;   // color type
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// gray: Buffer of W*H bytes, 0 = black .. 255 = white.
function grayPng(gray, W, H) { return encodePng(gray, W, H, 1); }

// rgb: Buffer of W*H*3 bytes.
function rgbPng(rgb, W, H) { return encodePng(rgb, W, H, 3); }

// Diff image: pixels that match show the (Parm) gray value; pixels that
// differ are painted pure red so they stand out at a glance.
function diffPng(grayA, grayB, W, H) {
  const rgb = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const o = i * 3;
    if (grayA[i] === grayB[i]) {
      rgb[o] = rgb[o + 1] = rgb[o + 2] = grayA[i];
    } else {
      rgb[o] = 255; rgb[o + 1] = 0; rgb[o + 2] = 0;
    }
  }
  return rgbPng(rgb, W, H);
}

// FNV-1a 32-bit hash of a byte buffer, as 8 hex digits. Used for the
// normalized grayscale frames on BOTH sides, so equal hashes mean the
// normalized screens are pixel-identical.
function grayHash(gray) {
  let h = 0x811C9DC5;
  for (let i = 0; i < gray.length; i++) {
    h ^= gray[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ('0000000' + h.toString(16)).slice(-8);
}

// Ink = pixels darker than mid-gray.
function inkCount(gray) {
  let n = 0;
  for (let i = 0; i < gray.length; i++) if (gray[i] < 128) n++;
  return n;
}

module.exports = { grayPng, rgbPng, diffPng, grayHash, inkCount };
