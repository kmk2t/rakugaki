import { open } from "node:fs/promises";

export type ImageType = "image/png" | "image/jpeg";

export interface ImageFile {
  bytes: Uint8Array;
  type: ImageType;
  width: number;
  height: number;
}

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_SIDE = 16_384;
export const MAX_IMAGE_PIXELS = 40_000_000;

export class ImageError extends Error {}

const NOT_AN_IMAGE = "--background must be a PNG or JPEG file";
const HEAD_TO_READ_OF_A_FILE_TOO_LARGE = 1024 * 1024;
const EXIF_ORIENTATION_TAG = 0x0112;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const u16 = (b: Uint8Array, at: number, little = false): number =>
  little
    ? (b[at] as number) | ((b[at + 1] as number) << 8)
    : ((b[at] as number) << 8) | (b[at + 1] as number);

const u32 = (b: Uint8Array, at: number, little = false): number =>
  little
    ? u16(b, at + 2, true) * 0x10000 + u16(b, at, true)
    : u16(b, at) * 0x10000 + u16(b, at + 2);

function pngSize(b: Uint8Array): { width: number; height: number } | undefined {
  if (b.length < 24 || !PNG_SIGNATURE.every((v, i) => b[i] === v)) return undefined;
  if (String.fromCharCode(...b.subarray(12, 16)) !== "IHDR") return undefined;
  return { width: u32(b, 16), height: u32(b, 20) };
}

function exifOrientation(b: Uint8Array, start: number, end: number): number | undefined {
  if (end - start < 14 || String.fromCharCode(...b.subarray(start, start + 6)) !== "Exif\0\0") {
    return undefined;
  }
  const tiff = start + 6;
  const order = String.fromCharCode(b[tiff] as number, b[tiff + 1] as number);
  if (order !== "II" && order !== "MM") return undefined;
  const little = order === "II";
  if (u16(b, tiff + 2, little) !== 42) return undefined;
  const ifd = tiff + u32(b, tiff + 4, little);
  if (ifd + 2 > end) return undefined;
  const count = u16(b, ifd, little);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return undefined;
    if (u16(b, entry, little) === EXIF_ORIENTATION_TAG) return u16(b, entry + 8, little);
  }
  return undefined;
}

const isFrameHeader = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

function jpegSize(b: Uint8Array): { width: number; height: number; rotated: boolean } | undefined {
  if (b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return undefined;
  let rotated = false;
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return undefined;
    while (b[at] === 0xff) at++;
    const marker = b[at++] as number;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) return undefined;
    if (at + 2 > b.length) return undefined;
    const length = u16(b, at);
    const end = at + length;
    if (length < 2 || end > b.length) return undefined;
    if (isFrameHeader(marker)) {
      if (length < 7) return undefined;
      return { height: u16(b, at + 3), width: u16(b, at + 5), rotated };
    }
    if (marker === 0xe1) {
      const orientation = exifOrientation(b, at + 2, end);
      if (orientation !== undefined && orientation !== 1) rotated = true;
    }
    at = end;
  }
  return undefined;
}

const tooLarge = (width: number, height: number, bytes: number): ImageError =>
  new ImageError(
    `--background is too large (${width}x${height}, ${(bytes / 1024 / 1024).toFixed(1)} MB; up to ${MAX_IMAGE_SIDE} px a side, ${MAX_IMAGE_PIXELS / 1_000_000} million pixels, ${MAX_IMAGE_BYTES / 1024 / 1024} MB)`,
  );

export function inspectImage(bytes: Uint8Array, fileSize = bytes.length): Omit<ImageFile, "bytes"> {
  const png = pngSize(bytes);
  const jpeg = png ? undefined : jpegSize(bytes);
  const found = png ?? jpeg;
  if (!found || !(found.width > 0 && found.height > 0)) throw new ImageError(NOT_AN_IMAGE);
  const { width, height } = found;
  if (
    fileSize > MAX_IMAGE_BYTES ||
    width > MAX_IMAGE_SIDE ||
    height > MAX_IMAGE_SIDE ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    throw tooLarge(width, height, fileSize);
  }
  if (jpeg?.rotated) {
    throw new ImageError("--background has a rotated JPEG; save it upright as a PNG first");
  }
  return { type: png ? "image/png" : "image/jpeg", width, height };
}

export async function readImage(path: string): Promise<ImageFile> {
  let bytes: Uint8Array;
  let size: number;
  try {
    const file = await open(path, "r");
    try {
      size = (await file.stat()).size;
      if (size > MAX_IMAGE_BYTES) {
        const head = new Uint8Array(Math.min(size, HEAD_TO_READ_OF_A_FILE_TOO_LARGE));
        const { bytesRead } = await file.read(head, 0, head.length, 0);
        bytes = head.subarray(0, bytesRead);
      } else {
        bytes = await file.readFile();
      }
    } finally {
      await file.close();
    }
  } catch (e) {
    throw new ImageError(`Cannot read --background: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { bytes, ...inspectImage(bytes, size) };
}
