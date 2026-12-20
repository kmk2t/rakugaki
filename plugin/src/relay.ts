import { randomUUID } from "node:crypto";

export type RelayRequest =
  | { tool: string; input: Readonly<Record<string, unknown>> }
  | { list: true };

export type RelayCall = RelayRequest & { id: string };

export type Poll = { call: RelayCall } | { wait: true } | { elsewhere: true } | { ended: true };

export type Outcome = { result: unknown } | "ended";

export const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/;

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export interface Relay {
  call(request: RelayRequest, signal?: AbortSignal): Promise<Outcome>;
  next(page: string, waitMs: number): Promise<Poll>;
  acceptResult(page: string, id: string, value: unknown): boolean;
  end(): void;
}

interface PageState {
  /** The order in which the pages first polled: the newest live page gets the calls */
  opened: number;
  lastSeen: number;
  give?(poll: Poll): void;
}

interface Queued {
  call: RelayCall;
  givenTo: Set<string>;
  settle(outcome: Outcome): void;
}

/** A page is live while it waits in a poll, or polled or was given a call less than `staleMs` ago */
export function createRelay(staleMs: number, now = Date.now): Relay {
  let ended = false;
  let opened = 0;
  const queue: Queued[] = [];
  const pages = new Map<string, PageState>();

  const live = (state: PageState): boolean =>
    state.give !== undefined || now() - state.lastSeen < staleMs;

  function activePage(): string | undefined {
    let active: [string, PageState] | undefined;
    for (const entry of pages) {
      if (live(entry[1]) && (!active || entry[1].opened > active[1].opened)) active = entry;
    }
    return active?.[0];
  }

  function answer(page: string, poll: Poll): void {
    const state = pages.get(page);
    const give = state?.give;
    if (!state || !give) return;
    state.give = undefined;
    state.lastSeen = now();
    give(poll);
  }

  /** Another live page that was given the call is still running it */
  function runElsewhere(head: Queued, page: string): boolean {
    for (const other of head.givenTo) {
      const state = pages.get(other);
      if (other !== page && state && live(state)) return true;
    }
    return false;
  }

  function dispatch(): void {
    const active = activePage();
    const head = queue[0];
    if (!active || !head || !pages.get(active)?.give || runElsewhere(head, active)) return;
    head.givenTo.add(active);
    answer(active, { call: head.call });
  }

  return {
    call(request, signal) {
      if (ended || signal?.aborted) return Promise.resolve("ended");
      return new Promise((settle) => {
        const queued: Queued = {
          call: { ...request, id: randomUUID() },
          givenTo: new Set(),
          settle,
        };
        queue.push(queued);
        signal?.addEventListener("abort", () => {
          const at = queue.indexOf(queued);
          if (at < 0 || queued.givenTo.size > 0) return;
          queue.splice(at, 1);
          settle("ended");
          dispatch();
        });
        dispatch();
      });
    },

    next(page, waitMs) {
      if (ended) return Promise.resolve({ ended: true });
      let state = pages.get(page);
      if (!state) {
        state = { opened: ++opened, lastSeen: now() };
        pages.set(page, state);
      }
      answer(page, { wait: true });
      state.lastSeen = now();
      if (activePage() !== page) return Promise.resolve({ elsewhere: true });
      for (const other of pages.keys()) if (other !== page) answer(other, { elsewhere: true });

      const head = queue[0];
      if (head && !runElsewhere(head, page)) {
        head.givenTo.add(page);
        return Promise.resolve({ call: head.call });
      }
      const current = state;
      return new Promise((resolve) => {
        const timer = setTimeout(() => answer(page, { wait: true }), waitMs);
        current.give = (poll) => {
          clearTimeout(timer);
          resolve(poll);
        };
      });
    },

    acceptResult(page, id, value) {
      const head = queue[0];
      if (ended || head?.call.id !== id || !head.givenTo.has(page)) return false;
      const state = pages.get(page);
      if (state) state.lastSeen = now();
      queue.shift();
      head.settle({ result: value });
      dispatch();
      return true;
    },

    end() {
      if (ended) return;
      ended = true;
      for (const { settle } of queue.splice(0)) settle("ended");
      for (const page of pages.keys()) answer(page, { ended: true });
    },
  };
}
