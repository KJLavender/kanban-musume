import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { ClaudeSessions, describeHookPermission, MAX_SIGN_CHARS, parseHookMessage, type HookMessage } from "../src/core/claude-hooks.js";
import { PetController } from "../src/core/controller.js";
import { emptySave } from "../src/core/store.js";

const msg = (event: string, extra: Partial<HookMessage> = {}): HookMessage => ({
  event,
  session: "s1",
  cwd: "C:\\code\\my-app",
  input: {},
  subagent: false,
  interrupted: false,
  ...extra,
});
const pre = (tool: string, toolId: string, input = {}, extra: Partial<HookMessage> = {}) => msg("PreToolUse", { tool, toolId, input, ...extra });
const post = (toolId: string, extra: Partial<HookMessage> = {}) => msg("PostToolUse", { tool: "Bash", toolId, ...extra });
const ask = (tool: string, input: Record<string, unknown>) => msg("PermissionRequest", { tool, input });

let clock: number;
let dir: string;
let pets: PetController[];
let sessions: ClaudeSessions;

const newPet = () =>
  new PetController({
    save: emptySave(),
    savePath: join(dir, "save.json"),
    now: () => clock,
    brain: { minDwellMs: 0, reactionMs: 4000 },
    createRunner: () => {
      throw new Error("no runner");
    },
    onSnapshot: () => {},
  });
const pose = (i = 0) => pets[i]!.tick().state;
const later = (ms: number) => {
  clock += ms;
  sessions.tick();
};

beforeEach(async () => {
  clock = 1_000_000;
  dir = await mkdtemp(join(tmpdir(), "kanban-hooks-"));
  pets = [newPet()];
  sessions = new ClaudeSessions(() => pets, () => clock);
});

