import { type DrawingTools, registerDrawingTools } from "path2draw/agent";
import { type DrawingApp, mountDrawingApp } from "path2draw/ui";
import { beyondPage, PAGE_LANDSCAPE, pageOf } from "../paper.ts";
import { type AgentTool, startAgent } from "./agent.ts";
import { appOptions, imageScale, paperScale } from "./options.ts";
import { pickLang, TEXT, type Text } from "./text.ts";

const SEND_TIMEOUT_MS = 20_000;
const CLOSE_DELAY_MS = 1_000;

function el<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`#${id} is missing`);
  return found;
}

const lang = pickLang(navigator.language);
const text = TEXT[lang];
document.documentElement.lang = lang;
document.title = text.title;
for (const node of document.querySelectorAll<HTMLElement>("[data-t]")) {
  node.textContent = text[node.dataset.t as keyof Text];
}

const host = el("app", HTMLDivElement);
const status = el("status", HTMLParagraphElement);
const cancelBtn = el("cancel", HTMLButtonElement);
const doneBtn = el("done", HTMLButtonElement);
const confirmDialog = el("confirm", HTMLDialogElement);
const confirmQuestion = el("confirm-question", HTMLParagraphElement);
const confirmYes = el("confirm-yes", HTMLButtonElement);
const paperSwap = el("paper-swap", HTMLButtonElement);
const paperSize = el("paper-size", HTMLButtonElement);
const paperDialog = el("paper-dialog", HTMLDialogElement);

const token = new URLSearchParams(location.search).get("t") ?? "";
const api = (path: string): string => `${path}?t=${encodeURIComponent(token)}`;

type State = "idle" | "sending" | "failed" | "sent" | "cancelled" | "expired";
let state: State = "idle";
let app: DrawingApp | undefined;
let drawingTools: DrawingTools | undefined;
let backgroundImage: ImageBitmap | undefined;

const ended = (): boolean => state === "sent" || state === "cancelled" || state === "expired";
const locked = (): boolean => state === "sending" || ended();
const strokes = (): number => app?.drawing.shapes.length ?? 0;

function syncUi(): void {
  document.body.dataset.state = state;
  document.body.dataset.strokes = String(strokes());
  if (app) app.disabled = locked();
  cancelBtn.disabled = locked();
  doneBtn.disabled = locked() || !app;
  paperSize.disabled = doneBtn.disabled;
  paperSwap.disabled = paperSize.disabled || app?.drawing.width === app?.drawing.height;
  doneBtn.textContent = state === "sending" ? text.sending : text.done;
  const message =
    state === "failed"
      ? text.failed
      : state === "sent"
        ? text.sent
        : state === "cancelled"
          ? text.cancelled
          : state === "expired"
            ? text.expired
            : agentNote;
  if (status.textContent !== message) status.textContent = message;
  const noted = message === agentNote;
  status.toggleAttribute("data-quiet", noted && agentNoteStyle === "quiet");
  status.toggleAttribute("data-alert", noted && agentNoteStyle === "alert");
}

const AGENT_NOTE_MS = 4_000;
let agentNote = "";
let agentNoteStyle: "plain" | "quiet" | "alert" = "plain";
let agentNoteTimer: ReturnType<typeof setTimeout> | undefined;
/** The strokes when the alert was shown: it stays until that number changes */
let alertStrokes: number | undefined;

function clearAgentNote(): void {
  clearTimeout(agentNoteTimer);
  agentNote = "";
  agentNoteStyle = "plain";
  alertStrokes = undefined;
  syncUi();
}

/** `quiet` is only read out (the page shows it elsewhere); `alert` has no timer */
function showAgentNote(note: string, style: typeof agentNoteStyle = "plain"): void {
  clearTimeout(agentNoteTimer);
  agentNote = note;
  agentNoteStyle = style;
  alertStrokes = style === "alert" ? strokes() : undefined;
  syncUi();
  if (style !== "alert") agentNoteTimer = setTimeout(clearAgentNote, AGENT_NOTE_MS);
}

