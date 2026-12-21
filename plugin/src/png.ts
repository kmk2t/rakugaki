import { MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE } from "./image.ts";
import { MAX_INFINITE_PNG_SIDE } from "./paper.ts";

export const MAX_PNG_BYTES = 25 * 1024 * 1024;

export type PngCheck = { ok: true; width: number; height: number } | { ok: false; reason: string };

export interface ValidatePngOptions {
  /** The size of a paper. Without it (an infinite canvas), each side is up to MAX_INFINITE_PNG_SIDE */
  expectedSize?: { width: number; height: number };
  maxBytes?: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MIN_PNG_BYTES = 8 + 25 + 12;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const u32 = (b: Uint8Array, at: number): number =>
  (((b[at] as number) << 24) |
    ((b[at + 1] as number) << 16) |
    ((b[at + 2] as number) << 8) |
    (b[at + 3] as number)) >>>
  0;

const isChunkType = (b: Uint8Array, at: number): boolean => {
  for (let i = 0; i < 4; i++) {
    const c = b[at + i] as number;
    if (!((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a))) return false;
  }
  return true;
};

export function decodeBase64Png(value: string): Uint8Array | undefined {
  if (value.length === 0 || value.length % 4 !== 0 || !BASE64_RE.test(value)) return undefined;
  return new Uint8Array(Buffer.from(value, "base64"));
}

export function validatePng(bytes: Uint8Array, options: ValidatePngOptions = {}): PngCheck {
  const fail = (reason: string): PngCheck => ({ ok: false, reason });
  const maxBytes = options.maxBytes ?? MAX_PNG_BYTES;

  if (bytes.length > maxBytes) return fail("PNG is too large");
  if (bytes.length < MIN_PNG_BYTES || !PNG_SIGNATURE.every((v, i) => bytes[i] === v)) {
    return fail("not a PNG");
  }
  if (u32(bytes, 8) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") {
    return fail("PNG must start with IHDR");
  }

  const width = u32(bytes, 16);
  const height = u32(bytes, 20);
  if (!(width > 0 && height > 0) || width > 0x7fffffff || height > 0x7fffffff) {
    return fail("invalid PNG dimensions");
  }
  if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
    return fail("PNG dimensions exceed limit");
  }
  if (options.expectedSize) {
    const { width: ew, height: eh } = options.expectedSize;
    if (width !== ew || height !== eh) {
      return fail(`PNG size must be ${ew}x${eh}`);
    }
  } else if (width > MAX_INFINITE_PNG_SIDE || height > MAX_INFINITE_PNG_SIDE) {
    return fail(`PNG size must be up to ${MAX_INFINITE_PNG_SIDE} on each side`);
  }

  let offset = 8;
  let hasIdat = false;
  let sawIend = false;
  while (offset < bytes.length) {
    if (sawIend) return fail("trailing data after IEND");
    if (offset + 12 > bytes.length) return fail("truncated PNG chunk");
    const length = u32(bytes, offset);
    if (length > 0x7fffffff) return fail("invalid PNG chunk length");
    if (!isChunkType(bytes, offset + 4)) return fail("invalid PNG chunk type");
    const end = offset + 12 + length;
    if (end > bytes.length) return fail("truncated PNG chunk data");
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (type === "IDAT") hasIdat = true;
    else if (type === "IEND") {
      if (length !== 0) return fail("invalid IEND chunk");
      sawIend = true;
    }
    offset = end;
  }
  if (!hasIdat) return fail("PNG has no IDAT");
  if (!sawIend) return fail("PNG has no IEND");

  return { ok: true, width, height };
}
