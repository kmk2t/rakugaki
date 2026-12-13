import { expect, it } from "vitest";
import { fileNameOf, stamp, titlePart } from "./filename.ts";
import { MAX_FILE_NAME_BYTES } from "./options.ts";

it("stamp is yyyyMMdd-HHmmss in local time", () => {
  expect(stamp(new Date(2026, 11, 5, 3, 4, 9))).toBe("20261205-030409");
});

it("the file name is the date and time, then the title", () => {
  const at = new Date(2026, 11, 13, 7, 15, 30);
  expect(fileNameOf("login", at)).toBe("20261213-071530-login");
  expect(fileNameOf(undefined, at)).toBe("20261213-071530-drawing");
});

it.each([
  ["login", "login"],
  ["Login screen", "Login-screen"],
  ["ログイン画面", "ログイン画面"],
  ["ログイン 画面、ボタン", "ログイン-画面-ボタン"],
  ["ダッシュボード・カード", "ダッシュボード-カード"],
  ["café", "café"],
  ["café", "café"],
  ["v1.2_beta", "v1.2_beta"],
  ["../../etc/passwd", "etc-passwd"],
  ["a/b\\c", "a-b-c"],
  ['a:b*c?d"e<f>g|h', "a-b-c-d-e-f-g-h"],
  ["a\u0000b\nc\u007fd", "a-b-c-d"],
  [".hidden", "hidden"],
  ["  spaced  ", "spaced"],
  ["-rf", "rf"],
  ["dots...", "dots"],
  ["login.png", "login"],
  ["login.PNG.svg", "login"],
  ["$(rm -rf ~); `x` & 'y'", "rm-rf-x-y"],
  ["Sketch the dashboard 🙂 layout!", "Sketch-the-dashboard-layout"],
  ["CON", "CON"],
])("%j becomes %j", (title, name) => {
  expect(titlePart(title)).toBe(name);
});

it.each([["///"], ["..."], ["🙂"], ["、。"], [".png"], ["-.png"]])(
  "%j has nothing left, so it is drawing",
  (title) => {
    expect(titlePart(title)).toBe("drawing");
  },
);

it("cuts a long title to the byte limit at a character boundary, without a trailing -", () => {
  const ascii = titlePart("a".repeat(300));
  expect(ascii).toBe("a".repeat(MAX_FILE_NAME_BYTES));
  const japanese = titlePart("あ".repeat(200));
  expect(Buffer.byteLength(japanese)).toBeLessThanOrEqual(MAX_FILE_NAME_BYTES);
  expect(japanese).toBe("あ".repeat(Math.floor(MAX_FILE_NAME_BYTES / 3)));
  const cutAtDash = titlePart(`${"a".repeat(MAX_FILE_NAME_BYTES - 1)} b`);
  expect(cutAtDash).toBe("a".repeat(MAX_FILE_NAME_BYTES - 1));
});
