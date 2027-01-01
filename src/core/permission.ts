// PermissionGate: decides ACP permission requests.
//
// Policy (fail-closed):
//   read / search / think      → auto-allow (the pet doesn't bother you)
//   edit / execute / fetch / … → the pet holds up a sign and asks you
//   no answer before timeout    → reject
//   gate disposed / aborted     → reject
//
// relay() is for questions the terminal is asking too. There the pet is only a
// second place to answer: it never decides by itself, not even for reads, and
// no answer means "defer".

import type { PermissionAnswer, PermissionAsk, PermissionDecision, ToolKind } from "./events.js";

const AUTO_ALLOW: ReadonlySet<ToolKind> = new Set(["read", "search", "think"]);

export type PermissionRequestInput = {
  kind?: ToolKind;
  title: string;
  detail?: string;
  signal?: AbortSignal;
};

type Waiter = {
  ask: PermissionAsk;
  resolve: (d: PermissionAnswer) => void;
  /** The answer when nobody gives one. */
  fallback: "reject" | "defer";
  timer: ReturnType<typeof setTimeout>;
};

export type PermissionGateOptions = {
  timeoutMs?: number;
  now?: () => number;
  /** Called when the pet should show / hide the sign. */
  onAsk: (ask: PermissionAsk) => void;
  onSettled: (id: string, decision: PermissionAnswer, reason: "user" | "timeout" | "auto" | "abort") => void;
};

export class PermissionGate {
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly waiters = new Map<string, Waiter>();
  private seq = 0;

  constructor(private readonly opts: PermissionGateOptions) {
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.now = opts.now ?? Date.now;
  }

  request(input: PermissionRequestInput): Promise<PermissionDecision> {
    if (input.kind && AUTO_ALLOW.has(input.kind)) {
      this.opts.onSettled(`perm-${++this.seq}`, "allow", "auto");
      return Promise.resolve("allow");
    }
    return this.hold(input, "reject") as Promise<PermissionDecision>;
  }

  /** Hold up a question that the terminal is asking at the same time. */
  relay(input: PermissionRequestInput): Promise<PermissionAnswer> {
    return this.hold(input, "defer");
  }

  private hold(input: PermissionRequestInput, fallback: "reject" | "defer"): Promise<PermissionAnswer> {
    const id = `perm-${++this.seq}`;
    if (input.signal?.aborted) return Promise.resolve(fallback);

    return new Promise<PermissionAnswer>((resolve) => {
      const ask: PermissionAsk = {
        id,
        kind: input.kind,
        title: input.title,
        detail: input.detail,
        deadline: this.now() + this.timeoutMs,
        ...(fallback === "defer" && { inTerminal: true }),
      };
      const timer = setTimeout(() => this.settle(id, fallback, "timeout"), this.timeoutMs);
      this.waiters.set(id, { ask, resolve, fallback, timer });
      input.signal?.addEventListener("abort", () => this.settle(id, fallback, "abort"), { once: true });
      this.opts.onAsk(ask);
    });
  }

  /** The user clicked 准 / 不准. Unknown or already-settled ids are ignored. */
  answer(id: string, decision: PermissionDecision): void {
    this.settle(id, decision, "user");
  }

  /** Settle everything still waiting without a yes (app quitting, session closed). */
  dispose(): void {
    for (const [id, w] of [...this.waiters]) this.settle(id, w.fallback, "abort");
  }

  get pending(): PermissionAsk[] {
    return [...this.waiters.values()].map((w) => w.ask);
  }

  private settle(id: string, decision: PermissionAnswer, reason: "user" | "timeout" | "abort") {
    const w = this.waiters.get(id);
    if (!w) return;
    this.waiters.delete(id);
    clearTimeout(w.timer);
    w.resolve(decision);
    this.opts.onSettled(id, decision, reason);
  }
}