describe("ClaudeSessions", () => {
  it("acts out a whole turn and writes it in the diary without the prompt", () => {
    sessions.handle(msg("UserPromptSubmit"));
    expect(pose()).toBe("thinking");
    sessions.handle(pre("Read", "1", { file_path: "C:\\code\\my-app\\a.ts" }));
    expect(pose()).toBe("reading");
    expect(pets[0]!.tick().line).toContain("a.ts");
    sessions.handle(post("1"));
    sessions.handle(pre("Edit", "2", { file_path: "a.ts" }));
    expect(pose()).toBe("typing");
    sessions.handle(pre("Bash", "3", { command: "npm test" }));
    expect(pose()).toBe("hammering");
    sessions.handle(pre("WebFetch", "4", { url: "https://x.dev" }));
    expect(pose()).toBe("peeking");
    sessions.handle(msg("Stop"));
    expect(pose()).toBe("happy");
    expect(pets[0]!.diary).toEqual([expect.objectContaining({ prompt: "Claude Code:my-app", outcome: "completed" })]);
    clock += 4000;
    expect(pose()).toBe("idle");
  });

  it("goes back to thinking between tools, but keeps hammering through a long command", () => {
    sessions.handle(pre("Bash", "1", { command: "npm test" }));
    later(60_000);
    expect(pose()).toBe("hammering");
    sessions.handle(post("1"));
    later(1000);
    expect(pose()).toBe("hammering");
    later(2000);
    expect(pose()).toBe("thinking");
  });

  it("copes with a tool's end arriving before its start", () => {
    sessions.handle(msg("UserPromptSubmit"));
    sessions.handle(post("1"));
    sessions.handle(pre("Bash", "1", { command: "ls" }));
    expect(pose()).toBe("hammering");
    later(3000);
    expect(pose()).toBe("thinking");
  });

  it("joins a session that was already running", () => {
    sessions.handle(pre("Read", "1", { file_path: "a.ts" }));
    expect(pets[0]!.tick()).toMatchObject({ state: "reading", busy: true });
  });

  it("a failed turn makes it sick, Esc makes it sulk, a failed command is only mentioned", () => {
    sessions.handle(msg("UserPromptSubmit"));
    sessions.handle(pre("Bash", "1", { command: "npm test" }));
    sessions.handle(msg("PostToolUseFailure", { tool: "Bash", toolId: "1", input: { command: "npm test" } }));
    expect(pets[0]!.tick()).toMatchObject({ state: "hammering", line: "唔,「npm test」失敗了", busy: true });
    sessions.handle(msg("StopFailure"));
    expect(pose()).toBe("sick");
    sessions.handle(msg("UserPromptSubmit"));
    sessions.handle(msg("Interrupt", { source: "user" }));
    expect(pose()).toBe("sulking");
  });

  it("Esc during a tool ends the turn once, even when two events report it", () => {
    sessions.handle(pre("Bash", "1", { command: "sleep 99" }));
    sessions.handle(msg("PostToolUseFailure", { tool: "Bash", toolId: "1", interrupted: true }));
    sessions.handle(msg("Interrupt"));
    expect(pets[0]!.diary).toHaveLength(1);
  });

  it("a closed or dead session just lets the pet rest: no reward, no blame", () => {
    const { mood, xp } = pets[0]!.brain.needs;
    sessions.handle(msg("UserPromptSubmit"));
    sessions.handle(msg("SessionEnd"));
    expect(pets[0]!.tick()).toMatchObject({ state: "idle", busy: false });
    expect(pets[0]!.brain.needs.mood).toBe(mood);
    sessions.handle(msg("UserPromptSubmit"));
    later(11 * 60_000);
    expect(pets[0]!.tick()).toMatchObject({ busy: false });
    expect(pets[0]!.brain.needs).toMatchObject({ xp, tasksDone: 0 });
    expect(pets[0]!.diary).toEqual([]);
  });

  it("a background subagent doesn't start a turn after Stop", () => {
    sessions.handle(msg("UserPromptSubmit"));
    sessions.handle(msg("Stop"));
    sessions.handle(pre("Bash", "9", { command: "ls" }, { subagent: true }));
    expect(pose()).toBe("happy");
  });

  it("a long session doesn't wear the pet out", () => {
    sessions.handle(msg("UserPromptSubmit"));
    for (let i = 0; i < 100; i++) sessions.handle(pre("Bash", `t${i}`, { command: "ls" }));
    expect(pets[0]!.brain.needs.energy).toBeGreaterThan(50);
  });

  it("two sessions use two pets; with one pet, it keeps working until both are done", () => {
    pets.push(newPet());
    sessions.handle(msg("UserPromptSubmit", { session: "a" }));
    sessions.handle(msg("UserPromptSubmit", { session: "b" }));
    expect([pets[0]!.tick().busy, pets[1]!.tick().busy]).toEqual([true, true]);
    sessions.handle(msg("Stop", { session: "a" }));
    sessions.handle(msg("Stop", { session: "b" }));

    pets.pop();
    sessions.handle(msg("UserPromptSubmit", { session: "a" }));
    sessions.handle(msg("UserPromptSubmit", { session: "b" }));
    sessions.handle(msg("Stop", { session: "a" }));
    expect(pets[0]!.tick()).toMatchObject({ state: "happy", busy: true });
    clock += 4000;
    expect(pose()).toBe("thinking");
    sessions.handle(msg("Stop", { session: "b" }));
    expect(pets[0]!.tick().busy).toBe(false);
  });

  it("the pet's own task comes first", async () => {
    let finish!: () => void;
    const own = new PetController({
      save: emptySave(),
      savePath: join(dir, "own.json"),
      now: () => clock,
      createRunner: ({ emit }) => ({
        prompt: (text) => {
          emit({ type: "turn_start", prompt: text });
          return new Promise<void>((r) => (finish = () => (emit({ type: "turn_end", outcome: "completed" }), r())));
        },
        cancel: async () => {},
        shutdown: async () => {},
      }),
      onSnapshot: () => {},
    });
    pets = [own];
    const run = own.feed("my task");
    sessions.handle(msg("UserPromptSubmit"));
    sessions.handle(msg("Stop"));
    expect(own.tick()).toMatchObject({ state: "thinking", busy: true });
    finish();
    await run;
    expect(own.diary.map((d) => d.prompt)).toEqual(["my task"]);
  });

  it("greets a new session, but not a compaction", () => {
    sessions.handle(msg("SessionStart", { source: "compact" }));
    expect(pets[0]!.tick().line).toBeNull();
    sessions.handle(msg("SessionStart", { source: "startup" }));
    expect(pets[0]!.tick().line).toContain("Claude Code");
  });
});

