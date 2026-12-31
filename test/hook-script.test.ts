// Runs the real hook script with node against the real server, the way Claude
// Code does.

import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HookMessage } from "../src/core/claude-hooks.js";
import type { PermissionAnswer } from "../src/core/events.js";
import { startHookServer, type HookServer } from "../src/core/hook-server.js";

let home: string;
let server: HookServer;
let events: HookMessage[];
let answer: (m: HookMessage, signal: AbortSignal) => Promise<PermissionAnswer>;

function hook(input: object, env: NodeJS.ProcessEnv = {}) {
  const { KANBAN_MUSUME_PET: _, ...clean } = process.env;
  const child = spawn(process.execPath, [join(home, "hooks", "hook.mjs")], { env: { ...clean, ...env } });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  child.stdin.on("error", () => {}); // it may exit without reading
  child.stdin.end(JSON.stringify(input));
  return { child, done: new Promise<{ code: number | null; out: string }>((r) => child.on("close", (code) => r({ code, out }))) };
}

const base = { session_id: "s", cwd: "/code/app" };
const bash = { ...base, hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "rm -rf dist" } };

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "kanban-script-"));
  await mkdir(join(home, "hooks"));
  await copyFile("src/hook/kanban-musume-hook.mjs", join(home, "hooks", "hook.mjs"));
  events = [];
  answer = async () => "defer";
  server = await startHookServer({ file: join(home, "hook-server.json"), onEvent: (m) => events.push(m), onPermission: (m, s) => answer(m, s) });
});
afterEach(() => server.close());

describe("hook script", () => {
  it("reports events without prompts, replies, file contents or output", async () => {
    const inputs = [
      { ...base, hook_event_name: "UserPromptSubmit", prompt: "SECRET" },
      { ...base, hook_event_name: "PreToolUse", tool_name: "Write", tool_use_id: "1", tool_input: { file_path: "a.ts", content: "SECRET" } },
      { ...base, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "2", tool_input: { command: "ls" }, tool_response: "SECRET" },
      { ...base, hook_event_name: "Stop", last_assistant_message: "SECRET" },
    ];
    const results = await Promise.all(inputs.map((i) => hook(i).done));
    expect(results).toEqual(inputs.map(() => ({ code: 0, out: "" })));
    expect(events.map((e) => e.event).sort()).toEqual(["PostToolUse", "PreToolUse", "Stop", "UserPromptSubmit"]);
    expect(JSON.stringify(events)).not.toContain("SECRET");
    expect(events.find((e) => e.event === "PreToolUse")!.input).toEqual({ file_path: "a.ts" });
  });

  it("turns the sign's answer into Claude Code's format", async () => {
    answer = async () => "allow";
    expect(JSON.parse((await hook(bash).done).out)).toEqual({
      hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
    });
    answer = async () => "reject";
    expect(JSON.parse((await hook(bash).done).out).hookSpecificOutput.decision.behavior).toBe("deny");
    answer = async () => "defer";
    expect(await hook(bash).done).toEqual({ code: 0, out: "" });
  });

  it("notices when Claude Code kills the hook (you refused in the terminal, or quit)", async () => {
    let aborted!: () => void;
    const gone = new Promise<void>((r) => (aborted = r));
    let asked!: () => void;
    const waiting = new Promise<void>((r) => (asked = r));
    answer = (_m, signal) => {
      asked();
      return new Promise((r) => signal.addEventListener("abort", () => (aborted(), r("defer"))));
    };
    const { child } = hook(bash);
    await waiting;
    child.kill("SIGKILL");
    await gone;
  });

  it("stays silent when the pet is closed, crashed, or started the agent itself", async () => {
    expect(await hook(bash, { KANBAN_MUSUME_PET: "1" }).done).toEqual({ code: 0, out: "" });
    const left = await readFile(join(home, "hook-server.json"), "utf8");
    await server.close();
    expect(await hook(bash).done).toEqual({ code: 0, out: "" });
    await writeFile(join(home, "hook-server.json"), left); // a crash leaves the file behind
    expect(await hook(bash).done).toEqual({ code: 0, out: "" });
    expect(events).toEqual([]);
  });
});

describe("hook server", () => {
  const post = (body: string, headers: Record<string, string> = {}) =>
    fetch(`http://127.0.0.1:${server.port}/hook`, { method: "POST", body, headers }).then((r) => r.status);

  it("wants the token, valid JSON and a sane size", async () => {
    const { token } = JSON.parse(await readFile(join(home, "hook-server.json"), "utf8"));
    const auth = { "x-kanban-token": token };
    const good = JSON.stringify({ event: "Stop", session: "s" });
    expect(await post(good)).toBe(403);
    expect(await post(good, { "x-kanban-token": "wrong" })).toBe(403);
    expect(await post("nope", auth)).toBe(400);
    expect(await post(JSON.stringify({ event: "Stop", session: "s", pad: "x".repeat(300_000) }), auth)).toBe(413);
    expect(events).toEqual([]);
    expect(await post(good, auth)).toBe(200);
    expect(events).toHaveLength(1);
  });
});