function setState(next: State): void {
  state = next;
  syncUi();
  // Browsers let a page close itself only when a script opened it or it has one entry in its history
  // (a URL opened in a new tab from outside, as --open does). Elsewhere this does nothing and the status stays.
  if (ended()) setTimeout(() => window.close(), CLOSE_DELAY_MS);
}

function watchDeadline(timeLeftMs: number): void {
  const deadline = Date.now() + timeLeftMs;
  const expire = (): void => {
    if (state !== "idle" && state !== "failed") return;
    if (confirmDialog.open) reply(false);
    paperDialog.close();
    setState("expired");
  };
  setTimeout(expire, timeLeftMs);
  document.addEventListener("visibilitychange", () => {
    if (Date.now() >= deadline) expire();
  });
}

let answer: ((yes: boolean) => void) | undefined;

function ask(question: string, yes: string): Promise<boolean> {
  confirmQuestion.textContent = question;
  confirmYes.textContent = yes;
  confirmDialog.showModal();
  return new Promise((resolve) => {
    answer = resolve;
  });
}

function reply(yes: boolean): void {
  const resolve = answer;
  answer = undefined;
  confirmDialog.close();
  resolve?.(yes);
}

async function post(path: string, body: unknown): Promise<void> {
  const res = await fetch(api(path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(String(res.status));
}

async function renderPng(drawing: DrawingApp["drawing"], background?: ImageBitmap): Promise<Blob> {
  if (!background) return drawing.toBlob({ type: "image/png" });
  const lines = await createImageBitmap(await drawing.toBlob({ type: "image/png" }));
  const canvas = document.createElement("canvas");
  canvas.width = drawing.width;
  canvas.height = drawing.height;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("cannot get 2d context");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(background, 0, 0, canvas.width, canvas.height);
    ctx.drawImage(lines, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("cannot encode png"))),
        "image/png",
      );
    });
  } finally {
    lines.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return btoa(chunks.join(""));
}

async function send(): Promise<void> {
  if (!app || locked()) return;
  const svg = app.drawing.toSVG();
  setState("sending");
  try {
    const png = await blobToBase64(await renderPng(app.drawing, backgroundImage));
    await post("/done", { svg, png });
    setState("sent");
  } catch {
    setState("failed");
  }
}

cancelBtn.addEventListener("click", () => {
  if (locked()) return;
  setState("sending");
  post("/cancel", {}).then(
    () => setState("cancelled"),
    () => setState("failed"),
  );
});
doneBtn.addEventListener("click", async () => {
  if (!app || locked()) return;
  if (strokes() === 0 && !(await ask(text.emptyQuestion, text.emptyYes))) return;
  await send();
});
el("confirm-no", HTMLButtonElement).addEventListener("click", () => reply(false));
confirmYes.addEventListener("click", () => reply(true));
confirmDialog.addEventListener("click", (e) => {
  if (e.target === confirmDialog) reply(false);
});
confirmDialog.addEventListener("cancel", (e) => {
  e.preventDefault();
  reply(false);
});
window.addEventListener(
  "keydown",
  (e) => {
    if (confirmDialog.open || paperDialog.open) e.stopPropagation();
  },
  { capture: true },
);

const prevent = (e: Event): void => e.preventDefault();
document.addEventListener("touchmove", prevent, { passive: false });
document.addEventListener("gesturestart", prevent);
document.addEventListener("dblclick", prevent);

function likelyFit(width: number, height: number): "contain" | "width" {
  const { clientWidth: w, clientHeight: h } = host;
  if (!(w > 0 && h > 0)) return "contain";
  return Math.min(w, (h * width) / height) < 0.45 * w ? "width" : "contain";
}

