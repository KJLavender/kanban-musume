import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { hooksInstalled, installHooks, supportsInterrupt, uninstallHooks } from "../src/core/claude-settings.js";

const SCRIPT = "C:\\Users\\O'Brien X\\.acp-pet\\hooks\\kanban-musume-hook.mjs";
const theirs = { hooks: [{ type: "command", command: "other-tool.exe" }] };
const original = { model: "opus", hooks: { Stop: [theirs], PreToolUse: [{ matcher: "Bash", ...theirs }] }, env: { A: "1" } };

let dir: string;
let path: string;
const read = async () => JSON.parse(await readFile(path, "utf8"));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "kanban-settings-"));
  path = join(dir, "settings.json");
});

describe("Claude Code settings", () => {
  it("adds hooks next to other tools' hooks, and removing them restores the file", async () => {
    await writeFile(path, JSON.stringify(original));
    await installHooks(path, SCRIPT, true);
    const s = await read();
    expect(s).toMatchObject({ model: "opus", env: { A: "1" } });
    expect(s.hooks.Stop[0]).toEqual(theirs);
    expect(s.hooks.Stop[1].hooks[0]).toEqual({
      type: "command",
      command: "node",
      args: ["C:/Users/O'Brien X/.acp-pet/hooks/kanban-musume-hook.mjs"],
      async: true,
      timeout: 5,
    });
    // This one waits for an answer, so it can't run in the background.
    expect(s.hooks.PermissionRequest[0].hooks[0]).toMatchObject({ timeout: 600 });
    expect(s.hooks.PermissionRequest[0].hooks[0].async).toBeUndefined();
    expect(await hooksInstalled(path)).toBe(true);
    expect(JSON.parse(await readFile(`${path}.kanban-musume.bak`, "utf8"))).toEqual(original);

    await uninstallHooks(path);
    expect(await read()).toEqual(original);
    expect(await hooksInstalled(path)).toBe(false);
  });

  it("installing twice doesn't duplicate anything", async () => {
    await installHooks(path, SCRIPT, true);
    const once = await read();
    await installHooks(path, SCRIPT, true);
    expect(await read()).toEqual(once);
  });

  it("creates the file if needed, and leaves an empty object after removal", async () => {
    await installHooks(path, SCRIPT, false);
    expect((await read()).hooks.Interrupt).toBeUndefined();
    await uninstallHooks(path);
    expect(await read()).toEqual({});
  });

  it("never touches a file it can't understand", async () => {
    for (const text of ["{ not json", "[]", '{"hooks": []}']) {
      await writeFile(path, text);
      await expect(installHooks(path, SCRIPT, true)).rejects.toThrow();
      expect(await readFile(path, "utf8")).toBe(text);
    }
    expect(await readdir(dir)).toEqual(["settings.json"]);
  });

  it("only registers the Interrupt event where Claude Code knows it", () => {
    expect(supportsInterrupt("2.1.358 (Claude Code)")).toBe(true);
    expect(supportsInterrupt("2.1.335")).toBe(true);
    expect(supportsInterrupt("2.2.0")).toBe(true);
    expect(supportsInterrupt("2.1.334 (Claude Code)")).toBe(false);
    expect(supportsInterrupt("1.9.999")).toBe(false);
    expect(supportsInterrupt(null)).toBe(false);
  });
});
