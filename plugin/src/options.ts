import { MAX_INFINITE_PNG_SIDE } from "./paper.ts";

export const MAX_TITLE_LENGTH = 200;
export const MAX_FILE_NAME_BYTES = 120;
export const DEFAULT_NAME = "drawing";
export const MIN_SIZE = 100;
export const MAX_SIZE = 4000;
export const DEFAULT_TIMEOUT_SEC = 600;
export const MAX_TIMEOUT_SEC = 86_400;
/** The largest request the server takes without --background, and the largest file of --draft */
export const MAX_BODY_BYTES = 5 * 1024 * 1024;

export interface ReadmeCell {
  en: string;
  ja: string;
}

export interface OptionText {
  names: readonly string[];
  value?: string;
  helpLines: readonly string[];
  readme: ReadmeCell;
}

export const flagsOf = ({ names, value }: OptionText): string =>
  value === undefined ? names.join(", ") : `${names.join(", ")} ${value}`;

export const OPTIONS: readonly OptionText[] = [
  {
    names: ["--title"],
    value: "<text>",
    helpLines: [
      `One line at the top of the page, such as what to draw (up to ${MAX_TITLE_LENGTH} characters).`,
      `It also names the files: <yyyyMMdd-HHmmss>-<title>.png (${DEFAULT_NAME} without it)`,
    ],
    readme: {
      en: `One line at the top of the page, such as what to draw (up to ${MAX_TITLE_LENGTH} characters). It also names the files: \`--title login\` writes \`<yyyyMMdd-HHmmss>-login.png\` (\`…-${DEFAULT_NAME}.png\` without it).`,
      ja: `描画ページの上に出す 1 行（描いてほしいものなど。${MAX_TITLE_LENGTH} 文字まで）。ファイル名にもなる: \`--title login\` は \`<yyyyMMdd-HHmmss>-login.png\` を書く（渡さないと \`…-${DEFAULT_NAME}.png\`）。`,
    },
  },
  {
    names: ["--background"],
    value: "<file>",
    helpLines: [
      "PNG or JPEG: the picture to draw on. The drawing gets its size;",
      "png= has the picture under the marks",
    ],
    readme: {
      en: "A PNG or JPEG to draw on, such as a screenshot. The drawing gets its size, and `png=` has the picture under the marks. Not with `--size` (exit code 2).",
      ja: "下地にする PNG か JPEG（スクショなど）。絵は画像の大きさになり、`png=` は画像に書き込みを重ねたもの。`--size` とは使えない（終了コード 2）。",
    },
  },
  {
    names: ["--draft"],
    value: "<file>",
    helpLines: [
      `JSON: shapes the drawing starts with, as for path2draw_edit_shapes (up to ${MAX_BODY_BYTES / 1024 / 1024} MB).`,
      "The person can change them; Undo does not remove them",
    ],
    readme: {
      en: `Shapes the drawing starts with: a JSON file of the input of \`path2draw_edit_shapes\` (\`rakugaki call\`), up to ${MAX_BODY_BYTES / 1024 / 1024} MB. The person can change them; **Undo** does not remove them.`,
      ja: `最初に配置しておく図形の JSON ファイル（\`rakugaki call\` の \`path2draw_edit_shapes\` の入力と同じ形。${MAX_BODY_BYTES / 1024 / 1024} MB まで）。描く人が動かしたり直したりでき、**取り消し**では消えない。`,
    },
  },
  {
    names: ["--size"],
    value: "<WxH>",
    helpLines: [
      `A paper of this size, such as 1280x960, from ${MIN_SIZE} to ${MAX_SIZE} on each side`,
      "(not with --background); png= has its size. Without it, the page is an infinite",
      `canvas, and png= has what is drawn (up to ${MAX_INFINITE_PNG_SIDE} px on a side).`,
      "A size bigger than 1280x960 (960x1280 when it is taller than wide)",
      "is not shrunk to fit: it scrolls, up and down and sideways.",
    ],
    readme: {
      en: `A paper of this size, ${MIN_SIZE}–${MAX_SIZE} per side, such as \`1280x960\`. Without it, an infinite canvas: \`png=\` has what is drawn, up to ${MAX_INFINITE_PNG_SIDE} px a side. Above 1280x960 (960x1280 if taller), it scrolls.`,
      ja: `この大きさの紙にする。\`1280x960\` のように指定し、各辺 ${MIN_SIZE}〜${MAX_SIZE}。指定しないと無限キャンバスで、\`png=\` は描いた部分（各辺 ${MAX_INFINITE_PNG_SIDE} px まで）。1280x960（縦長なら 960x1280）より大きいと、縦横にスクロールする。`,
    },
  },
  {
    names: ["--format"],
    value: "<f>",
    helpLines: ["png (default), svg or both: which files to write"],
    readme: {
      en: "`png` (the default), `svg` or `both`: which files to write. Standard output lists the files that were written.",
      ja: "`png`（既定）、`svg`、`both`: 書くファイル。標準出力には、書いたファイルが並ぶ。",
    },
  },
  {
    names: ["-o", "--out"],
    value: "<folder>",
    helpLines: [
      "The folder to write to (default: the current folder). It is made if missing.",
      "A file of the same name is never replaced: -2, -3, ... is added instead",
    ],
    readme: {
      en: "The folder to write to (default: the folder you run the command in), made if missing. The name comes from `--title`; a file of the same name is never replaced (`-2`, `-3`, ... is added).",
      ja: "ファイルを書き出すフォルダ（既定: コマンドを実行したフォルダ）。無ければ作る。ファイル名は `--title` から作り、同じ名前のファイルは上書きしない（`-2`、`-3`… を付ける）。",
    },
  },
  {
    names: ["--open"],
    helpLines: ["Open the URL in this computer's default browser"],
    readme: {
      en: "Open the page in this computer's default browser.",
      ja: "この PC の既定のブラウザでページを開く。",
    },
  },
  {
    names: ["--port"],
    value: "<n>",
    helpLines: ["Port (default: a free port)"],
    readme: {
      en: "The port to listen on (default: any free port).",
      ja: "待ち受けるポート（既定: 空いているポート）。",
    },
  },
  {
    names: ["--timeout"],
    value: "<sec>",
    helpLines: [
      `How long to wait (default ${DEFAULT_TIMEOUT_SEC}, max ${MAX_TIMEOUT_SEC}). Exit code 124 when it runs out`,
    ],
    readme: {
      en: `How long to wait for the drawing (default ${DEFAULT_TIMEOUT_SEC}, maximum ${MAX_TIMEOUT_SEC}). Exits with code 124 when time runs out.`,
      ja: `絵を待つ時間（既定 ${DEFAULT_TIMEOUT_SEC}、最大 ${MAX_TIMEOUT_SEC}）。時間切れは終了コード 124。`,
    },
  },
  {
    names: ["-h", "--help"],
    helpLines: ["Show this help"],
    readme: {
      en: "Show the help.",
      ja: "ヘルプを出す。",
    },
  },
];

