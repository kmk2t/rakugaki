#!/usr/bin/env node
import { spawn } from "node:child_process";
import { lstat, mkdir, open, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
const DEFAULT_NAME = "drawing";
const MAX_SIZE = 4e3;
const MAX_TIMEOUT_SEC = 86400;
const flagsOf = ({ names, value }) => value === void 0 ? names.join(", ") : `${names.join(", ")} ${value}`;
const OPTIONS = [
	{
		names: ["--title"],
		value: "<text>",
		helpLines: [`One line at the top of the page, such as what to draw (up to 200 characters).`, `It also names the files: <yyyyMMdd-HHmmss>-<title>.png (${DEFAULT_NAME} without it)`],
		readme: {
			en: `One line at the top of the page, such as what to draw (up to 200 characters). It also names the files: \`--title login\` writes \`<yyyyMMdd-HHmmss>-login.png\` (\`…-${DEFAULT_NAME}.png\` without it).`,
			ja: `描画ページの上に出す 1 行（描いてほしいものなど。200 文字まで）。ファイル名にもなる: \`--title login\` は \`<yyyyMMdd-HHmmss>-login.png\` を書く（渡さないと \`…-${DEFAULT_NAME}.png\`）。`
		}
	},
	{
		names: ["--background"],
		value: "<file>",
		helpLines: ["PNG or JPEG: the picture to draw on. The drawing gets its size;", "png= has the picture under the marks"],
		readme: {
			en: "A PNG or JPEG to draw on, such as a screenshot. The drawing gets its size, and `png=` has the picture under the marks. Not with `--size` (exit code 2).",
			ja: "描く下地にする PNG か JPEG（スクショなど）。絵は画像の大きさになり、`png=` は画像に書き込みを重ねたもの。`--size` とは使えない（終了コード 2）。"
		}
	},
	{
		names: ["--size"],
		value: "<WxH>",
		helpLines: [
			`Size of the drawing, such as 1280x960, from 100 to ${MAX_SIZE} on each side`,
			"(not with --background). Without it, the paper starts at 1280x960, and the person",
			"can swap its sides or type another size on the page; png= has the size chosen.",
			"A size bigger than 1280x960 (960x1280 when it is taller than wide)",
			"is not shrunk to fit: it scrolls, up and down and sideways."
		],
		readme: {
			en: `Fixes the size: 100–${MAX_SIZE} per side, such as \`1280x960\`. Otherwise the person can change it on the page. Lines and erasers scale to it. Above 1280x960 (960x1280 if taller), the page scrolls both ways.`,
			ja: `絵の大きさを固定する。\`1280x960\` のように指定し、各辺 100〜${MAX_SIZE}。指定しないと紙は 1280x960 で始まり、描く人が画面で変えられる。線と消しゴムはこの大きさに合わせて拡大縮小される（上限は基準の紙の大きさ）。1280x960（縦長なら 960x1280）より大きいと、縮めずに縦横にスクロールする。`
		}
	},
	{
		names: ["--format"],
		value: "<f>",
		helpLines: ["png (default), svg or both: which files to write"],
		readme: {
			en: "`png` (the default), `svg` or `both`: which files to write. Standard output lists the files that were written.",
			ja: "`png`（既定）、`svg`、`both`: 書くファイル。標準出力には、書いたファイルが並ぶ。"
		}
	},
	{
		names: ["-o", "--out"],
		value: "<folder>",
		helpLines: ["The folder to write to (default: the current folder). It is made if missing.", "A file of the same name is never replaced: -2, -3, ... is added instead"],
		readme: {
			en: "The folder to write to (default: the folder you run the command in), made if missing. The name comes from `--title`; a file of the same name is never replaced (`-2`, `-3`, ... is added).",
			ja: "ファイルを書き出すフォルダ（既定: コマンドを実行したフォルダ）。無ければ作る。ファイル名は `--title` から作り、同じ名前のファイルは上書きしない（`-2`、`-3`… を付ける）。"
		}
	},
	{
		names: ["--open"],
		helpLines: ["Open the URL in this computer's default browser"],
		readme: {
			en: "Open the page in this computer's default browser.",
			ja: "この PC の既定のブラウザでページを開く。"
		}
	},
	{
		names: ["--port"],
		value: "<n>",
		helpLines: ["Port (default: a free port)"],
		readme: {
			en: "The port to listen on (default: any free port).",
			ja: "待ち受けるポート（既定: 空いているポート）。"
		}
	},
	{
		names: ["--timeout"],
		value: "<sec>",
		helpLines: [`How long to wait (default 600, max ${MAX_TIMEOUT_SEC}). Exit code 124 when it runs out`],
		readme: {
			en: `How long to wait for the drawing (default 600, maximum ${MAX_TIMEOUT_SEC}). Exits with code 124 when time runs out.`,
			ja: `絵を待つ時間（既定 600、最大 ${MAX_TIMEOUT_SEC}）。時間切れは終了コード 124。`
		}
	},
	{
		names: ["-h", "--help"],
		helpLines: ["Show this help"],
		readme: {
			en: "Show the help.",
			ja: "ヘルプを出す。"
		}
	}
];
const EXIT_CODES = [
	{
		code: 0,
		help: "received",
		readme: {
			en: "A drawing was received.",
			ja: "絵を受け取った。"
		}
	},
	{
		code: 1,
		help: "failed (port in use, cannot write, invalid SVG, ...)",
		readme: {
			en: "Failed (port in use, cannot write, invalid SVG, ...).",
			ja: "失敗（ポートが使えない・書き込めない・SVG が不正など）。"
		}
	},
	{
		code: 2,
		help: "bad arguments",
		readme: {
			en: "Bad arguments.",
			ja: "引数の誤り。"
		}
	},
	{
		code: 3,
		help: "the user pressed Cancel",
		readme: {
			en: "The user pressed **Cancel**.",
			ja: "ユーザーが **Cancel** を押した。"
		}
	},
	{
		code: 124,
		help: "timed out",
		readme: {
			en: "Timed out; nothing was saved.",
			ja: "時間切れ。何も保存していない。"
		}
	},
	{
		code: 130,
		help: "interrupted (SIGINT, SIGTERM)",
		readme: {
			en: "Interrupted (SIGINT or SIGTERM).",
			ja: "中断（SIGINT・SIGTERM）。"
		}
	}
];
const INTRO = `  Asks a person for a drawing. Prints a URL to stderr, waits until they draw and press Done,
  then writes the drawing (<yyyyMMdd-HHmmss>-<title>.png in the current folder by default) and
  prints png=, svg= and strokes= to stdout
  (only the files that were written, and strokes=).

  The URL works on this computer and on a phone on the same network: rakugaki always listens on
  the local network (on 127.0.0.1 only when it finds no network address). It is not encrypted, and
  anyone on the same network who knows the URL can open it until the drawing is sent.`;
const FLAGS_WIDTH = 15;
const TEXT_INDENT = " ".repeat(19);
function optionLines(option) {
	const flags = flagsOf(option);
	const [first = "", ...rest] = option.helpLines;
	return [...flags.length > FLAGS_WIDTH ? [`  ${flags}`, `${TEXT_INDENT}${first}`] : [`  ${flags.padEnd(FLAGS_WIDTH)}  ${first}`], ...rest.map((line) => `${TEXT_INDENT}${line}`)];
}
const USAGE = `Usage: rakugaki [options]

${INTRO}

${OPTIONS.flatMap(optionLines).join("\n")}

Exit codes:
${EXIT_CODES.map(({ code, help }) => `  ${String(code).padEnd(5)}${help}`).join("\n")}
`;
// src/args.ts
const FORMATS = [
	"png",
	"svg",
	"both"
];
const isFormat = (value) => value !== void 0 && FORMATS.includes(value);
const TITLE_INSTEAD = "use --title <text>, which is shown at the top of the page and names the file (for example --title login writes <yyyyMMdd-HHmmss>-login.png)";
const REMOVED = {
	"--lan": "--lan was removed: rakugaki always listens on the local network and prints one url= that this computer and a phone can open. Drop --lan",
	"--host": "--host was removed: rakugaki prints the first local network address it finds in url=. Drop --host",
	"--description": `--description was removed: ${TITLE_INSTEAD}`,
	"--message": `--message was removed: ${TITLE_INSTEAD}`,
	"--name": `--name was removed: ${TITLE_INSTEAD}`,
	"--save": "--save was removed: use -o <folder> for the folder and --title <text> for the file name (for example --save ./out/login is now -o ./out --title login)",
	"--image": "--image was removed: use --background <file>, which does the same (for example --background shot.png)",
	"--colors": "--colors was removed: the page always offers black, red, blue and green. Drop --colors"
};
const CONTROL = /[\u0000-\u001f\u007f]/;
function outFolderProblem(folder) {
	if (folder.trim() === "") return "needs a folder";
	if (CONTROL.test(folder)) return "must not have a control character";
	if (/\.(png|svg)$/i.test(folder)) return "takes a folder, not a file: the file name comes from --title (for example -o ./out --title login)";
}
function parseArgs(argv) {
	const options = {
		timeoutSec: 600,
		out: void 0,
		format: "png",
		size: void 0,
		open: false,
		title: void 0,
		background: void 0,
		port: 0,
		help: false
	};
	const args = [...argv];
	while (args.length > 0) {
		const arg = args.shift();
		switch (arg) {
			case "-h":
			case "--help":
				options.help = true;
				break;
			case "--open":
				options.open = true;
				break;
			case "--title": {
				const value = args.shift();
				if (value === void 0 || value.trim() === "") return {
					ok: false,
					message: "--title needs some text"
				};
				if ([...value].length > 200) return {
					ok: false,
					message: `--title must be 200 characters or fewer`
				};
				options.title = value;
				break;
			}
			case "-o":
			case "--out": {
				const value = args.shift();
				const problem = value === void 0 ? "needs a folder" : outFolderProblem(value);
				if (problem !== void 0) return {
					ok: false,
					message: `${arg} ${problem}`
				};
				options.out = value;
				break;
			}
			case "--format": {
				const value = args.shift();
				if (!isFormat(value)) return {
					ok: false,
					message: "--format must be png, svg or both"
				};
				options.format = value;
				break;
			}
			case "--size": {
				const value = args.shift();
				const m = value === void 0 ? null : /^(\d+)x(\d+)$/.exec(value);
				const width = Number(m?.[1]);
				const height = Number(m?.[2]);
				if (!m || !(width >= 100 && width <= 4e3 && height >= 100 && height <= 4e3)) return {
					ok: false,
					message: `--size must be <width>x<height>, such as 1280x960, with each from 100 to ${MAX_SIZE}`
				};
				options.size = {
					width,
					height
				};
				break;
			}
			case "--port": {
				const value = args.shift();
				const n = value === void 0 || !/^\d+$/.test(value) ? NaN : Number(value);
				if (!(n >= 1 && n <= 65535)) return {
					ok: false,
					message: "--port must be between 1 and 65535"
				};
				options.port = n;
				break;
			}
			case "--timeout": {
				const value = args.shift();
				if (value === void 0 || !/^\d+(\.\d+)?$/.test(value)) return {
					ok: false,
					message: "--timeout needs a number of seconds"
				};
				const n = Number(value);
				if (!(n >= 1 && n <= 86400)) return {
					ok: false,
					message: `--timeout must be between 1 and ${MAX_TIMEOUT_SEC}`
				};
				options.timeoutSec = n;
				break;
			}
			case "--background": {
				const value = args.shift();
				if (!value) return {
					ok: false,
					message: "--background needs a file"
				};
				options.background = value;
				break;
			}
			default: {
				const removed = Object.hasOwn(REMOVED, arg) ? REMOVED[arg] : void 0;
				if (removed !== void 0) return {
					ok: false,
					message: removed
				};
				return {
					ok: false,
					message: arg.startsWith("-") ? `Unknown option: ${arg}` : `Unexpected argument: ${arg}`
				};
			}
		}
	}
	if (options.background !== void 0 && options.size !== void 0) return {
		ok: false,
		message: "--size and --background cannot be used together: the drawing gets the picture's size"
	};
	return {
		ok: true,
		options
	};
}
// src/filename.ts
const encoder = new TextEncoder();
const pad = (n) => String(n).padStart(2, "0");
/** yyyyMMdd-HHmmss in local time */
function stamp(d) {
	return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}
function cutToBytes(text, max) {
	let out = "";
	let bytes = 0;
	for (const char of text) {
		bytes += encoder.encode(char).length;
		if (bytes > max) break;
		out += char;
	}
	return out;
}
const trimEnds = (name) => name.replace(/^[-.]+|[-.]+$/g, "");
/**
* The part of the file name that comes from the title. Letters and numbers of any script (so Japanese stays as it
* is), "-", "_" and "." are kept; every other character (spaces, "/", "\", control characters, the characters
* Windows does not allow, other punctuation and symbols) becomes "-". Runs of "-" become one, a trailing .png or
* .svg is dropped, "-" and "." are trimmed from both ends, and it is cut to MAX_FILE_NAME_BYTES bytes of UTF-8.
* Nothing left (or no title) is DEFAULT_NAME.
*/
function titlePart(title) {
	if (title === void 0) return DEFAULT_NAME;
	let name = title.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}_.-]+/gu, "-").replace(/-{2,}/g, "-").replace(/[-.]+$/, "");
	while (/\.(png|svg)$/i.test(name)) name = name.slice(0, -4).replace(/[-.]+$/, "");
	name = trimEnds(cutToBytes(trimEnds(name), 120));
	return name === "" ? DEFAULT_NAME : name;
}
/** <yyyyMMdd-HHmmss>-<title part>, without the extension */
const fileNameOf = (title, at) => `${stamp(at)}-${titlePart(title)}`;
// src/image.ts
const MAX_IMAGE_BYTES = 20971520;
const MAX_IMAGE_SIDE = 16384;
const MAX_IMAGE_PIXELS = 4e7;
var ImageError = class extends Error {};
const NOT_AN_IMAGE = "--background must be a PNG or JPEG file";
const HEAD_TO_READ_OF_A_FILE_TOO_LARGE = 1048576;
const EXIF_ORIENTATION_TAG = 274;
const PNG_SIGNATURE$1 = [
	137,
	80,
	78,
	71,
	13,
	10,
	26,
	10
];
const u16 = (b, at, little = false) => little ? b[at] | b[at + 1] << 8 : b[at] << 8 | b[at + 1];
const u32$1 = (b, at, little = false) => little ? u16(b, at + 2, true) * 65536 + u16(b, at, true) : u16(b, at) * 65536 + u16(b, at + 2);
function pngSize(b) {
	if (b.length < 24 || !PNG_SIGNATURE$1.every((v, i) => b[i] === v)) return void 0;
	if (String.fromCharCode(...b.subarray(12, 16)) !== "IHDR") return void 0;
	return {
		width: u32$1(b, 16),
		height: u32$1(b, 20)
	};
}
function exifOrientation(b, start, end) {
	if (end - start < 14 || String.fromCharCode(...b.subarray(start, start + 6)) !== "Exif\0\0") return;
	const tiff = start + 6;
	const order = String.fromCharCode(b[tiff], b[tiff + 1]);
	if (order !== "II" && order !== "MM") return void 0;
	const little = order === "II";
	if (u16(b, tiff + 2, little) !== 42) return void 0;
	const ifd = tiff + u32$1(b, tiff + 4, little);
	if (ifd + 2 > end) return void 0;
	const count = u16(b, ifd, little);
	for (let i = 0; i < count; i++) {
		const entry = ifd + 2 + i * 12;
		if (entry + 12 > end) return void 0;
		if (u16(b, entry, little) === EXIF_ORIENTATION_TAG) return u16(b, entry + 8, little);
	}
}
const isFrameHeader = (marker) => marker >= 192 && marker <= 207 && marker !== 196 && marker !== 200 && marker !== 204;
function jpegSize(b) {
	if (b[0] !== 255 || b[1] !== 216 || b[2] !== 255) return void 0;
	let rotated = false;
	let at = 2;
	while (at + 4 <= b.length) {
		if (b[at] !== 255) return void 0;
		while (b[at] === 255) at++;
		const marker = b[at++];
		if (marker === 1 || marker >= 208 && marker <= 215) continue;
		if (marker === 217 || marker === 218) return void 0;
		if (at + 2 > b.length) return void 0;
		const length = u16(b, at);
		const end = at + length;
		if (length < 2 || end > b.length) return void 0;
		if (isFrameHeader(marker)) {
			if (length < 7) return void 0;
			return {
				height: u16(b, at + 3),
				width: u16(b, at + 5),
				rotated
			};
		}
		if (marker === 225) {
			const orientation = exifOrientation(b, at + 2, end);
			if (orientation !== void 0 && orientation !== 1) rotated = true;
		}
		at = end;
	}
}
const tooLarge = (width, height, bytes) => new ImageError(`--background is too large (${width}x${height}, ${(bytes / 1024 / 1024).toFixed(1)} MB; up to ${MAX_IMAGE_SIDE} px a side, ${MAX_IMAGE_PIXELS / 1e6} million pixels, ${MAX_IMAGE_BYTES / 1024 / 1024} MB)`);
function inspectImage(bytes, fileSize = bytes.length) {
	const png = pngSize(bytes);
	const jpeg = png ? void 0 : jpegSize(bytes);
	const found = png ?? jpeg;
	if (!found || !(found.width > 0 && found.height > 0)) throw new ImageError(NOT_AN_IMAGE);
	const { width, height } = found;
	if (fileSize > 20971520 || width > 16384 || height > 16384 || width * height > 4e7) throw tooLarge(width, height, fileSize);
	if (jpeg?.rotated) throw new ImageError("--background has a rotated JPEG; save it upright as a PNG first");
	return {
		type: png ? "image/png" : "image/jpeg",
		width,
		height
	};
}
async function readImage(path) {
	let bytes;
	let size;
	try {
		const file = await open(path, "r");
		try {
			size = (await file.stat()).size;
			if (size > 20971520) {
				const head = new Uint8Array(Math.min(size, HEAD_TO_READ_OF_A_FILE_TOO_LARGE));
				const { bytesRead } = await file.read(head, 0, head.length, 0);
				bytes = head.subarray(0, bytesRead);
			} else bytes = await file.readFile();
		} finally {
			await file.close();
		}
	} catch (e) {
		throw new ImageError(`Cannot read --background: ${e instanceof Error ? e.message : String(e)}`);
	}
	return {
		bytes,
		...inspectImage(bytes, size)
	};
}
// src/svg.ts
const MAX_WIDTH = 1280;
const SVG_SIZE_ERROR = `size must be from 100 to ${MAX_SIZE} on each side`;
const NUM = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?`;
const NUM_RE = new RegExp(`^${NUM}$`);
const COLOR_RE = /^(?:none|#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|[a-zA-Z]{3,20}|(?:rgb|rgba|hsl|hsla)\([0-9a-zA-Z.,%\s/+-]{1,60}\))$/;
const PATH_DATA_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-., \t\r\n]*$/;
const MATRIX_RE = new RegExp(`^matrix\\(\\s*${NUM}(?:[\\s,]+${NUM}){5}\\s*\\)$`);
const DASH_RE = new RegExp(`^${NUM}(?:[\\s,]+${NUM})*$`);
const VIEWBOX_RE = new RegExp(`^\\s*(${NUM})[\\s,]+(${NUM})[\\s,]+(${NUM})[\\s,]+(${NUM})\\s*$`);
const num = (v) => NUM_RE.test(v);
const color = (v) => COLOR_RE.test(v) && !/url/i.test(v);
const oneOf = (...values) => (v) => values.includes(v);
const SVG_ATTRS = {
	xmlns: oneOf("http://www.w3.org/2000/svg"),
	width: num,
	height: num,
	viewBox: (v) => VIEWBOX_RE.test(v)
};
const ELEMENTS = {
	rect: {
		x: num,
		y: num,
		width: num,
		height: num,
		fill: color
	},
	path: {
		d: (v) => PATH_DATA_RE.test(v),
		transform: (v) => MATRIX_RE.test(v),
		fill: color,
		"fill-rule": oneOf("nonzero", "evenodd"),
		"fill-opacity": num,
		stroke: color,
		"stroke-width": num,
		"stroke-linecap": oneOf("butt", "round", "square"),
		"stroke-linejoin": oneOf("miter", "round", "bevel"),
		"stroke-miterlimit": num,
		"stroke-dasharray": (v) => DASH_RE.test(v),
		"stroke-dashoffset": num,
		"stroke-opacity": num
	}
};
const ATTR_RE = /\s+([A-Za-z][A-Za-z0-9:-]*)="([^"<>&]*)"/y;
const TAG_NAME_RE = /<([A-Za-z][A-Za-z0-9]*)/y;
const CLOSE_RE = /\s*(\/?)>/y;
function readTag(s, at) {
	TAG_NAME_RE.lastIndex = at;
	const m = TAG_NAME_RE.exec(s);
	if (!m) return `unexpected content at ${at}`;
	const name = m[1];
	const attrs = /* @__PURE__ */ new Map();
	let pos = TAG_NAME_RE.lastIndex;
	for (;;) {
		ATTR_RE.lastIndex = pos;
		const a = ATTR_RE.exec(s);
		if (!a) break;
		const key = a[1];
		if (attrs.has(key)) return `duplicate attribute ${key} on <${name}>`;
		attrs.set(key, a[2]);
		pos = ATTR_RE.lastIndex;
	}
	CLOSE_RE.lastIndex = pos;
	const c = CLOSE_RE.exec(s);
	if (!c) return `malformed <${name}> tag`;
	return {
		name,
		attrs,
		selfClosing: c[1] === "/",
		end: CLOSE_RE.lastIndex
	};
}
function checkAttrs(tag, allowed) {
	for (const [key, value] of tag.attrs) {
		const rule = Object.hasOwn(allowed, key) ? allowed[key] : void 0;
		if (!rule) return `attribute ${key} is not allowed on <${tag.name}>`;
		if (!rule(value)) return `invalid value for ${key} on <${tag.name}>`;
	}
}
function validateSvg(svg, requiredSize) {
	const fail = (reason) => ({
		ok: false,
		reason
	});
	const root = readTag(svg, 0);
	if (typeof root === "string") return fail(root);
	if (root.name !== "svg" || root.selfClosing) return fail("root element must be <svg>");
	const bad = checkAttrs(root, SVG_ATTRS);
	if (bad) return fail(bad);
	const width = Number(root.attrs.get("width"));
	const height = Number(root.attrs.get("height"));
	if (!(width > 0 && height > 0)) return fail("width and height are required");
	const size = requiredSize ?? paperSize(width, height);
	if (!size) return fail(SVG_SIZE_ERROR);
	const box = VIEWBOX_RE.exec(root.attrs.get("viewBox") ?? "")?.slice(1).map(Number);
	const expected = [
		0,
		0,
		size.width,
		size.height
	];
	if (width !== size.width || height !== size.height || !box || box.some((v, i) => v !== expected[i])) return fail(`size must be ${size.width}x${size.height} with viewBox="0 0 ${size.width} ${size.height}"`);
	let pos = root.end;
	let strokes = 0;
	for (;;) {
		while (/\s/.test(svg[pos] ?? "")) pos++;
		if (svg.startsWith("</svg>", pos)) {
			pos += 6;
			break;
		}
		const tag = readTag(svg, pos);
		if (typeof tag === "string") return fail(tag);
		const allowed = Object.hasOwn(ELEMENTS, tag.name) ? ELEMENTS[tag.name] : void 0;
		if (!allowed) return fail(`element <${tag.name}> is not allowed`);
		if (!tag.selfClosing) return fail(`<${tag.name}> must be self-closing`);
		const problem = checkAttrs(tag, allowed);
		if (problem) return fail(problem);
		if (tag.name === "path") {
			if (!tag.attrs.has("d")) return fail("<path> needs d");
			strokes++;
		}
		pos = tag.end;
	}
	if (svg.slice(pos).trim() !== "") return fail("content after </svg>");
	return {
		ok: true,
		strokes
	};
}
function svgSize(svg) {
	const root = readTag(svg, 0);
	if (typeof root === "string" || root.name !== "svg") return void 0;
	return paperSize(Number(root.attrs.get("width")), Number(root.attrs.get("height")));
}
function paperSize(width, height) {
	if ([width, height].every((n) => Number.isInteger(n) && n >= 100 && n <= 4e3)) return {
		width,
		height
	};
}
// src/png.ts
const MAX_PNG_BYTES = 26214400;
const PNG_SIGNATURE = [
	137,
	80,
	78,
	71,
	13,
	10,
	26,
	10
];
const MIN_PNG_BYTES = 45;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const u32 = (b, at) => (b[at] << 24 | b[at + 1] << 16 | b[at + 2] << 8 | b[at + 3]) >>> 0;
const isChunkType = (b, at) => {
	for (let i = 0; i < 4; i++) {
		const c = b[at + i];
		if (!(c >= 65 && c <= 90 || c >= 97 && c <= 122)) return false;
	}
	return true;
};
function decodeBase64Png(value) {
	if (value.length === 0 || value.length % 4 !== 0 || !BASE64_RE.test(value)) return void 0;
	return new Uint8Array(Buffer.from(value, "base64"));
}
function validatePng(bytes, options = {}) {
	const fail = (reason) => ({
		ok: false,
		reason
	});
	const maxBytes = options.maxBytes ?? 26214400;
	if (bytes.length > maxBytes) return fail("PNG is too large");
	if (bytes.length < MIN_PNG_BYTES || !PNG_SIGNATURE.every((v, i) => bytes[i] === v)) return fail("not a PNG");
	if (u32(bytes, 8) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return fail("PNG must start with IHDR");
	const width = u32(bytes, 16);
	const height = u32(bytes, 20);
	if (!(width > 0 && height > 0) || width > 0x7fffffff || height > 0x7fffffff) return fail("invalid PNG dimensions");
	if (width > 16384 || height > 16384 || width * height > 4e7) return fail("PNG dimensions exceed limit");
	if (options.expectedSize) {
		const { width: ew, height: eh } = options.expectedSize;
		if (width !== ew || height !== eh) return fail(`PNG size must be ${ew}x${eh}`);
	} else if (width > 1280 || height > 960) return fail(`PNG size must be within ${MAX_WIDTH}x960`);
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
	return {
		ok: true,
		width,
		height
	};
}
// src/handler.ts
const MAX_BODY_BYTES = 5242880;
const MAX_IMAGE_BODY_BYTES = Math.ceil(MAX_PNG_BYTES * 4 / 3) + MAX_BODY_BYTES;
function newToken() {
	return randomBytes(16).toString("base64url");
}
function tokenMatches(actual, expected) {
	const a = Buffer.from(actual ?? "");
	const b = Buffer.from(expected);
	const sameLength = a.length === b.length;
	const equal = timingSafeEqual(sameLength ? a : b, b);
	return sameLength && equal;
}
const NO_STORE = {
	"cache-control": "no-store",
	"x-content-type-options": "nosniff"
};
const text = (status, body = "") => ({
	status,
	headers: {
		...NO_STORE,
		"content-type": "text/plain; charset=utf-8"
	},
	body
});
const json = (body) => ({
	status: 200,
	headers: {
		...NO_STORE,
		"content-type": "application/json"
	},
	body: JSON.stringify(body)
});
function createHandler(options) {
	let accepted = false;
	const fixedSize = options.image ?? options.size;
	const maxBodyBytes = options.image ? MAX_IMAGE_BODY_BYTES : MAX_BODY_BYTES;
	const requirePng = options.requirePng ?? true;
	return { async handle(req) {
		const host = (req.headers.host ?? "").toLowerCase();
		if (!options.allowedHosts.includes(host)) return text(403, "host");
		let url;
		try {
			url = new URL(req.url, `http://${host}`);
		} catch {
			return text(404);
		}
		const tokenOk = tokenMatches(url.searchParams.get("t"), options.token);
		if (req.method === "GET") {
			if (!tokenOk) return text(404);
			if (url.pathname === "/") return {
				status: 200,
				headers: {
					...NO_STORE,
					"content-type": "text/html; charset=utf-8",
					"referrer-policy": "no-referrer",
					"content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'"
				},
				body: options.html
			};
			if (url.pathname === "/config") {
				const onThisPc = /^(localhost|127\.0\.0\.1):\d+$/.test(host);
				const { image } = options;
				return json({
					width: fixedSize?.width ?? 1280,
					height: fixedSize?.height ?? 960,
					...!fixedSize ? { size: {
						min: 100,
						max: MAX_SIZE
					} } : {},
					...image ? { image: {
						width: image.width,
						height: image.height,
						type: image.type
					} } : {},
					...options.message !== void 0 ? { message: options.message } : {},
					...options.timeLeftMs ? { timeLeftMs: Math.max(0, options.timeLeftMs()) } : {},
					...options.lanUrl !== void 0 && onThisPc ? { lanUrl: options.lanUrl } : {}
				});
			}
			if (url.pathname === "/image" && options.image) return {
				status: 200,
				headers: {
					...NO_STORE,
					"content-type": options.image.type
				},
				body: options.image.bytes
			};
			return text(404);
		}
		if (req.method !== "POST" || url.pathname !== "/done" && url.pathname !== "/cancel") return text(404);
		const origin = req.headers.origin;
		if (origin !== void 0 && origin.toLowerCase() !== `http://${host}`) return text(403, "origin");
		if (!tokenOk) return text(403, "token");
		if (accepted) return text(409, "already");
		if (url.pathname === "/cancel") {
			accepted = true;
			options.cancel();
			return json({ ok: true });
		}
		if (req.body.length > maxBodyBytes) return text(413, "too large");
		let svg;
		let png;
		try {
			const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(req.body));
			if (typeof parsed === "object" && parsed !== null) {
				svg = "svg" in parsed ? parsed.svg : void 0;
				png = "png" in parsed ? parsed.png : void 0;
			}
		} catch {
			return text(400, "json");
		}
		if (typeof svg !== "string") return text(400, "svg is required");
		const expectedSize = fixedSize ?? svgSize(svg);
		if (!expectedSize) return text(400, SVG_SIZE_ERROR);
		const checked = validateSvg(svg, expectedSize);
		if (!checked.ok) return text(400, checked.reason);
		let pngBytes;
		if (png === void 0) {
			if (requirePng) return text(400, "png is required");
		} else {
			if (typeof png !== "string") return text(400, "png must be a base64 string");
			pngBytes = decodeBase64Png(png);
			if (!pngBytes) return text(400, "invalid base64 png");
			const checkedPng = validatePng(pngBytes, {
				expectedSize,
				maxBytes: options.image ? MAX_PNG_BYTES : MAX_BODY_BYTES
			});
			if (!checkedPng.ok) return text(400, checkedPng.reason);
		}
		accepted = true;
		try {
			await options.accept(svg, checked.strokes, pngBytes);
		} catch {
			return text(500, "save failed");
		}
		return json({ ok: true });
	} };
}
// src/http.ts
var TooLarge = class extends Error {};
function readBody(req, maxBodyBytes) {
	return new Promise((resolve, reject) => {
		const declared = Number(req.headers["content-length"]);
		if (Number.isFinite(declared) && declared > maxBodyBytes) {
			reject(new TooLarge());
			return;
		}
		const chunks = [];
		let size = 0;
		req.on("data", (chunk) => {
			size += chunk.length;
			if (size > maxBodyBytes) reject(new TooLarge());
			else chunks.push(chunk);
		});
		req.on("end", () => resolve(Buffer.concat(chunks)));
		req.on("error", reject);
	});
}
/** `makeHandler` gets the real port (needed for the Host check). Resolves once listening. */
async function startServer(listen, makeHandler) {
	const maxBodyBytes = listen.maxBodyBytes ?? 5242880;
	let handler;
	const server = createServer((req, res) => {
		(async () => {
			try {
				if (!handler) throw new Error("not ready");
				const headers = {};
				for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(",") : v;
				const body = req.method === "POST" ? await readBody(req, maxBodyBytes) : /* @__PURE__ */ new Uint8Array();
				const out = await handler.handle({
					method: req.method ?? "GET",
					url: req.url ?? "/",
					headers,
					body
				});
				res.writeHead(out.status, out.headers).end(out.body);
			} catch (e) {
				if (e instanceof TooLarge) {
					res.writeHead(413, { "content-type": "text/plain" });
					res.end("too large");
					req.resume();
					setTimeout(() => req.destroy(), 2e3).unref();
				} else res.writeHead(400).end();
			}
		})();
	});
	await new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(listen.port, listen.bind, () => {
			server.off("error", reject);
			resolve();
		});
	});
	const bound = server.address();
	if (!bound || typeof bound === "string") throw new Error("rakugaki: expected a TCP server address");
	const { address, port } = bound;
	handler = makeHandler(port);
	return {
		address,
		port,
		close: () => new Promise((resolve) => {
			server.close(() => resolve());
			server.closeAllConnections();
		})
	};
}
// src/output.ts
const MAX_NUMBER = 9999;
const codeOf = (e) => e?.code;
async function exists(path) {
	try {
		await lstat(path);
		return true;
	} catch (e) {
		if (codeOf(e) === "ENOENT") return false;
		throw e;
	}
}
/**
* Writes <dir>/<name>.png (and .svg) without replacing a file: when <name>.png or <name>.svg is there already, it
* takes <name>-2, then <name>-3 and so on, the same number for both files. Both extensions are checked whatever
* the format, so a .png and a .svg of the same name always come from the same drawing. The folder is made.
*/
async function writeOutputs(svg, png, dir, name, format) {
	if (format !== "svg" && png === void 0) throw new Error("PNG data is required");
	const folder = resolve(dir);
	await mkdir(folder, { recursive: true });
	for (let n = 1; n <= MAX_NUMBER; n += 1) {
		const base = join(folder, n === 1 ? name : `${name}-${n}`);
		const paths = {
			png: `${base}.png`,
			svg: `${base}.svg`
		};
		if (await exists(paths.png) || await exists(paths.svg)) continue;
		const files = [];
		if (format !== "svg") files.push(["png", png]);
		if (format !== "png") files.push(["svg", svg]);
		const written = {};
		try {
			for (const [kind, data] of files) {
				await writeFile(paths[kind], data, { flag: "wx" });
				written[kind] = paths[kind];
			}
			return written;
		} catch (e) {
			await Promise.all(Object.values(written).map((path) => unlink(path).catch(() => {})));
			if (codeOf(e) !== "EEXIST") throw e;
		}
	}
	throw new Error(`${name}.png and ${name}-2 to ${name}-${MAX_NUMBER} are all taken in ${folder}`);
}
// src/cli.ts
async function isFile(path) {
	try {
		return !(await stat(path)).isDirectory();
	} catch {
		return false;
	}
}
function lanAddresses() {
	const found = [];
	for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) found.push(a.address);
	const isPrivate = (a) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a);
	return [...found.filter(isPrivate), ...found.filter((a) => !isPrivate(a))];
}
/** 0 received, 1 failed, 2 bad arguments, 3 cancelled, 124 timed out, 130 interrupted */
async function main(argv, io) {
	const parsed = parseArgs(argv);
	if (!parsed.ok) {
		io.stderr(`${parsed.message}\n\n${USAGE}`);
		return 2;
	}
	const { options } = parsed;
	if (options.help) {
		io.stdout(USAGE);
		return 0;
	}
	const out = options.out ?? ".";
	if (await isFile(out)) {
		io.stderr(`-o ${out} is a file, not a folder\n`);
		return 2;
	}
	let image;
	if (options.background !== void 0) try {
		image = await readImage(options.background);
	} catch (e) {
		if (!(e instanceof ImageError)) throw e;
		io.stderr(`${e.message}\n`);
		return 2;
	}
	try {
		const html = await io.loadHtml();
		const token = newToken();
		let finish = () => {};
		const result = new Promise((resolve) => {
			finish = resolve;
		});
		const offInterrupt = io.onInterrupt?.(() => finish("interrupted"));
		const lan = (io.lanAddresses ?? lanAddresses)();
		const lanHost = lan[0];
		const hosts = [
			"localhost",
			"127.0.0.1",
			...lan
		];
		const deadline = Date.now() + options.timeoutSec * 1e3;
		const server = await startServer({
			bind: lanHost === void 0 ? "127.0.0.1" : "0.0.0.0",
			port: options.port,
			maxBodyBytes: image ? MAX_IMAGE_BODY_BYTES : MAX_BODY_BYTES
		}, (port) => createHandler({
			token,
			html,
			allowedHosts: hosts.map((h) => `${h}:${port}`),
			message: options.title,
			image,
			size: options.size,
			timeLeftMs: () => deadline - Date.now(),
			lanUrl: lanHost === void 0 ? void 0 : `http://${lanHost}:${port}/?t=${token}`,
			requirePng: options.format !== "svg",
			cancel: () => finish("cancelled"),
			async accept(svg, strokes, png) {
				try {
					const name = fileNameOf(options.title, (io.now ?? (() => /* @__PURE__ */ new Date()))());
					const written = await writeOutputs(svg, png, out, name, options.format);
					finish({
						written,
						strokes
					});
				} catch (e) {
					finish(e instanceof Error ? e : new Error(String(e)));
					throw e;
				}
			}
		}));
		const localUrl = `http://127.0.0.1:${server.port}/?t=${token}`;
		const url = lanHost === void 0 ? localUrl : `http://${lanHost}:${server.port}/?t=${token}`;
		io.stderr(`url=${url}\n`);
		if (lanHost === void 0) io.stderr("Note: no network address found, so only this computer can open url= (it listens on 127.0.0.1).\n");
		else {
			io.stderr("Note: rakugaki listens on the local network, without encryption. Anyone on the same network who knows this URL can open it until the drawing is sent.\n");
			if (image) io.stderr("Note: the picture from --background is served to that URL as well.\n");
		}
		io.stderr(`Open the URL in a browser, draw, and press Done. Exits after ${options.timeoutSec} seconds (exit code 124).\n`);
		if (options.open) try {
			if (!io.openUrl) throw new Error("not supported here");
			await io.openUrl(localUrl);
		} catch (e) {
			io.stderr(`Could not open the browser (${e instanceof Error ? e.message : String(e)}). Open the URL above by hand\n`);
		}
		const timer = setTimeout(() => finish("timeout"), deadline - Date.now());
		const outcome = await result;
		clearTimeout(timer);
		offInterrupt?.();
		await new Promise((r) => setTimeout(r, 50));
		await server.close();
		if (outcome === "timeout") {
			io.stderr(`Waited ${options.timeoutSec} seconds; nothing was sent\n`);
			return 124;
		}
		if (outcome === "cancelled") {
			io.stderr("Cancelled by the user\n");
			return 3;
		}
		if (outcome === "interrupted") {
			io.stderr("Interrupted\n");
			return 130;
		}
		if (outcome instanceof Error) {
			io.stderr(`Failed: ${outcome.message}\n`);
			return 1;
		}
		const { png, svg } = outcome.written;
		io.stdout(`${png === void 0 ? "" : `png=${png}\n`}${svg === void 0 ? "" : `svg=${svg}\n`}strokes=${outcome.strokes}\n`);
		return 0;
	} catch (e) {
		io.stderr(`Failed: ${e instanceof Error ? e.message : String(e)}\n`);
		return 1;
	}
}
// src/cli-bin.ts
const here = (name) => new URL(`./${name}`, import.meta.url);
function openUrl(url) {
	const [command, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", [
		"/c",
		"start",
		"",
		url
	]] : ["xdg-open", [url]];
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, {
			stdio: "ignore",
			detached: true,
			shell: false
		});
		child.once("error", reject);
		child.once("spawn", () => {
			child.unref();
			resolve();
		});
	});
}
const address = process.env.RAKUGAKI_LAN_ADDRESS;
if (address !== void 0 && !/^[A-Za-z0-9.-]+$/.test(address)) {
	process.stderr.write("RAKUGAKI_LAN_ADDRESS must be a host name or an IP address\n");
	process.exit(2);
}
const code = await main(process.argv.slice(2), {
	stdout: (text) => void process.stdout.write(text),
	stderr: (text) => void process.stderr.write(text),
	...address === void 0 ? {} : { lanAddresses: () => [address] },
	openUrl,
	loadHtml: () => readFile(here("index.html"), "utf8"),
	onInterrupt(listener) {
		process.once("SIGINT", listener);
		process.once("SIGTERM", listener);
		return () => {
			process.off("SIGINT", listener);
			process.off("SIGTERM", listener);
		};
	}
});
process.exit(code);
export {};
