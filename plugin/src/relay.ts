import { randomUUID } from "node:crypto";

export type RelayRequest =
  | { tool: string; input: Readonly<Record<string, unknown>> }
  | { list: true };

export type RelayCall = RelayRequest & { id: string };

export type Poll = { call: RelayCall } | { wait: true } | { elsewhere: true } | { ended: true };

export type Outcome = { result: unknown } | "ended";

/**
 * Passes the calls of the agent to the page that runs them. The calls wait in a queue, in order, and the page
 * opened last (the last page id that polled for the first time) gets the first one each time it polls, until it
 * sends the result; a page that was opened before it is told to stop. When the drawing session ends, every
 * waiting call and poll gets "ended".
 */
export interface Relay {
  call(request: RelayRequest): Promise<Outcome>;
  next(page: string, waitMs: number): Promise<Poll>;
  /** False when the call is not the one the page was given */
  result(page: string, id: string, value: unknown): boolean;
  end(): void;
}

export function createRelay(): Relay {
  let ended = false;
  const queue: { call: RelayCall; settle(outcome: Outcome): void }[] = [];
  const seen = new Set<string>();
  let target: string | undefined;
  let waiting: { page: string; give(poll: Poll): void } | undefined;

  const answer = (poll: Poll): void => {
    const w = waiting;
    waiting = undefined;
    w?.give(poll);
  };

  return {
    call(request) {
      if (ended) return Promise.resolve("ended");
      return new Promise((settle) => {
        const call = { ...request, id: randomUUID() };
        queue.push({ call, settle });
        if (queue.length === 1 && waiting) answer({ call });
      });
    },

    next(page, waitMs) {
      if (ended) return Promise.resolve({ ended: true });
      if (!seen.has(page)) {
        seen.add(page);
        target = page;
        if (waiting) answer({ elsewhere: true });
      }
      if (page !== target) return Promise.resolve({ elsewhere: true });
      const head = queue[0];
      if (head) return Promise.resolve({ call: head.call });
      if (waiting) answer({ wait: true });
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (waiting?.give === give) waiting = undefined;
          resolve({ wait: true });
        }, waitMs);
        const give = (poll: Poll): void => {
          clearTimeout(timer);
          resolve(poll);
        };
        waiting = { page, give };
      });
    },

    result(page, id, value) {
      const head = queue[0];
      if (ended || page !== target || head?.call.id !== id) return false;
      queue.shift();
      head.settle({ result: value });
      return true;
    },

    end() {
      if (ended) return;
      ended = true;
      for (const { settle } of queue.splice(0)) settle("ended");
      answer({ ended: true });
    },
  };
}
