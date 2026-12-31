// Adds and removes the pet's hooks in Claude Code's settings.json, leaving
// everything else in the file (including other tools' hooks) as it was.

import { copyFile, mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const HOOK_SCRIPT = "kanban-musume-hook.mjs";
/** Seconds Claude Code lets the hook wait. The pet takes the sign down before that. */
export const PERMISSION_HOOK_TIMEOUT_SEC = 600;

type Json = Record<string, unknown>;
type HookGroup = { matcher?: string; hooks?: unknown[] };

export const claudeSettingsPath = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "settings.json");

/** Run in the background: they only watch, so Claude never waits for them. */
const WATCHED = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop", "StopFailure"];

/** Claude Code 2.1.335 added the Interrupt event (Esc). Older versions don't know the name. */
export function supportsInterrupt(version: string | null): boolean {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(version ?? "");
  if (!m) return false;
  const [major, minor, patch] = m.slice(1).map(Number) as [number, number, number];
  return major !== 2 ? major > 2 : minor !== 1 ? minor > 1 : patch >= 335;
}

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

const isOurs = (hook: unknown) =>
  isObject(hook) && [hook.command, ...(Array.isArray(hook.args) ? hook.args : [])].some((s) => typeof s === "string" && s.includes(HOOK_SCRIPT));

export function hasHooks(settings: Json): boolean {
  if (!isObject(settings.hooks)) return false;
  return Object.values(settings.hooks).some(
    (groups) => Array.isArray(groups) && groups.some((g: HookGroup) => Array.isArray(g?.hooks) && g.hooks.some(isOurs)),
  );
}

export function withoutHooks(settings: Json): Json {
  if (!isObject(settings.hooks) || !hasHooks(settings)) return settings;
  const hooks: Json = {};
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups)) {
      hooks[event] = groups;
      continue;
    }
    const kept = groups.flatMap((g: HookGroup) => {
      if (!Array.isArray(g?.hooks) || !g.hooks.some(isOurs)) return [g];
      const others = g.hooks.filter((h) => !isOurs(h));
      return others.length > 0 ? [{ ...g, hooks: others }] : [];
    });
    if (kept.length > 0) hooks[event] = kept;
  }
  const { hooks: _, ...rest } = settings;
  return Object.keys(hooks).length > 0 ? { ...settings, hooks } : rest;
}

export function withHooks(settings: Json, scriptPath: string, interrupt: boolean): Json {
  const clean = withoutHooks(settings);
  const hooks: Json = { ...(isObject(clean.hooks) ? clean.hooks : {}) };
  const add = (event: string, extra: Json) => {
    const groups = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
    // `args` starts node directly, with no shell in between to trip over quotes and spaces.
    hooks[event] = [...groups, { hooks: [{ type: "command", command: "node", args: [scriptPath], ...extra }] }];
  };
  for (const event of [...WATCHED, ...(interrupt ? ["Interrupt"] : [])]) add(event, { async: true, timeout: 5 });
  add("SessionEnd", { timeout: 1 });
  add("PermissionRequest", { timeout: PERMISSION_HOOK_TIMEOUT_SEC });
  return { ...clean, hooks };
}

async function readSettings(path: string): Promise<{ settings: Json; exists: boolean }> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { settings: {}, exists: false };
    throw err;
  }
  const parsed: unknown = text.trim() ? JSON.parse(text.replace(/^\uFEFF/, "")) : {};
  if (!isObject(parsed) || (parsed.hooks !== undefined && !isObject(parsed.hooks))) throw new Error(`unexpected content in ${path}`);
  return { settings: parsed, exists: true };
}

/** Throws, and changes nothing, if the file isn't valid JSON. */
async function edit(path: string, change: (s: Json) => Json): Promise<void> {
  const { settings, exists } = await readSettings(path);
  const next = change(settings);
  if (JSON.stringify(next) === JSON.stringify(settings)) return;
  // Follow symlinks, so a settings file kept in a dotfiles repo stays a link.
  const target = exists ? await realpath(path) : path;
  await mkdir(dirname(target), { recursive: true });
  if (exists) await copyFile(target, `${target}.kanban-musume.bak`);
  const tmp = `${target}.kanban-musume.tmp`;
  await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  await rename(tmp, target);
}

export const installHooks = (path: string, scriptPath: string, interrupt: boolean) =>
  edit(path, (s) => withHooks(s, scriptPath.replace(/\\/g, "/"), interrupt));

export const uninstallHooks = (path: string) => edit(path, withoutHooks);

export async function hooksInstalled(path: string): Promise<boolean> {
  try {
    return hasHooks((await readSettings(path)).settings);
  } catch {
    return false;
  }
}
