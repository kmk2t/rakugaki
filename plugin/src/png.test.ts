import { describe, expect, it } from "vitest";
import { makePng, pngHeader } from "../testing/images.ts";
import { decodeBase64Png, MAX_PNG_BYTES, validatePng } from "./png.ts";

describe("decodeBase64Png", () => {
  it("decodes valid base64", () => {
    const png = pngHeader(10, 20);
    const decoded = decodeBase64Png(png.toString("base64"));
    expect(decoded).toBeDefined();
    expect(Buffer.from(decoded as Uint8Array).equals(png)).toBe(true);
  });

  it.each(["", "abc", "not base64!!", "AA=A", "====="])("rejects invalid base64: %j", (input) => {
    expect(decodeBase64Png(input)).toBeUndefined();
  });
});

describe("validatePng", () => {
  it("accepts a valid PNG within default bounds", () => {
    const png = makePng(1280, 960, () => [255, 255, 255, 255]);
    expect(validatePng(png)).toEqual({ ok: true, width: 1280, height: 960 });
  });

  it("accepts a PNG matching expectedSize even when larger than 4000", () => {
    expect(
      validatePng(pngHeader(5000, 300), { expectedSize: { width: 5000, height: 300 } }).ok,
    ).toBe(true);
  });

  it("accepts a PNG matching expectedSize", () => {
    const png = pngHeader(2000, 1500);
    expect(validatePng(png, { expectedSize: { width: 2000, height: 1500 } })).toEqual({
      ok: true,
      width: 2000,
      height: 1500,
    });
  });

  it("rejects non-PNG magic bytes", () => {
    expect(validatePng(Buffer.from(`not a png at all${"x".repeat(64)}`))).toEqual({
      ok: false,
      reason: "not a PNG",
    });
  });

  it("rejects truncated data", () => {
    const png = pngHeader(100, 100);
    expect(validatePng(png.subarray(0, 20))).toEqual({ ok: false, reason: "not a PNG" });
    expect(validatePng(png.subarray(0, png.length - 4)).ok).toBe(false);
  });

  it("rejects PNG missing IHDR at start", () => {
    const png = Buffer.from(pngHeader(100, 100));
    png.write("tEXt", 12, "ascii");
    expect(validatePng(png)).toEqual({ ok: false, reason: "PNG must start with IHDR" });
  });

  it("rejects zero dimensions", () => {
    expect(validatePng(pngHeader(0, 100))).toEqual({
      ok: false,
      reason: "invalid PNG dimensions",
    });
    expect(validatePng(pngHeader(100, 0))).toEqual({
      ok: false,
      reason: "invalid PNG dimensions",
    });
  });

  it.each([
    [37, 52],
    [1, 1],
    [4000, 10],
    [10, 4000],
  ])("accepts %i × %i of an infinite canvas, without expectedSize", (width, height) => {
    expect(validatePng(pngHeader(width, height))).toEqual({ ok: true, width, height });
  });

  it("rejects a side over 4000 without expectedSize", () => {
    const reason = "PNG size must be up to 4000 on each side";
    expect(validatePng(pngHeader(4001, 960))).toEqual({ ok: false, reason });
    expect(validatePng(pngHeader(1280, 4001))).toEqual({ ok: false, reason });
  });

  it("rejects dimensions exceeding global side or pixel limits", () => {
    expect(
      validatePng(pngHeader(16_385, 10), { expectedSize: { width: 16_385, height: 10 } }),
    ).toEqual({
      ok: false,
      reason: "PNG dimensions exceed limit",
    });
    expect(
      validatePng(pngHeader(8001, 5000), { expectedSize: { width: 8001, height: 5000 } }),
    ).toEqual({
      ok: false,
      reason: "PNG dimensions exceed limit",
    });
  });

  it("rejects dimensions that do not match expectedSize", () => {
    expect(validatePng(pngHeader(300, 200), { expectedSize: { width: 300, height: 201 } })).toEqual(
      {
        ok: false,
        reason: "PNG size must be 300x201",
      },
    );
  });

  it("rejects PNG exceeding maxBytes", () => {
    const png = pngHeader(100, 100);
    expect(validatePng(png, { maxBytes: png.length - 1 })).toEqual({
      ok: false,
      reason: "PNG is too large",
    });
    expect(MAX_PNG_BYTES).toBeGreaterThanOrEqual(20 * 1024 * 1024);
  });

  it("rejects PNG with trailing data after IEND", () => {
    const png = Buffer.concat([pngHeader(100, 100), Buffer.from("extra")]);
    expect(validatePng(png)).toEqual({ ok: false, reason: "trailing data after IEND" });
  });

  it("rejects PNG without IDAT", () => {
    const header = pngHeader(100, 100);
    const signatureAndIhdrBytes = 8 + 25;
    const iendChunkBytes = 12;
    const noIdat = Buffer.concat([
      header.subarray(0, signatureAndIhdrBytes),
      header.subarray(header.length - iendChunkBytes),
    ]);
    expect(validatePng(noIdat)).toEqual({ ok: false, reason: "PNG has no IDAT" });
  });
});
