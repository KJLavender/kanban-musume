// Follows the Claude Code sessions you run yourself (terminal, IDE, …).
// Claude Code's hooks report each step; this turns them into PetEvents and
// decides which pet acts out which session. No Electron, no clock of its own.

import { basename } from "node:path";
import type { PermissionAnswer, PetEvent, ToolKind } from "./events.js";
import { t } from "./i18n.js";

/** What src/hook/kanban-musume-hook.mjs sends. */
export type HookMessage = {
  event: string;
  session: string;
  cwd?: string;
  tool?: string;
  toolId?: string;
  input: Record<string, unknown>;
  /** The call comes from a subagent, not the main conversation. */
  subagent: boolean;
  source?: string;
  interrupted: boolean;
};

/** Checks the shape of an incoming message; null if it isn't one. */
export function parseHookMessage(raw: unknown): HookMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.event !== "string" || typeof m.session !== "string") return null;
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  return {
    event: m.event,
    session: m.session,
    cwd: str(m.cwd),
    tool: str(m.tool),
    toolId: str(m.toolId),
    input: m.input && typeof m.input === "object" && !Array.isArray(m.input) ? (m.input as Record<string, unknown>) : {},
    subagent: m.subagent === true,
    source: str(m.source),
    interrupted: m.interrupted === true,
  };
}

const KINDS: Record<string, ToolKind> = {
  Read: "read",
  Glob: "search",
  Grep: "search",
  Edit: "edit",
  MultiEdit: "edit",
  Write: "edit",
  NotebookEdit: "edit",
  Bash: "execute",
  PowerShell: "execute",
  Monitor: "execute",
  WebFetch: "fetch",
  WebSearch: "fetch",
  Agent: "think",
  Task: "think",
  TodoWrite: "think",
  AskUserQuestion: "think",
  ExitPlanMode: "think",
};

/** mcp__github__get_issue → "get issue", so the brain can guess a pose from the words. */
const readableTool = (tool: string) => (tool.startsWith("mcp__") ? (tool.split("__").pop() ?? tool).replace(/[_-]+/g, " ") : tool);

const inputText = (m: HookMessage, ...keys: string[]) =>
  keys.map((k) => m.input[k]).find((v): v is string => typeof v === "string" && v !== "");

export function describeTool(m: HookMessage): { kind?: ToolKind; title: string; paths?: string[] } {
  const tool = m.tool ?? "tool";
  const path = inputText(m, "file_path", "notebook_path");
  return {
    kind: KINDS[tool],
    title: inputText(m, "command", "pattern", "url", "query")?.split("\n")[0] ?? readableTool(tool),
    ...(path && { paths: [path] }),
  };
}

/** Longer than this can't be reviewed on a small sign; the terminal shows it properly. */
export const MAX_SIGN_CHARS = 4000;
/** These need a real answer (a choice, a plan review), not Allow / Deny. */
const NEEDS_TERMINAL: ReadonlySet<string> = new Set(["AskUserQuestion", "ExitPlanMode"]);

const project = (m: HookMessage) => (m.cwd ? basename(m.cwd.replace(/\\/g, "/")) : "") || "Claude Code";

/** What the sign says, or null when only the terminal can handle the request. */
export function describeHookPermission(m: HookMessage): { kind?: ToolKind; title: string; detail: string } | null {
  const tool = m.tool ?? "tool";
  if (NEEDS_TERMINAL.has(tool)) return null;
  const { kind, paths } = describeTool(m);
  const command = inputText(m, "command");
  const detail = command ? `$ ${command}` : (paths?.[0] ?? JSON.stringify(m.input, null, 1));
  if (detail.length > MAX_SIGN_CHARS) return null;
  return { kind, title: `${project(m)}:${tool}`, detail };
}

/** A pet, as seen from here (PetController fits this). */
export type Performer = {
  /** Running a task of its own; it can't act out a session meanwhile. */
  readonly busy: boolean;
  observe(ev: PetEvent, label: string): void;
  /** Say something if it isn't in the middle of anything. */
  greet(line: string): void;
  say(line: string): void;
  askForTerminal(p: { kind?: ToolKind; title: string; detail?: string; signal?: AbortSignal }): Promise<PermissionAnswer>;
};

type Session = {
  performer: Performer | null;
  label: string;
  /** Between a prompt and its Stop. */
  active: boolean;
  running: Set<string>;
  /** Background hooks can overtake each other: tools whose end arrived before their start. */
  endedEarly: Set<string>;
  lastEvent: number;
  thinking: boolean;
  /** Signs that are up for this session. */
  signs: Set<{ call: string; subagent: boolean; lower: AbortController }>;
};

/** Recognizes the same call in a PermissionRequest and in its PostToolUse, which share no id. */
const callKey = (m: HookMessage) =>
  `${m.tool} ${inputText(m, "command", "file_path", "notebook_path", "path", "url", "query", "pattern")?.slice(0, 300) ?? ""}`;

/** No tool running for this long → back to the thinking pose. */
const THINK_AFTER_MS = 2500;
/** An active session this quiet has probably died without telling us. */
const LOST_AFTER_MS = 10 * 60_000;
const LOST_WITH_TOOL_AFTER_MS = 60 * 60_000;
/** Real sessions make far more tool calls than tasks fed by hand; don't exhaust the pet. */
const TOOL_EFFORT = 0.1;