describe("permission signs for the terminal", () => {
  const never = new AbortController().signal;

  it("asks even for reads: only you can say yes", async () => {
    const answer = sessions.permission(ask("Read", { file_path: "/home/me/.ssh/id_rsa" }), never);
    const sign = pets[0]!.tick().permission!;
    expect(sign).toMatchObject({ title: "my-app:Read", detail: "/home/me/.ssh/id_rsa", inTerminal: true });
    pets[0]!.answer(sign.id, "allow");
    await expect(answer).resolves.toBe("allow");
  });

  it("said yes in the terminal → the sign goes away once that very call has run", async () => {
    sessions.handle(msg("UserPromptSubmit"));
    const answer = sessions.permission(ask("Bash", { command: "rm -rf dist" }), never);
    sessions.handle(post("0", { input: { command: "ls" } }));
    expect(pose()).toBe("tugging");
    sessions.handle(post("1", { input: { command: "rm -rf dist" } }));
    await expect(answer).resolves.toBe("defer");
    expect(pets[0]!.tick()).toMatchObject({ state: "thinking", permission: null });
  });

  it.each(["Stop", "Interrupt", "SessionEnd"])("%s takes a leftover sign down", async (event) => {
    sessions.handle(msg("UserPromptSubmit"));
    const answer = sessions.permission(ask("Bash", { command: "ls" }), never);
    sessions.handle(msg(event));
    await expect(answer).resolves.toBe("defer");
    expect(pets[0]!.tick().permission).toBeNull();
  });

  it("the main turn ending leaves a background subagent's sign up", () => {
    sessions.handle(msg("UserPromptSubmit"));
    void sessions.permission({ ...ask("Bash", { command: "ls" }), subagent: true }, never);
    sessions.handle(msg("Stop"));
    expect(pose()).toBe("tugging");
  });

  it("refused in the terminal → the hook is gone, the sign too, and nobody sulks", async () => {
    sessions.handle(msg("UserPromptSubmit"));
    const terminal = new AbortController();
    const answer = sessions.permission(ask("Bash", { command: "rm -rf dist" }), terminal.signal);
    expect(pose()).toBe("tugging");
    terminal.abort();
    await expect(answer).resolves.toBe("defer");
    expect(pets[0]!.tick()).toMatchObject({ state: "thinking", permission: null });
  });

  it("two signs at once: the second one shows up after the first is answered", async () => {
    const first = sessions.permission(ask("Bash", { command: "one" }), never);
    const second = sessions.permission(ask("Bash", { command: "two" }), never);
    const sign1 = pets[0]!.tick().permission!;
    expect(sign1.detail).toBe("$ one");
    pets[0]!.answer(sign1.id, "reject");
    const sign2 = pets[0]!.tick().permission!;
    expect(sign2.detail).toBe("$ two");
    pets[0]!.answer(sign2.id, "allow");
    await expect(Promise.all([first, second])).resolves.toEqual(["reject", "allow"]);
  });

  it("leaves questions, plans and very long commands to the terminal", async () => {
    await expect(sessions.permission(ask("AskUserQuestion", { questions: [] }), never)).resolves.toBe("defer");
    expect(pets[0]!.tick()).toMatchObject({ permission: null, line: "Claude 在終端機等你回答喔" });
    expect(describeHookPermission(ask("ExitPlanMode", {}))).toBeNull();
    expect(describeHookPermission(ask("Bash", { command: "x".repeat(MAX_SIGN_CHARS) }))).toBeNull();
  });

  it("shows the whole command, and every field of a tool it doesn't know", () => {
    const command = `echo ${"a".repeat(1000)}\nrm -rf /`;
    expect(describeHookPermission(ask("Bash", { command }))!.detail).toBe(`$ ${command}`);
    expect(describeHookPermission(ask("mcp__db__run", { sql: "drop table users" }))!.detail).toContain("drop table users");
  });
});

it("parseHookMessage refuses things that aren't hook messages", () => {
  for (const bad of [null, 1, "x", [], {}, { event: 1, session: "s" }]) expect(parseHookMessage(bad)).toBeNull();
  expect(parseHookMessage({ event: "Stop", session: "s", input: [1], cwd: 3 })).toMatchObject({ event: "Stop", input: {}, cwd: undefined });
});
