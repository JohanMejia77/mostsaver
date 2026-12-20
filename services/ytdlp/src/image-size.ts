import type { PhotoSize } from "./slideshow";

const MAX_IMAGE_SIDE = 32_768;
/** Initial byte slice read from disk/tmpfs; covers 99%+ of JPEG/PNG/WebP headers. */
const HEADER_SLICE_BYTES = 65_536;

function validSize(width: number, height: number): PhotoSize | null {
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null;
  if (width <= 0 || height <= 0 || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) return null;
  return { width, height };
}

function readU16BE(data: Uint8Array, offset: number): number {
  return (data[offset] << 8) | data[offset + 1];
}

function readU16LE(data: Uint8Array, offset: number): number {
  return data[offset] | (data[offset + 1] << 8);
}

function readU32BE(data: Uint8Array, offset: number): number {
  return ((data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]) >>> 0;
}

function readU32LE(data: Uint8Array, offset: number): number {
  return (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0;
}

/** Reads EXIF IFD0 Orientation (tag 0x0112) from a JPEG APP1 payload (`Exif\0\0...`), or 1 if absent. */
function parseExifOrientation(segment: Uint8Array): number {
  // Needs at least "Exif\0\0" (6) + TIFF header (8) + entry count (2)
  if (segment.length < 16) return 1;
  if (
    segment[0] !== 0x45 || // E
    segment[1] !== 0x78 || // x
    segment[2] !== 0x69 || // i
    segment[3] !== 0x66 || // f
    segment[4] !== 0x00 ||
    segment[5] !== 0x00
  ) {
    return 1;
  }
  const tiff = 6;
  const littleEndian = segment[tiff] === 0x49 && segment[tiff + 1] === 0x49; // "II"
  const bigEndian = segment[tiff] === 0x4d && segment[tiff + 1] === 0x4d; // "MM"
  if (!littleEndian && !bigEndian) return 1;
  const u16 = littleEndian ? readU16LE : readU16BE;
  const u32 = littleEndian ? readU32LE : readU32BE;
  if (u16(segment, tiff + 2) !== 0x002a) return 1;
  const ifdOffset = u32(segment, tiff + 4);
  const ifdStart = tiff + ifdOffset;
  if (ifdStart + 2 > segment.length) return 1;
  const entries = u16(segment, ifdStart);
  for (let i = 0; i < entries; i += 1) {
    const entry = ifdStart + 2 + i * 12;
    if (entry + 12 > segment.length) break;
    if (u16(segment, entry) === 0x0112) {
      const value = u16(segment, entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

function isSofMarker(marker: number): boolean {
  // SOF0..SOF15 except DHT (0xC4), JPG (0xC8), DAC (0xCC)
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

/**
 * Parses JPEG dimensions from SOF markers and applies EXIF orientation (5..8
 * swap width and height, matching FFmpeg's auto-rotation during decoding).
 */
function parseJpegSize(data: Uint8Array): PhotoSize | null {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  let offset = 2;
  let orientation = 1;
  while (offset + 1 < data.length) {
    if (data[offset] !== 0xff) return null;
    while (offset < data.length && data[offset] === 0xff) offset += 1;
    if (offset >= data.length) return null;
    const marker = data[offset++];
    // Standalone markers without length
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    // SOS or EOI: image data starts or file ended before any SOF marker
    if (marker === 0xda || marker === 0xd9) return null;
    if (offset + 2 > data.length) return null;
    const segLen = readU16BE(data, offset);
    if (segLen < 2 || offset + segLen > data.length) return null;
    if (marker === 0xe1 && orientation === 1) {
      orientation = parseExifOrientation(data.subarray(offset + 2, offset + segLen));
    } else if (isSofMarker(marker)) {
      if (segLen < 7) return null;
      const height = readU16BE(data, offset + 3);
      const width = readU16BE(data, offset + 5);
      return orientation >= 5 && orientation <= 8 ? validSize(height, width) : validSize(width, height);
    }
    offset += segLen;
  }
  return null;
}

function parsePngSize(data: Uint8Array): PhotoSize | null {
  if (data.length < 24) return null;
  // 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (
    data[0] !== 0x89 ||
    data[1] !== 0x50 ||
    data[2] !== 0x4e ||
    data[3] !== 0x47 ||
    data[4] !== 0x0d ||
    data[5] !== 0x0a ||
    data[6] !== 0x1a ||
    data[7] !== 0x0a
  ) {
    return null;
  }
  if (data[12] !== 0x49 || data[13] !== 0x48 || data[14] !== 0x44 || data[15] !== 0x52) return null;
  return validSize(readU32BE(data, 16), readU32BE(data, 20));
}

function parseWebpSize(data: Uint8Array): PhotoSize | null {
  if (data.length < 30) return null;
  // "RIFF" .... "WEBP"
  if (
    data[0] !== 0x52 ||
    data[1] !== 0x49 ||
    data[2] !== 0x46 ||
    data[3] !== 0x46 ||
    data[8] !== 0x57 ||
    data[9] !== 0x45 ||
    data[10] !== 0x42 ||
    data[11] !== 0x50
  ) {
    return null;
  }
  const chunk = String.fromCharCode(data[12], data[13], data[14], data[15]);
  if (chunk === "VP8X") {
    const width = 1 + (data[24] | (data[25] << 8) | (data[26] << 16));
    const height = 1 + (data[27] | (data[28] << 8) | (data[29] << 16));
    return validSize(width, height);
  }
  if (chunk === "VP8 ") {
    // Frame tag (3 bytes at offset 20) + start code 0x9d 0x01 0x2a at offset 23..25
    if (data[23] !== 0x9d || data[24] !== 0x01 || data[25] !== 0x2a) return null;
    const width = readU16LE(data, 26) & 0x3fff;
    const height = readU16LE(data, 28) & 0x3fff;
    return validSize(width, height);
  }
  if (chunk === "VP8L") {
    // Signature byte 0x2f at offset 20, followed by 14-bit width-1 and 14-bit height-1
    if (data[20] !== 0x2f) return null;
    const bits = readU32LE(data, 21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return validSize(width, height);
  }
  return null;
}

/** Parses width and height from JPEG, PNG, or WebP bytes without spawning `ffprobe`; null when unrecognized. */
export function parseImageSize(data: Uint8Array): PhotoSize | null {
  if (data.length < 4) return null;
  if (data[0] === 0xff && data[1] === 0xd8) return parseJpegSize(data);
  if (data[0] === 0x89 && data[1] === 0x50) return parsePngSize(data);
  if (data[0] === 0x52 && data[1] === 0x49) return parseWebpSize(data);
  return null;
}

/**
 * Fast pure-JS image dimension reader for local JPEG/PNG/WebP files. Reads at
 * most 64 KiB first (re-reading up to 512 KiB only for JPEGs with huge EXIF/ICC
 * metadata before SOF). Returns null for HEIC or unrecognized files so the
 * caller can fall back to `ffprobe`.
 */
export async function readImageSize(path: string): Promise<PhotoSize | null> {
  try {
    const file = Bun.file(path);
    const total = file.size;
    if (total < 16) return null;
    const head = await file.slice(0, Math.min(total, HEADER_SLICE_BYTES)).bytes();
    const size = parseImageSize(head);
    if (size) return size;
    // Some JPEGs carry a >64 KiB ICC/XMP profile before the SOF marker.
    if (head[0] === 0xff && head[1] === 0xd8 && total > HEADER_SLICE_BYTES && total <= 512 * 1024) {
      return parseImageSize(await file.bytes());
    }
    return null;
  } catch {
    return null;
  }
}