function setupPaperControls(
  { min, max }: { min: number; max: number },
  mount: (width: number, height: number) => void,
): void {
  const form = el("paper-form", HTMLFormElement);
  const width = el("paper-width", HTMLInputElement);
  const height = el("paper-height", HTMLInputElement);
  const range = el("paper-range", HTMLParagraphElement);
  const error = el("paper-error", HTMLParagraphElement);
  const apply = el("paper-apply", HTMLButtonElement);
  const rangeText = text.paperRange.replace("{min}", String(min)).replace("{max}", String(max));
  range.textContent = rangeText;
  for (const field of [width, height]) {
    field.min = String(min);
    field.max = String(max);
  }
  const syncValidation = () => {
    for (const field of [width, height]) {
      if (field.validity.valid) field.removeAttribute("aria-invalid");
      else field.setAttribute("aria-invalid", "true");
    }
    apply.disabled = !width.validity.valid || !height.validity.valid;
    range.hidden = apply.disabled;
    const message = apply.disabled ? rangeText : "";
    if (error.textContent !== message) error.textContent = message;
  };
  paperSwap.setAttribute("aria-label", text.paperSwap);
  paperSwap.title = text.paperSwap;
  paperSize.title = text.paperSize;
  paperSwap.hidden = false;
  paperSize.hidden = false;
  paperSwap.addEventListener("click", () => {
    if (!app || paperSwap.disabled) return;
    mount(app.drawing.height, app.drawing.width);
  });
  paperSize.addEventListener("click", () => {
    if (!app || paperSize.disabled) return;
    width.value = String(app.drawing.width);
    height.value = String(app.drawing.height);
    syncValidation();
    paperSize.focus();
    paperDialog.showModal();
    width.select();
  });
  form.addEventListener("input", syncValidation);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!app || locked() || !form.checkValidity()) return;
    paperDialog.close();
    const nextWidth = width.valueAsNumber;
    const nextHeight = height.valueAsNumber;
    if (nextWidth !== app.drawing.width || nextHeight !== app.drawing.height) {
      mount(nextWidth, nextHeight);
    }
  });
  el("paper-back", HTMLButtonElement).addEventListener("click", () => paperDialog.close());
  paperDialog.addEventListener("click", (e) => {
    if (e.target !== paperDialog) return;
    const { left, top, right, bottom } = paperDialog.getBoundingClientRect();
    if (e.clientX < left || e.clientX >= right || e.clientY < top || e.clientY >= bottom) {
      paperDialog.close();
    }
  });
}

async function start(): Promise<void> {
  syncUi();
  const res = await fetch(api("/config"));
  if (!res.ok) throw new Error(`config: ${res.status}`);
  const config = (await res.json()) as {
    width: number;
    height: number;
    size?: { min: number; max: number };
    image?: { width: number; height: number; type: string };
    lanUrl?: string;
    message?: string;
    draft?: Record<string, unknown>;
    timeLeftMs?: number;
  };
  if (config.timeLeftMs !== undefined) watchDeadline(config.timeLeftMs);
  backgroundImage = undefined;
  if (config.image) {
    const image = await fetch(api("/image"));
    if (!image.ok) throw new Error(`image: ${image.status}`);
    backgroundImage = await createImageBitmap(await image.blob());
  }
  const request = config.message ?? (config.image ? text.markUp : undefined);
  if (request) {
    const note = el("message", HTMLParagraphElement);
    note.textContent = request;
    note.hidden = false;
  }
  if (config.lanUrl) {
    el("lan-url", HTMLElement).textContent = config.lanUrl;
    const copy = el("lan-copy", HTMLButtonElement);
    const lanUrl = config.lanUrl;
    copy.addEventListener("click", () => {
      navigator.clipboard.writeText(lanUrl).then(
        () => {
          copy.textContent = text.copied;
        },
        () => {
          const range = document.createRange();
          range.selectNodeContents(el("lan-url", HTMLElement));
          getSelection()?.removeAllRanges();
          getSelection()?.addRange(range);
        },
      );
    });
    el("lan", HTMLDivElement).hidden = false;
  }
  let thickWidth: number | undefined;
  function mount(width: number, height: number): void {
    const resized = width !== PAGE_LANDSCAPE.width || height !== PAGE_LANDSCAPE.height;
    const scale = backgroundImage
      ? { scale: imageScale(width, height, likelyFit(width, height)) }
      : resized
        ? { scale: paperScale(width, height) }
        : undefined;
    const scrolls = !backgroundImage && beyondPage(width, height);
    const options = appOptions(text, lang, matchMedia("(pointer: coarse)").matches, scrolls, scale);
    const drawing = app?.drawing;
    const carried =
      app && drawing
        ? {
            tool: app.tool,
            color: drawing.color,
            fill: drawing.fill,
            lineWidth:
              drawing.lineWidth === thickWidth ? options.lineWidths[1].value : options.lineWidth,
            ...(drawing.shapes.length ? { data: { ...drawing.toJSON(), width, height } } : {}),
          }
        : undefined;
    drawingTools?.dispose();
    app?.destroy();
    app = mountDrawingApp(host, {
      ...options,
      ...carried,
      ...(backgroundImage
        ? { backgroundImage, fit: "auto" }
        : { fit: "contain", scrollBeyond: pageOf(width, height) }),
      width,
      height,
      onChange: syncDrawing,
    });
    drawingTools = registerDrawingTools(app.drawing);
    thickWidth = options.lineWidths[1].value;
    const label = `${width}×${height}`;
    paperSize.textContent = label;
    paperSize.setAttribute("aria-label", `${text.paperSize} ${label}`);
    syncDrawing();
  }

  if (config.size) setupPaperControls(config.size, mount);
  mount(config.width, config.height);
  if (config.draft !== undefined) {
    await placeDraft(config.draft, () => {
      if (app) mount(app.drawing.width, app.drawing.height);
    });
  }
  const snapshot: AgentTool = {
    name: "rakugaki_snapshot",
    description:
      "Saves the drawing on the page now, as the PNG that Done would give, and returns its path",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    note: text.agentLooked,
    async run() {
      if (!app) throw new Error("the page has no drawing yet");
      const { drawing } = app;
      const png = await blobToBase64(await renderPng(drawing, backgroundImage));
      return { png, width: drawing.width, height: drawing.height };
    },
  };
  startAgent({
    api,
    stopped: ended,
    tools: () => [...agentDrawingTools(), snapshot],
    onRun: (tool) => showAgentNote(tool.note),
    onElsewhere: (elsewhere) => {
      el("elsewhere", HTMLParagraphElement).hidden = !elsewhere;
      if (elsewhere) showAgentNote(text.elsewhere, "quiet");
    },
  });
}

