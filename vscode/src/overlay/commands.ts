// "Put the character into the editor" / "take it out again", plus a nudge to
// re-apply after a VS Code update (updates replace workbench.html).

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { t } from "../../../src/core/i18n.js";
import { petHome } from "../../../src/main/config.js";
import { buildOverlay } from "./assets.js";
import { findWorkbench, isPatched, patch, unpatch } from "./patch.js";

const WANTED = "acpPet.overlayWanted";
const cfg = () => vscode.workspace.getConfiguration("acpPet");

export type OverlayControl = vscode.Disposable & {
  /** The character is in the editor right now (installed and loaded in this window). */
  readonly on: boolean;
};

export function registerOverlayCommands(
  context: vscode.ExtensionContext,
  skinDirs: string[],
  log: (m: string) => void,
): OverlayControl {
  const inst = () => findWorkbench(vscode.env.appRoot);
  let on = false;
  // While she's in the editor, the sidebar panel is hidden (package.json: when !acpPet.overlayOn).
  const setOn = (value: boolean) => {
    on = value;
    void vscode.commands.executeCommand("setContext", "acpPet.overlayOn", value);
  };

  async function reloadPrompt(message: string) {
    const choice = await vscode.window.showInformationMessage(message, t("重新載入視窗", "Reload window"));
    if (choice) void vscode.commands.executeCommand("workbench.action.reloadWindow");
  }

  async function apply(ask: boolean) {
    if (ask) {
      const ok = await vscode.window.showWarningMessage(
        t(
          "看板娘會改 VS Code 自己的一個檔案(workbench.html),把角色和背景放進編輯器,做法跟 doki-theme 一樣。" +
            "VS Code 更新後要再執行一次;想移除時請用「Kanban Musume: 把角色從編輯器移除」。要繼續嗎?",
          "This changes one of VS Code's own files (workbench.html) to put the character and her background in the editor, the way doki-theme does. " +
            'After a VS Code update it has to be done again. To undo it, run "Kanban Musume: Remove the character from the editor". Continue?',
        ),
        { modal: true },
        t("繼續", "Continue"),
      );
      if (!ok) return;
    }
    const staging = await mkdtemp(join(tmpdir(), "acp-pet-overlay-"));
    try {
      const config = await buildOverlay(staging, {
        ids: cfg().get<string[]>("characters", []),
        skinDirs,
        backgroundDir: join(petHome(), "backgrounds"),
        rotateMinutes: cfg().get<number>("rotateMinutes", 5),
        backgroundOpacity: cfg().get<number>("editor.backgroundOpacity", 0.12),
        height: cfg().get<number>("editor.height", 220),
        script: await readFile(join(context.extensionPath, "dist", "overlay.js"), "utf8"),
      });
      if (config.characters.length === 0) {
        void vscode.window.showWarningMessage(t("看板娘:acpPet.characters 裡沒有可以用的圖片角色。", "Kanban Musume: acpPet.characters lists no picture character that is installed."));
        return;
      }
      await patch(inst(), staging);
      await context.globalState.update(WANTED, true);
      log(`overlay installed: ${config.characters.map((c) => c.id).join(", ")}`);
      const names = config.characters.map((c) => c.name);
      await reloadPrompt(
        t(`看板娘:${names.join("、")} 已經放進編輯器,重新載入視窗後出現。`, `Kanban Musume: ${names.join(", ")} will be in the editor after you reload the window.`),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log(`overlay install failed: ${msg}`);
      void vscode.window.showErrorMessage(
        /EPERM|EACCES/.test(msg)
          ? t("看板娘:沒有權限改 VS Code 的檔案(可能是裝在 Program Files)。", "Kanban Musume: no permission to change VS Code's files (it may be installed in Program Files).")
          : `Kanban Musume: ${msg}`,
      );
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  async function remove() {
    try {
      await unpatch(inst());
      await context.globalState.update(WANTED, false);
      log("overlay removed");
      await reloadPrompt(t("看板娘:已經從編輯器移除,重新載入視窗後生效。", "Kanban Musume: removed from the editor. Reload the window to see the change."));
    } catch (err) {
      void vscode.window.showErrorMessage(`Kanban Musume: ${err instanceof Error ? err.message : err}`);
    }
  }

  // After a VS Code update the patch is gone; offer to put it back.
  void (async () => {
    try {
      const patched = await isPatched(inst());
      setOn(patched);
      if (context.globalState.get<boolean>(WANTED) && !patched) {
        const choice = await vscode.window.showInformationMessage(
          t("看板娘:VS Code 更新後,編輯器裡的角色不見了。要放回去嗎?", "Kanban Musume: a VS Code update removed the character from the editor. Put her back?"),
          t("放回去", "Put her back"),
        );
        if (choice) await apply(false);
      }
    } catch {
      /* unknown layout: stay quiet */
    }
  })();

  // Settings the overlay bakes in need a re-apply to take effect.
  const watch = vscode.workspace.onDidChangeConfiguration(async (e) => {
    const relevant = ["acpPet.characters", "acpPet.rotateMinutes", "acpPet.editor"].some((k) => e.affectsConfiguration(k));
    if (!relevant || !context.globalState.get<boolean>(WANTED)) return;
    const choice = await vscode.window.showInformationMessage(
      t("看板娘:設定改了,要更新編輯器裡的角色嗎?", "Kanban Musume: settings changed. Update the character in the editor?"),
      t("更新", "Update"),
    );
    if (choice) await apply(false);
  });

  const disposable = vscode.Disposable.from(
    vscode.commands.registerCommand("acpPet.overlay.install", () => apply(true)),
    vscode.commands.registerCommand("acpPet.overlay.remove", remove),
    watch,
  );
  return {
    get on() {
      return on;
    },
    dispose: () => disposable.dispose(),
  };
}