export interface ExitCodeText {
  code: number;
  help: string;
  readme: ReadmeCell;
}

export const EXIT_CODES: readonly ExitCodeText[] = [
  { code: 0, help: "received", readme: { en: "A drawing was received.", ja: "絵を受け取った。" } },
  {
    code: 1,
    help: "failed (port in use, cannot write, ...)",
    readme: {
      en: "Failed (port in use, cannot write, ...).",
      ja: "失敗（ポートが使えない・書き込めないなど）。",
    },
  },
  { code: 2, help: "bad arguments", readme: { en: "Bad arguments.", ja: "引数の誤り。" } },
  {
    code: 3,
    help: "the user pressed Cancel",
    readme: {
      en: "The user pressed **Cancel**.",
      ja: "ユーザーが **Cancel** を押した。",
    },
  },
  {
    code: 124,
    help: "timed out",
    readme: {
      en: "Timed out; nothing was sent. A drawing in progress is saved as a snapshot (`snapshot=` on standard error).",
      ja: "時間切れ。絵は送られていない。描きかけがあれば snapshot として保存する（標準エラーの `snapshot=`）。",
    },
  },
  {
    code: 130,
    help: "interrupted (SIGINT, SIGTERM)",
    readme: {
      en: "Interrupted (SIGINT or SIGTERM).",
      ja: "中断（SIGINT・SIGTERM）。",
    },
  },
];

const INTRO = `  Asks a person for a drawing. Prints a URL to stderr, waits until they draw and press Done,
  then writes the drawing (<yyyyMMdd-HHmmss>-<title>.png in the current folder by default) and
  prints png=, svg= and strokes= to stdout
  (only the files that were written, and strokes=).

  The URL works on this computer and on a phone on the same network: rakugaki always listens on
  the local network (on 127.0.0.1 only when it finds no network address). It is not encrypted, and
  anyone on the same network who knows the URL can open it until the drawing is sent.

  While the page is open, the agent that started rakugaki can run tools in it with rakugaki call
  (only from this computer).`;

const FLAGS_WIDTH = 15;
const TEXT_INDENT = " ".repeat(2 + FLAGS_WIDTH + 2);

function optionLines(option: OptionText): string[] {
  const flags = flagsOf(option);
  const [first = "", ...rest] = option.helpLines;
  const head =
    flags.length > FLAGS_WIDTH
      ? [`  ${flags}`, `${TEXT_INDENT}${first}`]
      : [`  ${flags.padEnd(FLAGS_WIDTH)}  ${first}`];
  return [...head, ...rest.map((line) => `${TEXT_INDENT}${line}`)];
}

export const USAGE = `Usage: rakugaki [options]
       rakugaki call <url> <tool> [<json>|-]    (rakugaki call --help)

${INTRO}

${OPTIONS.flatMap(optionLines).join("\n")}

Exit codes:
${EXIT_CODES.map(({ code, help }) => `  ${String(code).padEnd(5)}${help}`).join("\n")}
`;