export class ClaudeSessions {
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly performers: () => readonly Performer[],
    private readonly now: () => number = Date.now,
  ) {}

  handle(m: HookMessage): void {
    if (m.event === "SessionEnd") {
      const s = this.sessions.get(m.session);
      if (s) {
        this.lowerSigns(s, () => true);
        this.drop(s);
      }
      this.sessions.delete(m.session);
      return;
    }
    const s = this.session(m);
    switch (m.event) {
      case "SessionStart":
        if (!s.active && (m.source === "startup" || m.source === "resume")) this.pick(s)?.greet(t("Claude Code 開工啦,我在旁邊看著 👀", "Claude Code is up. I'm watching 👀"));
        return;
      case "UserPromptSubmit":
        this.start(s);
        return;
      case "PreToolUse": {
        // A background subagent can outlive the turn; that alone doesn't start a new one.
        if (!s.active && m.subagent) return;
        if (!s.active) this.start(s);
        const id = m.toolId ?? `${m.tool}-${s.lastEvent}`;
        if (!s.endedEarly.delete(id)) s.running.add(id);
        s.thinking = false;
        s.performer?.observe({ type: "tool", id, ...describeTool(m), status: "in_progress", effort: TOOL_EFFORT }, s.label);
        return;
      }
      case "PostToolUse":
      case "PostToolUseFailure": {
        const id = m.toolId;
        // It ran, so somebody said yes in the terminal.
        const call = callKey(m);
        this.lowerSigns(s, (sign) => sign.call === call);
        if (!s.active || !id) return;
        if (!s.running.delete(id)) s.endedEarly.add(id);
        if (m.event === "PostToolUse") return;
        if (m.interrupted && !m.subagent) this.end(s, "cancelled");
        else if (!m.interrupted) s.performer?.observe({ type: "tool", id, ...describeTool(m), status: "failed" }, s.label);
        return;
      }
      case "Stop":
        this.end(s, "completed");
        return;
      case "StopFailure":
        this.end(s, "failed");
        return;
      case "Interrupt":
        this.end(s, "cancelled");
        return;
    }
  }

  /**
   * Claude Code is asking you something in the terminal. The pet holds up the
   * same question; "defer" leaves it to the terminal. `signal` aborts when the
   * hook is gone. Claude Code ends it when you say no in the terminal, but not
   * when you say yes: then the sign comes down once the tool has run.
   */
  permission(m: HookMessage, signal: AbortSignal): Promise<PermissionAnswer> {
    const s = this.session(m);
    const performer = s.performer && this.performers().includes(s.performer) ? s.performer : this.pick(s);
    if (!performer) return Promise.resolve("defer");
    const ask = describeHookPermission(m);
    if (!ask) {
      performer.say(t("Claude 在終端機等你回答喔", "Claude is waiting for your answer in the terminal"));
      return Promise.resolve("defer");
    }
    const sign = { call: callKey(m), subagent: m.subagent, lower: new AbortController() };
    s.signs.add(sign);
    return performer
      .askForTerminal({ ...ask, signal: AbortSignal.any([signal, sign.lower.signal]) })
      .finally(() => s.signs.delete(sign));
  }

  /** Call on a timer: hooks don't report thinking, or sessions that were killed. */
  tick(): void {
    const now = this.now();
    for (const [id, s] of this.sessions) {
      const quiet = now - s.lastEvent;
      if (s.active && quiet >= (s.running.size > 0 ? LOST_WITH_TOOL_AFTER_MS : LOST_AFTER_MS)) this.drop(s);
      if (!s.active && quiet >= LOST_WITH_TOOL_AFTER_MS) this.sessions.delete(id);
      if (s.active && !s.thinking && s.running.size === 0 && quiet >= THINK_AFTER_MS) {
        s.thinking = true;
        s.performer?.observe({ type: "thought", text: "" }, s.label);
      }
    }
  }

  /** Hooks were switched off: nothing more will arrive. */
  clear(): void {
    for (const s of this.sessions.values()) {
      this.lowerSigns(s, () => true);
      this.drop(s);
    }
    this.sessions.clear();
  }

  private session(m: HookMessage): Session {
    let s = this.sessions.get(m.session);
    if (!s) {
      s = { performer: null, label: "", active: false, running: new Set(), endedEarly: new Set(), lastEvent: 0, thinking: false, signs: new Set() };
      this.sessions.set(m.session, s);
    }
    s.label = `Claude Code:${project(m)}`;
    s.lastEvent = this.now();
    return s;
  }

  private othersOn(p: Performer, except: Session): number {
    return [...this.sessions.values()].filter((o) => o !== except && o.active && o.performer === p).length;
  }

  /** The least occupied pet; a session keeps its pet when it's a tie. */
  private pick(s: Session): Performer | null {
    const load = (p: Performer) => (p.busy ? 1000 : 0) + this.othersOn(p, s) * 2 + (p === s.performer ? 0 : 1);
    s.performer = this.performers().reduce<Performer | null>((best, p) => (!best || load(p) < load(best) ? p : best), null);
    return s.performer;
  }

  private lowerSigns(s: Session, which: (sign: { call: string; subagent: boolean }) => boolean) {
    for (const sign of [...s.signs]) if (which(sign)) sign.lower.abort();
  }

  private start(s: Session) {
    if (!s.active) this.pick(s);
    s.active = true;
    s.running.clear();
    s.endedEarly.clear();
    s.thinking = true;
    s.performer?.observe({ type: "turn_start", prompt: s.label }, s.label);
  }

  private end(s: Session, outcome: "completed" | "failed" | "cancelled") {
    // A background subagent may still be waiting for its answer.
    this.lowerSigns(s, (sign) => !sign.subagent);
    if (!s.active) return;
    s.active = false;
    if (s.performer) s.performer.observe({ type: "turn_end", outcome, stillBusy: this.othersOn(s.performer, s) > 0 }, s.label);
  }

  /** The session is gone without a result: no reward, no blame. */
  private drop(s: Session) {
    if (!s.active) return;
    s.active = false;
    if (s.performer) s.performer.observe({ type: "turn_lost", stillBusy: this.othersOn(s.performer, s) > 0 }, s.label);
  }
}
