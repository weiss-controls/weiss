// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 WEISS Contributors

import type { NumericArray } from "@src/types/epicsWS";
import { bytesToNumericArray } from "@src/services/WSClient/binaryArray.ts";
import { type Compression, DTYPE_BYTES, type ImageLayout } from "./imageLayout.ts";
import { decodeBslz4, decodeLz4, decodeLz4Hdf5 } from "./lz4.ts";

/**
 * Decodes a compressed frame validated by `resolveLayout` into pixels in the frame's layout.
 * Throws if the data is corrupt or decodes to another size.
 */
export async function decodeFrame(
  bytes: Uint8Array,
  compression: Compression,
  layout: ImageLayout,
): Promise<NumericArray> {
  const { codec, dtype, size } = compression;
  let decoded: Uint8Array<ArrayBuffer>;
  switch (codec) {
    case "jpeg":
      decoded = await decodeJpeg(bytes, layout);
      break;
    case "zlib":
      decoded = await inflate(bytes, size);
      break;
    case "blosc":
      decoded = await decodeBlosc(bytes, size);
      break;
    case "lz4":
      decoded = decodeLz4(bytes, size);
      break;
    case "lz4hdf5":
      decoded = decodeLz4Hdf5(bytes, size);
      break;
    case "bslz4":
      decoded = decodeBslz4(bytes, size / DTYPE_BYTES[dtype], DTYPE_BYTES[dtype]);
      break;
  }
  if (decoded.length !== size) {
    throw new Error(`Decoded ${decoded.length} bytes, expected ${size}`);
  }
  return bytesToNumericArray(decoded.buffer, decoded.byteOffset, decoded.length, dtype);
}

// Frames arrive in ArrayBuffers (never shared memory), as Blob parts require
function blobPart(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return bytes as Uint8Array<ArrayBuffer>;
}

// Reused for every JPEG frame
let jpegCanvas: OffscreenCanvas | null = null;
let jpegContext: OffscreenCanvasRenderingContext2D | null = null;

/**
 * NDPluginCodec "jpeg": 8-bit Mono or RGB. The JPEG holds interleaved RGB for every RGB mode,
 * while the frame keeps the dimensions and color mode of the original, so the channels are
 * written back in the frame's layout.
 */
async function decodeJpeg(
  bytes: Uint8Array,
  layout: ImageLayout,
): Promise<Uint8Array<ArrayBuffer>> {
  const { width, height, channels, strideX, strideY, strideC } = layout;
  const bitmap = await createImageBitmap(new Blob([blobPart(bytes)], { type: "image/jpeg" }), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  let rgba: Uint8ClampedArray;
  try {
    if (bitmap.width !== width || bitmap.height !== height) {
      throw new Error(`JPEG is ${bitmap.width}x${bitmap.height}, expected ${width}x${height}`);
    }
    if (!jpegCanvas || !jpegContext) {
      jpegCanvas = new OffscreenCanvas(width, height);
      jpegContext = jpegCanvas.getContext("2d", { willReadFrequently: true });
      if (!jpegContext) throw new Error("Could not create a 2D context");
    }
    if (jpegCanvas.width !== width) jpegCanvas.width = width;
    if (jpegCanvas.height !== height) jpegCanvas.height = height;
    jpegContext.drawImage(bitmap, 0, 0);
    rgba = jpegContext.getImageData(0, 0, width, height).data;
  } finally {
    bitmap.close();
  }

  const out = new Uint8Array(width * height * channels);
  if (channels === 1) {
    for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = rgba[p];
    return out;
  }
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p += 4) {
      const o = y * strideY + x * strideX;
      out[o] = rgba[p];
      out[o + strideC] = rgba[p + 1];
      out[o + 2 * strideC] = rgba[p + 2];
    }
  }
  return out;
}

/** NDPluginCodec "zlib": a zlib stream (compress2) */
async function inflate(bytes: Uint8Array, size: number): Promise<Uint8Array<ArrayBuffer>> {
  const out = new Uint8Array(size);
  const reader = new Blob([blobPart(bytes)])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"))
    .getReader();
  let offset = 0;
  for (;;) {
    // Stream errors carry no useful message
    const { done, value } = await reader.read().catch(() => {
      throw new Error("Corrupt zlib data");
    });
    if (done) break;
    if (offset + value.length > size) {
      await reader.cancel();
      throw new Error(`zlib data holds more than ${size} bytes`);
    }
    out.set(value, offset);
    offset += value.length;
  }
  if (offset !== size) throw new Error(`zlib data holds ${offset} bytes, expected ${size}`);
  return out;
}

interface BloscCodec {
  decode(data: Uint8Array): Uint8Array | Promise<Uint8Array>;
}

// WebAssembly build of c-blosc, loaded with the first Blosc frame
let blosc: Promise<BloscCodec> | null = null;

/**
 * NDPluginCodec "blosc": a c-blosc 1 buffer, any compressor and shuffle. The header (16 bytes:
 * version, versionlz, flags, typesize, then nbytes, blocksize and cbytes as u32 little-endian) is
 * checked before the data reaches the decoder.
 */
async function decodeBlosc(bytes: Uint8Array, size: number): Promise<Uint8Array<ArrayBuffer>> {
  if (bytes.length < 16) throw new Error("Truncated Blosc header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nbytes = view.getUint32(4, true);
  if (nbytes !== size) throw new Error(`Blosc data holds ${nbytes} bytes, expected ${size}`);
  if (view.getUint32(12, true) > bytes.length) throw new Error("Truncated Blosc data");

  blosc ??= import("numcodecs/blosc").then(({ default: Blosc }) =>
    Blosc.fromConfig({ id: "blosc" }),
  );
  let codec: BloscCodec;
  try {
    codec = await blosc;
  } catch (error) {
    // Retried with the next frame
    blosc = null;
    throw error;
  }
  // numcodecs returns a copy in a new ArrayBuffer
  return (await codec.decode(bytes)) as Uint8Array<ArrayBuffer>;
}
