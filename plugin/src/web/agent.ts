import type { Poll, RelayCall } from "../relay.ts";

export interface AgentTool {
  name: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
  outputSchema?: Readonly<Record<string, unknown>>;
  annotations?: { readonly readOnlyHint: boolean; readonly untrustedContentHint?: boolean };
  /** Shown on the page after a run without an error */
  note: string;
  /** Gives the result, `{ error }` included, or throws */
  run(input: Record<string, unknown>): Promise<unknown>;
}

export interface AgentOptions {
  api(path: string): string;
  /** Asked again for every call: the tools change when the drawing is made again */
  tools(): readonly AgentTool[];
  stopped(): boolean;
  onRun(tool: AgentTool): void;
  /** Called with true when a page opened later gets the calls, and with false when this one gets them again */
  onElsewhere(elsewhere: boolean): void;
}

const POLL_TIMEOUT_MS = 40_000;
const RESULT_TIMEOUT_MS = 20_000;
const MAX_RETRY_MS = 5_000;
const ELSEWHERE_RETRY_MS = 15_000;

function pageId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function runCall(call: RelayCall, options: AgentOptions): Promise<unknown> {
  const tools = options.tools();
  if ("list" in call) return { tools: tools.map(({ note, run, ...info }) => info) };
  const tool = tools.find((t) => t.name === call.tool);
  if (!tool) {
    const names = tools.map((t) => t.name).join(", ");
    return { error: `There is no tool named ${call.tool}; the tools are ${names}` };
  }
  try {
    const result = await tool.run({ ...call.input });
    const failed = typeof result === "object" && result !== null && "error" in result;
    if (!failed) options.onRun(tool);
    return result;
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export function startAgent(options: AgentOptions): void {
  const page = `&page=${pageId()}`;
  let current: AbortController | undefined;
  let wake: (() => void) | undefined;
  let retryMs = 0;
  let elsewhere = false;
  let last: { id: string; result: unknown } | undefined;

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    retryMs = 0;
    current?.abort();
    wake?.();
  });

  /** Waits `ms`, or less when the page is shown again */
  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(done, ms);
      function done(): void {
        clearTimeout(timer);
        wake = undefined;
        resolve();
      }
      wake = done;
    });

  async function poll(): Promise<Poll | undefined> {
    const controller = new AbortController();
    current = controller;
    const timer = setTimeout(() => controller.abort(), POLL_TIMEOUT_MS);
    try {
      const res = await fetch(options.api("/agent/next") + page, { signal: controller.signal });
      if (!res.ok) throw new Error(String(res.status));
      return (await res.json()) as Poll;
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
      current = undefined;
    }
  }

  async function send(id: string, result: unknown): Promise<void> {
    let body = JSON.stringify({ id, result });
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(options.api("/agent/result") + page, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
          signal: AbortSignal.timeout(RESULT_TIMEOUT_MS),
        });
        if (res.ok || res.status === 409) return;
        if (res.status === 413) body = JSON.stringify({ id, result: { error: "too large" } });
      } catch {}
      await pause(500 * 2 ** attempt);
    }
  }

  function setElsewhere(next: boolean): void {
    if (next === elsewhere) return;
    elsewhere = next;
    options.onElsewhere(next);
  }

  void (async () => {
    while (!options.stopped()) {
      const next = await poll();
      if (!next) {
        if (retryMs > 0) await pause(retryMs);
        retryMs = Math.min(Math.max(retryMs * 2, 500), MAX_RETRY_MS);
        continue;
      }
      retryMs = 0;
      if ("ended" in next) return;
      if ("elsewhere" in next) {
        setElsewhere(true);
        await pause(ELSEWHERE_RETRY_MS);
        continue;
      }
      setElsewhere(false);
      if ("call" in next) {
        // A call given again after its result was lost is not run twice
        if (last?.id !== next.call.id) {
          last = { id: next.call.id, result: await runCall(next.call, options) };
        }
        await send(last.id, last.result);
      }
    }
  })();
}
