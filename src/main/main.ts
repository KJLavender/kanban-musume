import { app, dialog, ipcMain, Menu, nativeImage, shell, Tray, type IpcMainEvent, type MenuItemConstructorOptions } from "electron";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeSettingsPath } from "../core/claude-settings.js";
import { resolveLang, setLang, t, type LangSetting } from "../core/i18n.js";
import { runRace } from "../core/race.js";
import { startAmbient } from "./ambient-driver.js";
import { ClaudeWatch } from "./claude-watch.js";
import { startGameWatch, type GameWatch } from "./game-watch.js";
import { listSkins } from "../core/skins.js";
import {
  loadConfig,
  newPetProfile,
  saveConfig,
  SCALES,
  setBundledPetsDir,
  skinDirs,
  skinsDir,
  type PetConfig,
} from "./config.js";
import { PetWindow } from "./pet-window.js";

const here = dirname(fileURLToPath(import.meta.url));
// dist/main.js → <repo>/pets: Hikari, Nozomi and any other bundled pet packs
setBundledPetsDir(join(here, "..", "pets"));
const args = new Set(process.argv.slice(2));
const SMOKE = args.has("--smoke");
const DEMO = args.has("--demo");
// Smoke runs must never touch the real save file.
if (SMOKE && !process.env.ACP_PET_HOME) process.env.ACP_PET_HOME = join(tmpdir(), `acp-pet-smoke-${process.pid}`);

// Agents the pets start are Claude Code too, and would run the user's hooks.
// This tells the hook script to skip them: they already report over ACP.
process.env.KANBAN_MUSUME_PET = "1";

export const log = (msg: string) => console.log(`[pet] ${msg}`);

export let config: PetConfig;
export const pets: PetWindow[] = [];
let tray: Tray | null = null;
let racing = false;
let watch: GameWatch | null = null;
export const claude = new ClaudeWatch(() => pets.map((p) => p.controller), join(here, "kanban-musume-hook.mjs"), log);

/** Game mode on/off for every pet, if the user hasn't switched the feature off. */
function applyGameMode() {
  const on = config.gameMode && Boolean(watch?.gaming);
  for (const p of pets) {
    if (on) p.enterGameMode(config);
    else p.exitGameMode(config);
  }
}

const petFor = (e: IpcMainEvent) => pets.find((p) => !p.win.isDestroyed() && p.win.webContents === e.sender);

export async function spawnPet(index: number): Promise<PetWindow> {
  const pet = await PetWindow.create({
    profile: config.pets[index]!,
    index,
    config,
    preload: join(here, "preload.cjs"),
    page: join(here, "renderer", "index.html"),
    demoSpeed: SMOKE ? 1.5 : 1,
    log,
  });
  pets.push(pet);
  return pet;
}

export async function addPet(): Promise<PetWindow> {
  config.pets.push(newPetProfile(config.pets));
  await saveConfig(config);
  const pet = await spawnPet(config.pets.length - 1);
  pets.forEach((p) => p.sendSettings(config));
  applyGameMode();
  return pet;
}

async function removePet(pet: PetWindow) {
  if (pet.index === 0) return; // the first pet owns save.json and stays
  await pet.dispose();
  pets.splice(pets.indexOf(pet), 1);
  config.pets = config.pets.filter((p) => p !== pet.profile);
  await saveConfig(config);
  pets.forEach((p) => p.sendSettings(config));
}

const applyLanguage = (setting: LangSetting) => setLang(resolveLang(setting, app.getPreferredSystemLanguages()[0] ?? app.getLocale()));

export async function updateSettings(patch: Partial<Pick<PetConfig, "scale" | "alwaysOnTop" | "tts" | "wander" | "gameMode" | "language">>) {
  Object.assign(config, patch);
  applyLanguage(config.language);
  for (const p of pets) p.applySettings(config);
  applyGameMode();
  await saveConfig(config);
}

