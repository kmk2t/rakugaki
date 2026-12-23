import type { DrawingData } from "path2draw";
import { type DrawingTools, registerDrawingTools } from "path2draw/agent";
import { type DrawingApp, type DrawingAppOptions, mountDrawingApp } from "path2draw/ui";
import { beyondPage, MAX_INFINITE_PNG_SIDE, PAGE_LANDSCAPE, pageOf } from "../paper.ts";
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

const token = new URLSearchParams(location.search).get("t") ?? "";
const api = (path: string): string => `${path}?t=${encodeURIComponent(token)}`;

type State = "idle" | "sending" | "failed" | "sent" | "cancelled" | "expired" | "unsaved";
let state: State = "idle";
let failure = text.failed;
let app: DrawingApp | undefined;
let drawingTools: DrawingTools | undefined;
let backgroundImage: ImageBitmap | undefined;

const ended = (): boolean =>
  state === "sent" || state === "cancelled" || state === "expired" || state === "unsaved";
const locked = (): boolean => state === "sending" || ended();
const strokes = (): number => app?.drawing.shapes.length ?? 0;

function syncUi(): void {
  document.body.dataset.state = state;
  document.body.dataset.strokes = String(strokes());
  if (app) app.disabled = locked();
  cancelBtn.disabled = locked();
  doneBtn.disabled = locked() || !app;
  doneBtn.textContent = state === "sending" ? text.sending : text.done;
  const note =
    agentNote && !(deadlineNote && agentNoteStyle === "alert")
      ? agentNote
      : deadlineNote || agentNote;
  const message =
    state === "failed"
      ? failure
      : state === "sent"
        ? text.sent
        : state === "cancelled"
          ? text.cancelled
          : state === "expired"
            ? commandHasDrawing
              ? text.expiredKept
              : text.expired
            : state === "unsaved"
              ? text.unsaved
              : note;
  if (status.textContent !== message) status.textContent = message;
  const noted = message !== "" && message === agentNote;
  const hurried = message !== "" && message === deadlineNote;
  status.toggleAttribute("data-quiet", noted && agentNoteStyle === "quiet");
  status.toggleAttribute("data-alert", hurried || (noted && agentNoteStyle === "alert"));
  status.toggleAttribute(
    "data-clear-of-tools",
    hurried || (state === "failed" && message !== text.failed),
  );
}

const AGENT_NOTE_MS = 4_000;
let agentNote = "";
let agentNoteStyle: "plain" | "quiet" | "alert" = "plain";
let agentNoteTimer: ReturnType<typeof setTimeout> | undefined;
/** The strokes when the alert was shown: it stays until that number changes */
let alertStrokes: number | undefined;
let deadlineNote = "";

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
  if (ended()) forgetDrawing();
  if (ended() && next !== "unsaved") setTimeout(() => window.close(), CLOSE_DELAY_MS);
  if (next === "failed") leaveSoon();
}

function watchDeadline(timeLeftMs: number): void {
  const deadline = Date.now() + timeLeftMs;
  const expire = (): void => {
    if (state !== "idle" && state !== "failed") return;
    if (confirmDialog.open) reply(false);
    setState("expired");
  };
  const tick = (): void => {
    const left = deadline - Date.now();
    if (left <= 0) {
      expire();
      return;
    }
    if (left <= 30_000 && !lastSeconds) {
      lastSeconds = true;
      void leaveDrawing();
    }
    const note = left <= 30_000 ? text.timeLeft30 : left <= 120_000 ? text.timeLeft2 : "";
    if (note === deadlineNote) return;
    deadlineNote = note;
    syncUi();
  };
  // A little after each moment, so that a timer that fires early does not miss it
  for (const before of [120_000, 30_000, 0]) {
    setTimeout(tick, Math.max(0, timeLeftMs - before) + 50);
  }
  document.addEventListener("visibilitychange", tick);
  tick();
}

const STORE_KEY = `rakugaki:${token}`;
const SAVE_DELAY_MS = 300;
let drawingAtOpen: string | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

const drawn = (): string => JSON.stringify(app?.drawing.toJSON());

function forgetDrawing(): void {
  clearTimeout(saveTimer);
  try {
    sessionStorage.removeItem(STORE_KEY);
  } catch {}
}

