// "Follow my Claude Code": installs the hooks, runs the local server they talk
// to, and hands the events to the pets.

import { execFile } from "node:child_process";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ClaudeSessions, type Performer } from "../core/claude-hooks.js";
import {
  claudeSettingsPath,
  HOOK_SCRIPT,
  hooksInstalled,
  installHooks,
  supportsInterrupt,
  uninstallHooks,
} from "../core/claude-settings.js";
import { startHookServer, type HookServer } from "../core/hook-server.js";
import { t } from "../core/i18n.js";
import { petHome } from "./config.js";

/** First line a command prints for --version; null if it can't run. */
function version(command: "node" | "claude"): Promise<string | null> {
  return new Promise((resolve) => {
    // A shell, because npm installs claude as claude.cmd on Windows.
    execFile(`${command} --version`, { shell: true, timeout: 10_000, windowsHide: true }, (err, stdout) =>
      resolve(err ? null : stdout.trim()),
    );
  });
}

export class ClaudeWatch {
  private server: HookServer | null = null;
  private readonly sessions: ClaudeSessions;

  constructor(
    performers: () => readonly Performer[],
    /** The hook script as shipped in dist/. */
    private readonly bundledScript: string,
    private readonly log: (msg: string) => void,
  ) {
    this.sessions = new ClaudeSessions(performers);
  }

  /** Where Claude Code runs the script from: a copy, so moving or updating the app doesn't break it. */
  private get script() {
    return join(petHome(), "hooks", HOOK_SCRIPT);
  }

  isOn(): Promise<boolean> {
    return hooksInstalled(claudeSettingsPath());
  }

  async listen(): Promise<void> {
    if (this.server) return;
    await mkdir(dirname(this.script), { recursive: true });
    await copyFile(this.bundledScript, this.script);
    this.server = await startHookServer({
      file: join(petHome(), "hook-server.json"),
      onEvent: (m) => this.sessions.handle(m),
      onPermission: (m, signal) => this.sessions.permission(m, signal),
    });
    this.log(`listening for Claude Code on 127.0.0.1:${this.server.port}`);
  }

  async turnOn(): Promise<void> {
    const [node, claude] = await Promise.all([version("node"), version("claude")]);
    if (!node) throw new Error(t("找不到 node 指令,Claude Code 沒辦法通知桌寵", "Could not find the node command, which Claude Code needs to reach the pet."));
    await this.listen();
    await installHooks(claudeSettingsPath(), this.script, supportsInterrupt(claude));
    this.log(`Claude Code hooks added to ${claudeSettingsPath()} (claude ${claude ?? "not found"})`);
  }

  async turnOff(): Promise<void> {
    await uninstallHooks(claudeSettingsPath());
    this.log(`Claude Code hooks removed from ${claudeSettingsPath()}`);
    await this.close();
  }

  tick(): void {
    this.sessions.tick();
  }

  async close(): Promise<void> {
    this.sessions.clear();
    const server = this.server;
    this.server = null;
    await server?.close();
  }
}