/** Same task to every idle pet; first to finish wins bonus XP. */
export async function startRace(task: string) {
  const idle = pets.filter((p) => !p.controller.busy);
  if (racing || idle.length < 2) {
    const p = pets[0]!;
    p.controller.brain.say(
      idle.length < 2
        ? t("要兩隻以上閒著的寵物才能比賽喔(選單 → 新增一隻寵物)", "A race needs two idle pets (menu → Add a pet)")
        : t("比賽進行中!", "The race is still on!"),
    );
    p.controller.tick();
    return;
  }
  racing = true;
  log(`race: ${task} (${idle.length} pets)`);
  try {
    // Scripted races need different speeds or they'd tie; real agents differ on their own.
    const speeds = task.startsWith("/") ? pets.map(() => (SMOKE ? 1.5 : 1) * (0.7 + Math.random() * 0.8)) : undefined;
    const { finishers, outcomes } = await runRace(pets.map((p) => p.controller), task, speeds);
    log(`race result: ${finishers.map((i) => pets[i]!.profile.name).join(" > ") || "nobody finished"} (${outcomes.join(", ")})`);
  } finally {
    racing = false;
  }
}

async function followClaude(on: boolean) {
  try {
    await (on ? claude.turnOn() : claude.turnOff());
    pets[0]?.controller.say(
      on
        ? t("接好了!去用 Claude Code 吧,我會跟著演", "All set! Go use Claude Code and I'll act it out")
        : t("好,我不看你的 Claude Code 了", "Okay, I'll stop watching your Claude Code"),
    );
  } catch (err) {
    log(`Claude Code hooks: ${err}`);
    const failed = t("沒有改成功,Claude Code 的設定維持原樣。", "That didn't work. Your Claude Code settings are unchanged.");
    dialog.showErrorBox("Kanban Musume", `${failed}\n\n${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Asked once, and only if Claude Code has been used here: it edits a file that isn't ours. */
async function offerClaude() {
  if (config.claudeCodeAsked || !existsSync(dirname(claudeSettingsPath()))) return;
  const { response } = await dialog.showMessageBox({
    type: "question",
    title: "Kanban Musume",
    message: t("要讓角色跟著你平常用的 Claude Code 演嗎?", "Should your pet act out the Claude Code you already use?"),
    detail: t(
      `Claude 讀檔她就看書,改程式她就打字,要你准許時她會舉牌問你。\n\n` +
        `這會在 ${claudeSettingsPath()} 加上幾個 hooks(原檔會先備份,你原本的設定不變)。` +
        `你的提示詞和檔案內容不會傳給桌寵。之後可以在右鍵選單關掉。`,
      `When Claude reads a file she reads a book, when it edits code she types, and when it needs your permission she holds up a sign.\n\n` +
        `This adds a few hooks to ${claudeSettingsPath()} (the file is backed up first, and your own settings stay as they are). ` +
        `Your prompts and file contents are not sent to the pet. You can turn this off later in the right-click menu.`,
    ),
    buttons: [t("好", "Yes"), t("先不要", "Not now")],
    defaultId: 0,
    cancelId: 1,
  });
  config.claudeCodeAsked = true;
  await saveConfig(config);
  if (response === 0) await followClaude(true);
}

async function setSkin(pet: PetWindow, id: string) {
  await pet.setSkin(id, log);
  await saveConfig(config);
}

export async function petMenu(pet: PetWindow): Promise<MenuItemConstructorOptions[]> {
  const c = pet.controller;
  const skins = await listSkins(skinDirs());
  return [
    { label: t(`${pet.profile.name}(${pet.profile.agent})`, `${pet.profile.name} (${pet.profile.agent})`), enabled: false },
    { label: t("餵任務…", "Give a task…"), click: () => pet.send("pet:open-input", "feed") },
    { label: t("示範表演 (/demo)", "Play a demo (/demo)"), enabled: !c.busy, click: () => void c.feed("/demo") },
    { label: t("示範失敗 (/fail)", "Play a failure (/fail)"), enabled: !c.busy, click: () => void c.feed("/fail") },
    { label: t("接力賽示範 (/flow)", "Play a relay (/flow)"), enabled: !c.busy, click: () => void c.feed("/flow /demo >> /demo") },
    { label: t("取消目前任務", "Cancel the current task"), enabled: c.busy, click: () => void c.cancel() },
    {
      label: t("外表", "Look"),
      submenu: [
        ...skins.map(
          (s): MenuItemConstructorOptions => ({
            label: s.type === "pixel" ? s.name : t(`${s.name}(${s.type === "atlas" ? "角色包" : "圖片"})`, `${s.name} (${s.type === "atlas" ? "pet pack" : "pictures"})`),
            type: "radio",
            checked: pet.skin.id === s.id,
            click: () => void setSkin(pet, s.id),
          }),
        ),
        { type: "separator" },
        { label: t("打開外表資料夾…", "Open the looks folder…"), click: () => void openSkinsFolder() },
      ],
    },
    { label: t("寵物日記", "Diary"), click: () => pet.send("pet:show-diary", c.diary) },
    { label: t("睡覺", "Sleep"), click: () => c.interact("sleep") },
    { label: t("叫醒", "Wake up"), click: () => c.interact("wake") },
    ...(pet.index > 0 ? [{ label: t("送走這隻", "Send this pet away"), click: () => void removePet(pet) }] : []),
  ];
}

/** Each language under its own name, so you can find yours from the other one. */
const LANGUAGES = (): [LangSetting, string][] => [
  ["auto", t("跟著系統", "Same as the system")],
  ["zh-TW", "繁體中文"],
  ["en", "English"],
];

export async function appMenu(): Promise<MenuItemConstructorOptions[]> {
  return [
    { label: t("跟著我的 Claude Code 演", "Follow my Claude Code"), type: "checkbox", checked: await claude.isOn(), click: (i) => void followClaude(i.checked) },
    { label: t("比賽:同一個任務丟給全部…", "Race: one task for every pet…"), enabled: !racing, click: () => pets[0]?.send("pet:open-input", "race") },
    { label: t("新增一隻寵物", "Add a pet"), click: () => void addPet() },
    {
      label: t("大小", "Size"),
      submenu: SCALES.map((s) => ({
        label: `${Math.round(s * 100)}%`,
        type: "radio" as const,
        checked: config.scale === s,
        click: () => void updateSettings({ scale: s }),
      })),
    },
    { label: t("永遠在最上層", "Always on top"), type: "checkbox", checked: config.alwaysOnTop, click: (i) => void updateSettings({ alwaysOnTop: i.checked }) },
    { label: t("唸出台詞 (TTS)", "Read lines aloud (TTS)"), type: "checkbox", checked: config.tts, click: (i) => void updateSettings({ tts: i.checked }) },
    {
      label: t("自由走動・互動", "Wander and chat"),
      type: "checkbox",
      checked: config.wander,
      click: (i) => {
        void updateSettings({ wander: i.checked });
        if (!i.checked) pets.forEach((p) => p.stopWalking());
      },
    },
    {
      label: process.platform === "win32"
          ? t("玩遊戲時縮到角落", "Shrink into a corner during games")
          : t("玩遊戲時縮到角落(只支援 Windows)", "Shrink into a corner during games (Windows only)"),
      type: "checkbox",
      checked: config.gameMode,
      enabled: process.platform === "win32",
      click: (i) => void updateSettings({ gameMode: i.checked }),
    },
    {
      label: "Language / 語言",
      submenu: LANGUAGES().map(([value, label]) => ({
        label,
        type: "radio" as const,
        checked: config.language === value,
        click: () => void updateSettings({ language: value }),
      })),
    },
    { label: t("打開設定資料夾…", "Open the settings folder…"), click: () => void shell.openPath(dirname(skinsDir())) },
    { type: "separator" },
    { label: t("離開", "Quit"), click: () => app.quit() },
  ];
}

async function openSkinsFolder() {
  await mkdir(skinsDir(), { recursive: true });
  await shell.openPath(skinsDir());
}

async function trayMenu() {
  const perPet = await Promise.all(pets.map(async (p) => ({ label: p.profile.name, submenu: await petMenu(p) })));
  return Menu.buildFromTemplate([...perPet, { type: "separator" }, ...(await appMenu())]);
}

/** 16×16 yellow dot drawn in code so the repo needs no binary assets. */
function trayIcon() {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - 7.5, y - 8.5);
      const i = (y * size + x) * 4;
      if (d < 6.5) buf.set(d > 5.5 ? [0x20, 0x30, 0x40, 255] : [0x3c, 0xd2, 0xff, 255], i); // BGRA
    }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function wireIpc() {
  ipcMain.on("pet:prompt", (e, text: string, mode: string) => {
    const pet = petFor(e);
    if (!pet) return;
    if (mode === "race") void startRace(String(text));
    else void pet.controller.feed(String(text));
  });
  ipcMain.on("pet:answer", (e, id: string, decision: string) =>
    petFor(e)?.controller.answer(String(id), decision === "allow" ? "allow" : "reject"),
  );
  ipcMain.on("pet:interact", (e, action: string, zone: unknown) => {
    const where = zone === "head" || zone === "cheek" || zone === "body" ? zone : undefined;
    if (action === "pet" || action === "sleep" || action === "wake") petFor(e)?.controller.interact(action, where);
  });
  ipcMain.on("pet:click-through", (e, on: boolean) => petFor(e)?.win.setIgnoreMouseEvents(Boolean(on), { forward: true }));
  ipcMain.on("pet:drag-start", (e) => petFor(e)?.dragStart());
  ipcMain.on("pet:drag-move", (e) => petFor(e)?.dragMove());
  ipcMain.on("pet:drag-end", (e) => void petFor(e)?.dragEnd());
  ipcMain.on("pet:context-menu", async (e) => {
    const pet = petFor(e);
    if (!pet) return;
    Menu.buildFromTemplate([...(await petMenu(pet)), { type: "separator" }, ...(await appMenu())]).popup({ window: pet.win });
  });
}

async function boot() {
  applyLanguage("auto"); // a first run names its pet while loading the config
  config = await loadConfig();
  applyLanguage(config.language);
  for (let i = 0; i < config.pets.length; i++) await spawnPet(i);
  wireIpc();

  if (!SMOKE) {
    tray = new Tray(trayIcon());
    tray.setToolTip("Kanban Musume");
    tray.on("click", async () => tray?.popUpContextMenu(await trayMenu()));
  }

  setInterval(() => {
    claude.tick();
    pets.forEach((p) => p.controller.tick());
  }, 250);
  setInterval(() => pets.forEach((p) => void p.persist()), 30_000);
  // Smoke runs drive ambient scenes themselves; random strolls would break their checks.
  if (!SMOKE) {
    watch = startGameWatch({
      games: config.gameProcesses,
      onGaming: (on, why) => {
        log(`game mode ${on ? "on" : "off"} (${why})`);
        applyGameMode();
      },
      log,
    });
    startAmbient(() => pets, () => config.wander, log, () => ({ userTyping: Boolean(watch?.typing) }));
  }

  if (SMOKE) {
    const { runSmoke } = await import("./smoke.js");
    void runSmoke();
    return;
  }
  if (await claude.isOn()) await claude.listen().catch((err) => log(`Claude Code hooks: ${err}`));
  else if (!DEMO) void offerClaude();
  if (DEMO) void pets[0]!.loaded.then(() => setTimeout(() => void pets[0]!.controller.feed("/demo"), 800));
}

if (!SMOKE && !app.requestSingleInstanceLock()) app.quit();
else {
  app.whenReady().then(boot);
  let quitting = false;
  app.on("before-quit", (e) => {
    if (quitting) return;
    quitting = true;
    e.preventDefault();
    watch?.stop();
    void Promise.allSettled([claude.close(), ...pets.map((p) => p.dispose())]).then(() => app.quit());
  });
  app.on("window-all-closed", () => app.quit());
}