function saveDrawing(): void {
  clearTimeout(saveTimer);
  if (!app || drawingAtOpen === undefined || ended()) return;
  try {
    sessionStorage.setItem(
      STORE_KEY,
      JSON.stringify({ opened: drawingAtOpen, drawing: app.drawing.toJSON() }),
    );
  } catch {
    forgetDrawing();
  }
}

function keptDrawing(): { opened: string; drawing: DrawingData } | undefined {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? "null");
    if (isRecord(kept) && typeof kept.opened === "string" && isRecord(kept.drawing)) {
      return { opened: kept.opened, drawing: kept.drawing as unknown as DrawingData };
    }
  } catch {}
  return undefined;
}

const LEAVE_DELAY_MS = 1_000;
let lastSeconds = false;
/** The drawing that the command was last told of; undefined when that is not known */
let leftDrawing: string | undefined;
let commandHasDrawing = false;
/** Also true after a request that failed, or a reload: the command may have a drawing from before */
let commandMayHaveDrawing = false;
let leaving = false;
let leaveAgain = false;
let leaveTimer: ReturnType<typeof setTimeout> | undefined;

/** Leaves the drawing in progress with the command, which saves it only if the time runs out */
async function leaveDrawing(): Promise<void> {
  leaveAgain = true;
  if (leaving) return;
  leaving = true;
  while (leaveAgain) {
    leaveAgain = false;
    await leaveOnce().catch(() => {});
  }
  leaving = false;
  if (state === "expired") syncUi();
}

async function leaveOnce(): Promise<void> {
  if (!app || drawingAtOpen === undefined || locked()) return;
  const now = drawn();
  const unchanged = now === drawingAtOpen;
  if (now === leftDrawing || (unchanged && !commandMayHaveDrawing)) return;
  const body = unchanged
    ? {}
    : { png: await blobToBase64(await renderPng(app.drawing, backgroundImage)) };
  if (locked()) return;
  leftDrawing = undefined;
  commandMayHaveDrawing = true;
  await post("/unsent", body);
  leftDrawing = now;
  commandHasDrawing = !unchanged;
  commandMayHaveDrawing = commandHasDrawing;
}

/** Does not start over at each change, so that someone who draws without a pause is not left out */
function leaveSoon(): void {
  if (leaveTimer !== undefined || !(lastSeconds || document.visibilityState === "hidden")) return;
  leaveTimer = setTimeout(() => {
    leaveTimer = undefined;
    void leaveDrawing();
  }, LEAVE_DELAY_MS);
}

function onHidden(): void {
  saveDrawing();
  void leaveDrawing();
}

window.addEventListener("pagehide", onHidden);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") onHidden();
});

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
  if (!res.ok) throw new Refused(res.status, (await res.text()).slice(0, 200));
}

class Refused extends Error {
  readonly status: number;
  readonly reason: string;
  constructor(status: number, reason: string) {
    super(String(status));
    this.status = status;
    this.reason = reason;
  }
}

function exportBox(drawing: DrawingApp["drawing"]): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const [x = 0, y = 0, width = 1, height = 1] = (
    /viewBox="([^"]*)"/.exec(drawing.toSVG())?.[1] ?? ""
  )
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  return { x, y, width, height };
}

// The canvas takes its size from the layout a frame after it is mounted; a page in the background draws no frames
function afterLayout(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 500);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      }),
    );
  });
}

function fitAll(drawing: DrawingApp["drawing"]): void {
  // path2draw exports neither its fit button's action nor the canvas element, so this reads its class name
  const room = host.querySelector(".p2d-app-canvas")?.getBoundingClientRect();
  const box = exportBox(drawing);
  const empty = box.x === 0 && box.y === 0 && box.width === 1 && box.height === 1;
  if (!room || !(room.width > 0 && room.height > 0) || empty) {
    drawing.changeCanvas({ reset: true });
    return;
  }
  const corners = () => ({
    from: drawing.pointOf({ clientX: room.left, clientY: room.top }),
    to: drawing.pointOf({ clientX: room.right, clientY: room.bottom }),
  });
  const before = corners();
  const across = (before.to.x - before.from.x) * drawing.view.zoom;
  const down = (before.to.y - before.from.y) * drawing.view.zoom;
  drawing.changeCanvas({ zoom: Math.min(across / box.width, down / box.height) });
  const { from, to } = corners();
  drawing.changeCanvas({
    scrollBy: {
      x: ((box.x + box.width / 2 - (from.x + to.x) / 2) * room.width) / (to.x - from.x),
      y: ((box.y + box.height / 2 - (from.y + to.y) / 2) * room.height) / (to.y - from.y),
    },
  });
}

