// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

// Decoders for the LZ4-based areaDetector codecs (NDPluginCodec): plain LZ4 blocks, the HDF5 LZ4
// filter format and bitshuffle/LZ4. They use no DOM or worker globals.

// Matches shorter than this are copied byte by byte, which beats copyWithin's call overhead
const SHORT_COPY = 32;

function corrupt(): never {
  throw new Error("Corrupt LZ4 data");
}

/**
 * Decodes the LZ4 block in `src[start, end)` into `dst`, writing from `dstStart` and never past
 * `dstEnd`. Returns the end of the written data.
 */
export function decodeLz4Block(
  src: Uint8Array,
  start: number,
  end: number,
  dst: Uint8Array,
  dstStart: number,
  dstEnd: number,
): number {
  let s = start;
  let d = dstStart;
  while (s < end) {
    const token = src[s++];

    let literals = token >>> 4;
    if (literals === 15) {
      let byte: number;
      do {
        if (s >= end) corrupt();
        byte = src[s++];
        literals += byte;
      } while (byte === 255);
    }
    if (s + literals > end || d + literals > dstEnd) corrupt();
    if (literals < SHORT_COPY) {
      for (let i = 0; i < literals; i++) dst[d++] = src[s++];
    } else {
      dst.set(src.subarray(s, s + literals), d);
      s += literals;
      d += literals;
    }
    // The last sequence has literals only
    if (s === end) break;

    if (s + 2 > end) corrupt();
    const offset = src[s] | (src[s + 1] << 8);
    s += 2;
    if (offset === 0 || offset > d - dstStart) corrupt();

    let length = (token & 15) + 4;
    if ((token & 15) === 15) {
      let byte: number;
      do {
        if (s >= end) corrupt();
        byte = src[s++];
        length += byte;
      } while (byte === 255);
    }
    if (d + length > dstEnd) corrupt();
    let m = d - offset;
    // An overlapping match repeats its own output, so it is copied forwards byte by byte
    if (length < SHORT_COPY || offset < length) {
      for (let i = 0; i < length; i++) dst[d++] = dst[m++];
    } else {
      dst.copyWithin(d, m, m + length);
      d += length;
    }
  }
  return d;
}

/** NDPluginCodec "lz4": one LZ4 block holding `size` bytes */
export function decodeLz4(src: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(size);
  if (decodeLz4Block(src, 0, src.length, out, 0, size) !== size) corrupt();
  return out;
}

/**
 * NDPluginCodec "lz4hdf5", the HDF5 LZ4 filter format: total size (u64) and block size (u32),
 * then each block as its compressed size (u32) and data, stored raw when that size equals the
 * block size. All integers are big-endian.
 */
export function decodeLz4Hdf5(src: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
  if (src.length < 12) corrupt();
  const total = view.getBigUint64(0);
  if (total !== BigInt(size)) {
    throw new Error(`LZ4 data holds ${total} bytes, expected ${size}`);
  }
  const blockSize = Math.min(view.getUint32(8), size);
  if (blockSize === 0 && size > 0) corrupt();

  const out = new Uint8Array(size);
  let s = 12;
  let d = 0;
  while (d < size) {
    const length = Math.min(blockSize, size - d);
    if (s + 4 > src.length) corrupt();
    const compressed = view.getUint32(s);
    s += 4;
    if (s + compressed > src.length) corrupt();
    if (compressed === length) {
      out.set(src.subarray(s, s + length), d);
    } else if (decodeLz4Block(src, s, s + compressed, out, d, d + length) !== d + length) {
      corrupt();
    }
    s += compressed;
    d += length;
  }
  return out;
}

/** bitshuffle's default block size in elements (bshuf_default_block_size) */
export function bitshuffleBlockSize(itemSize: number): number {
  return Math.max(Math.floor(8192 / itemSize / 8) * 8, 128);
}

/**
 * Reverses bitshuffle for `count` elements (a multiple of 8) of `itemSize` bytes. The input holds
 * one row of `count / 8` bytes per bit: row `8 * b + k` has bit k of byte b of every element,
 * element i at bit `i % 8` of byte `i / 8`. Each group of 8 elements is an 8x8 bit transpose
 * (Hacker's Delight transpose8, with rows and results in reverse order for LSB-first bits).
 */
export function bitUnshuffle(
  src: Uint8Array,
  count: number,
  itemSize: number,
  dst: Uint8Array,
  dstStart: number,
): void {
  const rowBytes = count >>> 3;
  for (let b = 0; b < itemSize; b++) {
    const rows = 8 * b * rowBytes;
    for (let q = 0; q < rowBytes; q++) {
      const r = rows + q;
      let x =
        (src[r + 7 * rowBytes] << 24) |
        (src[r + 6 * rowBytes] << 16) |
        (src[r + 5 * rowBytes] << 8) |
        src[r + 4 * rowBytes];
      let y =
        (src[r + 3 * rowBytes] << 24) |
        (src[r + 2 * rowBytes] << 16) |
        (src[r + rowBytes] << 8) |
        src[r];
      let t = (x ^ (x >>> 7)) & 0x00aa00aa;
      x = x ^ t ^ (t << 7);
      t = (y ^ (y >>> 7)) & 0x00aa00aa;
      y = y ^ t ^ (t << 7);
      t = (x ^ (x >>> 14)) & 0x0000cccc;
      x = x ^ t ^ (t << 14);
      t = (y ^ (y >>> 14)) & 0x0000cccc;
      y = y ^ t ^ (t << 14);
      t = (x & 0xf0f0f0f0) | ((y >>> 4) & 0x0f0f0f0f);
      y = ((x << 4) & 0xf0f0f0f0) | (y & 0x0f0f0f0f);
      x = t;

      const o = dstStart + 8 * q * itemSize + b;
      dst[o] = y;
      dst[o + itemSize] = y >>> 8;
      dst[o + 2 * itemSize] = y >>> 16;
      dst[o + 3 * itemSize] = y >>> 24;
      dst[o + 4 * itemSize] = x;
      dst[o + 5 * itemSize] = x >>> 8;
      dst[o + 6 * itemSize] = x >>> 16;
      dst[o + 7 * itemSize] = x >>> 24;
    }
  }
}

/**
 * NDPluginCodec "bslz4" (bshuf_compress_lz4 with the default block size, no header): each block
 * is its compressed size (u32, big-endian) and the LZ4 data of its bitshuffled elements. The
 * last block is cut down to a multiple of 8 elements; the remaining elements follow raw.
 */
export function decodeBslz4(
  src: Uint8Array,
  count: number,
  itemSize: number,
): Uint8Array<ArrayBuffer> {
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const out = new Uint8Array(count * itemSize);
  const blockSize = bitshuffleBlockSize(itemSize);
  const scratch = new Uint8Array(blockSize * itemSize);
  let s = 0;
  let element = 0;

  const block = (elements: number) => {
    if (s + 4 > src.length) corrupt();
    const compressed = view.getUint32(s);
    s += 4;
    if (s + compressed > src.length) corrupt();
    const bytes = elements * itemSize;
    if (decodeLz4Block(src, s, s + compressed, scratch, 0, bytes) !== bytes) corrupt();
    bitUnshuffle(scratch, elements, itemSize, out, element * itemSize);
    s += compressed;
    element += elements;
  };

  for (let i = Math.floor(count / blockSize); i > 0; i--) block(blockSize);
  const last = count % blockSize;
  if (last >= 8) block(last - (last % 8));

  const leftover = (count % 8) * itemSize;
  if (s + leftover > src.length) corrupt();
  out.set(src.subarray(s, s + leftover), element * itemSize);
  return out;
}