const errorOf = (result: unknown): string | undefined =>
  typeof result === "object" && result !== null && "error" in result
    ? String(result.error)
    : undefined;

function agentDrawingTools(): AgentTool[] {
  const tools = drawingTools;
  if (!tools) return [];
  return tools.list().map((info) => ({
    ...info,
    note: info.annotations.readOnlyHint ? text.agentLooked : text.agentEdited,
    async run(input) {
      if (locked() && !info.annotations.readOnlyHint) {
        return { error: "The person has sent the drawing or is sending it; it cannot change now" };
      }
      return tools.call(info.name, info.name === "path2draw_edit_shapes" ? withPen(input) : input);
    },
  }));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * path2draw paints an added shape with its `style` alone, and a canvas with no lineWidth draws 1 px wide.
 * A `style` with only a colour gets the pen's width, as a shape with no `style` does.
 */
function withPen(input: unknown): unknown {
  const drawing = app?.drawing;
  if (!drawing || !isRecord(input) || !Array.isArray(input.add)) return input;
  const pen = { lineWidth: drawing.lineWidth, lineCap: "round", lineJoin: "round" };
  return {
    ...input,
    add: input.add.map((item: unknown) =>
      isRecord(item) && isRecord(item.style) ? { ...item, style: { ...pen, ...item.style } } : item,
    ),
  };
}

/** `restart` makes the app again, so that the undo history starts with the draft in it */
async function placeDraft(draft: unknown, restart: () => void): Promise<void> {
  const error = errorOf(await drawingTools?.call("path2draw_edit_shapes", withPen(draft)));
  if (error !== undefined) {
    showAgentNote(text.draftFailed.replace("{reason}", error), "alert");
    return;
  }
  restart();
}

function syncDrawing(): void {
  if (state === "failed") state = "idle";
  if (alertStrokes !== undefined && alertStrokes !== strokes()) clearAgentNote();
  syncUi();
}

start().catch((e: unknown) => {
  status.textContent = `Could not start (${e instanceof Error ? e.message : String(e)})`;
});