async function renderPng(drawing: DrawingApp["drawing"], background?: ImageBitmap): Promise<Blob> {
  if (!Number.isFinite(drawing.width)) {
    const { width, height } = exportBox(drawing);
    const longest = Math.max(width, height);
    return drawing.toBlob({
      type: "image/png",
      ...(longest > MAX_INFINITE_PNG_SIDE ? { scale: MAX_INFINITE_PNG_SIDE / longest } : {}),
    });
  }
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
  } catch (e) {
    const status = e instanceof Refused ? e.status : undefined;
    if (status === 500) return setState("unsaved");
    failure = text.failed;
    if (status === 413) failure = backgroundImage ? text.tooLargeImage : text.tooLarge;
    if (e instanceof Refused && status === 400) {
      failure = text.refused.replace("{reason}", () => e.reason);
    }
    setState("failed");
  }
}

cancelBtn.addEventListener("click", async () => {
  if (locked()) return;
  const changed = app && drawingAtOpen !== undefined && drawn() !== drawingAtOpen;
  if (changed && !(await ask(text.cancelQuestion, text.cancelYes))) return;
  if (locked()) return;
  setState("sending");
  post("/cancel", {}).then(
    () => setState("cancelled"),
    () => {
      failure = text.failed;
      setState("failed");
    },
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
    if (confirmDialog.open) e.stopPropagation();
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

async function start(): Promise<void> {
  syncUi();
  const res = await fetch(api("/config"));
  if (!res.ok) throw new Error(`config: ${res.status}`);
  const config = (await res.json()) as {
    width?: number;
    height?: number;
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
  const paper =
    config.width !== undefined && config.height !== undefined
      ? { width: config.width, height: config.height }
      : undefined;
  function mount(data?: DrawingData): void {
    let scale: { scale: number } | undefined;
    let canvas: DrawingAppOptions = {};
    if (paper) {
      const { width, height } = paper;
      if (backgroundImage) {
        scale = { scale: imageScale(width, height, likelyFit(width, height)) };
        canvas = { backgroundImage, fit: "auto", width, height };
      } else {
        const resized = width !== PAGE_LANDSCAPE.width || height !== PAGE_LANDSCAPE.height;
        if (resized) scale = { scale: paperScale(width, height) };
        canvas = { fit: "contain", scrollBeyond: pageOf(width, height), width, height };
      }
    }
    const hint = !paper
      ? "infinite"
      : !backgroundImage && beyondPage(paper.width, paper.height)
        ? "scroll"
        : "plain";
    const options = appOptions(text, lang, matchMedia("(pointer: coarse)").matches, hint, scale);
    const carried = app && {
      tool: app.tool,
      color: app.drawing.color,
      fill: app.drawing.fill,
      lineWidth: app.drawing.lineWidth,
    };
    drawingTools?.dispose();
    app?.destroy();
    app = mountDrawingApp(host, {
      ...options,
      ...carried,
      ...canvas,
      ...(data ? { data } : {}),
      onChange: syncDrawing,
    });
    drawingTools = registerDrawingTools(app.drawing);
    syncDrawing();
  }

  const kept = keptDrawing();
  let restored = false;
  if (kept) {
    try {
      mount(kept.drawing);
      restored = true;
    } catch {
      forgetDrawing();
    }
  }
  if (!restored) {
    mount();
    if (config.draft !== undefined) {
      await placeDraft(config.draft, () => {
        if (app) mount(app.drawing.toJSON());
      });
    }
  }
  if (!paper && (restored || config.draft !== undefined)) {
    await afterLayout();
    if (app) fitAll(app.drawing);
  }
  drawingAtOpen = restored ? kept?.opened : drawn();
  commandMayHaveDrawing = restored;
  leaveSoon();
  const snapshot: AgentTool = {
    name: "rakugaki_snapshot",
    description:
      "Saves the drawing on the page now, as the PNG that Done would give, and returns its path",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    note: text.agentLooked,
    async run() {
      if (!app) throw new Error("the page has no drawing yet");
      return { png: await blobToBase64(await renderPng(app.drawing, backgroundImage)) };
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
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDrawing, SAVE_DELAY_MS);
  leaveSoon();
}

start().catch((e: unknown) => {
  status.textContent = `Could not start (${e instanceof Error ? e.message : String(e)})`;
});
