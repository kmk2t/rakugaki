import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exifOrientation, jpegHeader, pngHeader } from "../testing/images.ts";
import { ImageError, inspectImage, MAX_IMAGE_BYTES, readImage } from "./image.ts";

const refusal = (bytes: Uint8Array, size?: number): string => {
  try {
    inspectImage(bytes, size);
  } catch (e) {
    if (e instanceof ImageError) return e.message;
    throw e;
  }
  throw new Error("accepted");
};

describe("inspectImage", () => {
  it.each([
    ["a PNG", pngHeader(1440, 900), "image/png", 1440, 900],
    ["an interlaced PNG", pngHeader(640, 480, { interlace: 1 }), "image/png", 640, 480],
    ["a 16-bit PNG", pngHeader(300, 200, { depth: 16 }), "image/png", 300, 200],
    ["a baseline JPEG", jpegHeader(1440, 900), "image/jpeg", 1440, 900],
    ["a progressive JPEG", jpegHeader(800, 1200, { sof: 0xc2 }), "image/jpeg", 800, 1200],
    [
      "an upright JPEG with Exif",
      jpegHeader(10, 20, { before: [exifOrientation(1)] }),
      "image/jpeg",
      10,
      20,
    ],
    ["a 16384 px wide PNG", pngHeader(16_384, 2000), "image/png", 16_384, 2000],
    ["a PNG of 40 million pixels", pngHeader(8000, 5000), "image/png", 8000, 5000],
  ])("reads %s", (_name, bytes, type, width, height) => {
    expect(inspectImage(bytes)).toEqual({ type, width, height });
  });

  it.each([
    ["WebP", Buffer.from("RIFF\x24\0\0\0WEBPVP8 ", "binary")],
    ["GIF", Buffer.from("GIF89a\x10\0\x10\0\0\0\0", "binary")],
    ["SVG", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ["an empty file", Buffer.alloc(0)],
    ["a cut PNG", pngHeader(10, 10).subarray(0, 20)],
    ["a PNG of width 0", pngHeader(0, 10)],
    ["a JPEG without a frame header", Buffer.from([0xff, 0xd8, 0xff, 0xd9])],
  ])("refuses %s", (_name, bytes) => {
    expect(refusal(bytes)).toBe("--background must be a PNG or JPEG file");
  });

  it.each([
    ["16385 px wide", pngHeader(16_385, 100), "16385x100, 0.0 MB"],
    ["16385 px high", pngHeader(100, 16_385), "100x16385, 0.0 MB"],
    ["over 40 million pixels", pngHeader(8001, 5000), "8001x5000, 0.0 MB"],
  ])("refuses a PNG %s", (_name, bytes, size) => {
    expect(refusal(bytes)).toBe(
      `--background is too large (${size}; up to 16384 px a side, 40 million pixels, 20 MB)`,
    );
  });

  it("refuses a file over 20 MB", () => {
    expect(refusal(pngHeader(1000, 1000), MAX_IMAGE_BYTES + 1)).toBe(
      "--background is too large (1000x1000, 20.0 MB; up to 16384 px a side, 40 million pixels, 20 MB)",
    );
  });

  it.each([
    [6, false],
    [6, true],
    [3, false],
    [8, true],
  ])("refuses a JPEG with Orientation %i (little endian: %s)", (orientation, little) => {
    const bytes = jpegHeader(1440, 900, { before: [exifOrientation(orientation, little)] });
    expect(refusal(bytes)).toBe("--background has a rotated JPEG; save it upright as a PNG first");
  });
});

describe("readImage", () => {
  it("reads the bytes and the size", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-image-"));
    const bytes = pngHeader(1440, 900);
    await writeFile(join(dir, "a.png"), bytes);
    const image = await readImage(join(dir, "a.png"));
    expect(image).toMatchObject({ type: "image/png", width: 1440, height: 900 });
    expect(Buffer.from(image.bytes).equals(bytes)).toBe(true);
  });

  it("refuses a file over 20 MB without reading all of it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-image-"));
    const file = join(dir, "big.png");
    await writeFile(file, Buffer.concat([pngHeader(4000, 3000), Buffer.alloc(MAX_IMAGE_BYTES)]));
    await expect(readImage(file)).rejects.toThrow(
      /^--background is too large \(4000x3000, 20\.0 MB;/,
    );
  });

  it("says why it cannot read a file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rakugaki-image-"));
    await expect(readImage(join(dir, "none.png"))).rejects.toThrow(
      /^Cannot read --background: .*ENOENT/,
    );
    await expect(readImage(dir)).rejects.toThrow(/^Cannot read --background: /);
  });
});
