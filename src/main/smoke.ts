// --smoke: drives the real Electron app through every feature, screenshots
// each step into smoke-out/, and exits 1 if any check fails.
// Runs against a temp ACP_PET_HOME, never your real save.

import { spawn } from "node:child_process";
import { app, nativeImage, screen } from "electron";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PetEvent } from "../core/events.js";
import { CODEX_ATLAS, listSkins } from "../core/skins.js";
import { HOOK_SCRIPT } from "../core/claude-settings.js";
import { petHome, skinDirs, skinsDir } from "./config.js";
import { perform } from "./ambient-driver.js";
import { addPet, appMenu, claude, config, log, petMenu, pets, startRace, updateSettings } from "./main.js";
import { WIN_H, WIN_W, type PetWindow } from "./pet-window.js";

const outDir = join(process.cwd(), "smoke-out");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const checks: { name: string; ok: boolean; detail: string }[] = [];
let shotNo = 0;

function check(name: string, ok: boolean, detail = "") {
  checks.push({ name, ok, detail });
  log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function shot(pet: PetWindow, label: string, delay = 450) {
  await sleep(delay);
  const img = await pet.win.webContents.capturePage();
  await writeFile(join(outDir, `${String(++shotNo).padStart(2, "0")}-${label}.png`), img.toPNG());
}

const evalIn = <T>(pet: PetWindow, js: string) => pet.win.webContents.executeJavaScript(js) as Promise<T>;

/** Auto-click the permission sign: "alternate" = allow, reject, allow…; "allow" = always. */
let answerPolicy: "alternate" | "allow" = "alternate";
let answered = 0;
const seenAsks = new Set<string>();
function autoAnswer() {
  for (const p of pets) {
    const ask = p.controller.brain.snapshot().permission;
    if (!ask || ask.inTerminal || seenAsks.has(`${p.profile.id}:${ask.id}`)) continue;
    seenAsks.add(`${p.profile.id}:${ask.id}`);
    const decision = answerPolicy === "allow" || answered++ % 2 === 0 ? "allow" : "reject";
    setTimeout(() => p.controller.answer(ask.id, decision), 700);
  }
}

/** BGRA bitmap → PNG, so the test skins need no binary fixtures. */
function png(w: number, h: number, paint: (x: number, y: number) => [number, number, number, number]) {
  const buf = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = paint(x, y);
      buf.set([b, g, r, a], (y * w + x) * 4);
    }
  return nativeImage.createFromBitmap(buf, { width: w, height: h }).toPNG();
}

const blob = (rgb: [number, number, number]) => (x: number, y: number): [number, number, number, number] =>
  Math.hypot(x - 48, y - 52) < 40 ? [...rgb, 255] : Math.hypot(x - 48, y - 52) < 44 ? [40, 40, 40, 255] : [0, 0, 0, 0];

async function writeTestSkins() {
  const imgDir = join(skinsDir(), "test-images");
  await mkdir(imgDir, { recursive: true });
  await writeFile(join(imgDir, "skin.json"), JSON.stringify({ name: "測試圖片" }));
  await writeFile(join(imgDir, "idle.png"), png(96, 96, blob([255, 210, 60])));
  await writeFile(join(imgDir, "working.png"), png(96, 96, blob([90, 160, 255])));
  await writeFile(join(imgDir, "happy.png"), png(96, 96, blob([255, 120, 170])));

  const codexDir = join(skinsDir(), "test-codex");
  await mkdir(codexDir, { recursive: true });
  const { columns, rowsCount, cellWidth: cw, cellHeight: ch } = CODEX_ATLAS;
  const rowColors: [number, number, number][] = [
    [255, 210, 60], [90, 160, 255], [90, 200, 120], [255, 140, 60], [255, 120, 170],
    [150, 150, 150], [180, 120, 255], [60, 200, 200], [240, 90, 90],
  ];
  await writeFile(
    join(codexDir, "spritesheet.png"),
    png(columns * cw, rowsCount * ch, (x, y) => {
      const row = Math.floor(y / ch);
      const col = Math.floor(x / cw);
      const cx = (x % cw) - cw / 2;
      const cy = (y % ch) - ch / 2 - col * 3; // bob a little per frame
      return Math.hypot(cx, cy) < 70 ? [...rowColors[row]!, 255] : [0, 0, 0, 0];
    }),
  );
  await writeFile(join(codexDir, "pet.json"), JSON.stringify({ id: "test-codex", displayName: "測試角色包", spritesheetPath: "spritesheet.png" }));
}

/** Pose the pet directly through its brain, without running a whole script. */
function drive(pet: PetWindow, events: PetEvent[]) {
  // Back-date each event past the dwell time so they all take effect now.
  const now = Date.now();
  events.forEach((ev, i) => pet.controller.brain.handle(ev, now - (events.length - i) * 2000));
  pet.controller.tick();
}

async function scenarioPoses(pet: PetWindow) {
  const seen: string[] = [];
  const timer = setInterval(() => {
    const s = pet.controller.brain.snapshot().state;
    if (seen.at(-1) !== s) {
      seen.push(s);
      void shot(pet, `pose-${s}`);
    }
  }, 100);
  // One XP short of level 2 so /demo levels up.
  pet.controller.brain.needs.xp = 45;
  await pet.controller.feed("/demo");
  await sleep(4500);
  await pet.controller.feed("/fail");
  await sleep(4500);
  pet.controller.interact("sleep");
  await sleep(1200);
  clearInterval(timer);
  const expected = ["thinking", "reading", "tugging", "typing", "sulking", "levelup", "hammering", "sick", "sleeping"];
  const missing = expected.filter((s) => !seen.includes(s));
  check("poses: every pose shows up", missing.length === 0, missing.length ? `missing ${missing.join(", ")}` : seen.join(" → "));
  pet.controller.interact("wake");
}

async function scenarioSkins(pet: PetWindow) {
  await writeTestSkins();
  const reading: PetEvent[] = [
    { type: "turn_start", prompt: "skin test" },
    { type: "tool", id: `skin-${Date.now()}`, kind: "read", title: "Read a.ts", paths: ["a.ts"] },
  ];

  await pet.setSkin("mint", log);
  drive(pet, reading);
  await shot(pet, "skin-mint-reading", 600);
  check("skin: built-in recolor applies", (await evalIn<string>(pet, "document.body.dataset.skin")) === "pixel:mint");

  await pet.setSkin("test-images", log);
  await sleep(300);
  const img = await evalIn<{ skin: string; w: number; badge: string; hidden: boolean }>(
    pet,
    `({ skin: document.body.dataset.skin, w: document.getElementById("pet-img").naturalWidth,
        badge: document.getElementById("badge").textContent, hidden: document.getElementById("pet-img").classList.contains("hidden") })`,
  );
  await shot(pet, "skin-images-reading");
  check("skin: image folder loads", img.skin === "images:test-images" && img.w === 96 && !img.hidden, JSON.stringify(img));
  check("skin: a pose with its own picture (reading → working.png) needs no badge", img.badge === "", img.badge);
  pet.controller.brain.askPermission({ id: "badge-sign", title: "x", deadline: Date.now() + 60_000 });
  pet.controller.tick();
  await sleep(300);
  const generic = await evalIn<string>(pet, `document.getElementById("badge").textContent`);
  check("skin: a pose with no picture (tugging → idle.png) gets a badge", generic === "🪧", generic);
  pet.controller.brain.resolvePermission("badge-sign", "allow", Date.now());
  const working = await evalIn<boolean>(pet, `document.getElementById("pet-img").src.length > 100`);
  check("skin: missing pose falls back (reading → working.png)", working);

  await pet.setSkin("test-codex", log);
  await sleep(500);
  const alpha = await evalIn<number>(
    pet,
    `(() => { const c = document.getElementById("pet"); return c.getContext("2d").getImageData(c.width/2, c.height/2, 1, 1).data[3]; })()`,
  );
  await shot(pet, "skin-codex-reading");
  check("skin: Codex pet atlas draws frames", alpha > 0 && (await evalIn<string>(pet, "document.body.dataset.skin")) === "atlas:test-codex", `alpha=${alpha}`);

  // ACP_PET_SMOKE_REAL_SKIN=<folder in skins/>: screenshot a real pet pack in every pose.
  const real = process.env.ACP_PET_SMOKE_REAL_SKIN;
  if (real) {
    await pet.setSkin(real, log);
    check(`skin: real pack "${real}" loads`, pet.skin.id === real && pet.skin.type !== "pixel", pet.skin.type);
    drive(pet, [{ type: "turn_end", outcome: "completed" }]);
    const poses: [string, PetEvent[]][] = [
      ["idle", []],
      ["reading", [{ type: "turn_start", prompt: "real" }, { type: "tool", id: "r1", kind: "read", title: "Read a.ts", paths: ["a.ts"] }]],
      ["typing", [{ type: "tool", id: "r2", kind: "edit", title: "Edit a.ts", paths: ["a.ts"] }]],
      ["hammering", [{ type: "tool", id: "r3", kind: "execute", title: "npm test" }]],
      ["sick", [{ type: "turn_end", outcome: "failed" }]],
    ];
    await shot(pet, `real-${real}-idle`, 900);
    for (const [label, evs] of poses.slice(1)) {
      drive(pet, evs);
      await shot(pet, `real-${real}-${label}`, 900);
    }
    pet.controller.brain.askPermission({ id: "real-sign", kind: "execute", title: "npm test", detail: "$ npm test", deadline: Date.now() + 60_000 });
    pet.controller.tick();
    await shot(pet, `real-${real}-tugging`, 900);
    pet.controller.brain.resolvePermission("real-sign", "allow", Date.now());
  }

  await pet.setSkin("does-not-exist", log);
  check("skin: unknown skin falls back to the chick", pet.skin.id === "chick");

  drive(pet, [{ type: "turn_end", outcome: "completed" }]);
  await pet.setSkin("chick", log);
}

/** Our own mascots: each pose comes from its own row, with no emoji badge. */
async function scenarioMascots(pet: PetWindow) {
  for (const id of ["noren", "caret", "kaji"]) {
    await pet.setSkin(id, log);
    check(`mascots: ${id} loads from the bundled pets folder`, pet.skin.id === id && pet.skin.type === "atlas");
    const tool = (kind: "read" | "edit" | "execute" | "fetch") => () =>
      drive(pet, [{ type: "turn_start", prompt: id }, { type: "tool", id: `${id}-${kind}`, kind, title: kind, paths: ["a.ts"] }]);
    const steps: [string, () => void][] = [
      ["thinking", () => drive(pet, [{ type: "turn_start", prompt: id }])],
      ["reading", tool("read")],
      ["typing", tool("edit")],
      ["hammering", tool("execute")],
      ["peeking", tool("fetch")],
      ["sick", () => drive(pet, [{ type: "turn_end", outcome: "failed" }])],
    ];
    const wrong: string[] = [];
    for (const [pose, step] of steps) {
      step();
      await sleep(150);
      const seen = await evalIn<{ pose: boolean; badge: boolean; drawn: boolean }>(
        pet,
        `(() => { const c = document.getElementById("pet");
          return { pose: document.getElementById("art").classList.contains("pose-${pose}"),
            badge: !document.getElementById("badge").classList.contains("hidden"),
            drawn: c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v) => v > 0) }; })()`,
      );
      if (!seen.pose || seen.badge || !seen.drawn) wrong.push(`${pose} ${JSON.stringify(seen)}`);
      await shot(pet, `mascots-${id}-${pose}`, 250);
    }
    check(`mascots: ${id} acts out every pose herself`, wrong.length === 0, wrong.join("; "));
  }
  await pet.setSkin("chick", log);
}

/** The bundled Blue Archive twins: every agent pose plus the v2 look-around. */
async function scenarioTwins(pet: PetWindow) {
  for (const id of ["hikari", "nozomi"]) {
    await pet.setSkin(id, log);
    check(`twins: ${id} loads from the bundled pets folder as v2`, pet.skin.id === id && pet.skin.type === "atlas" && pet.skin.look);
    const steps: [string, () => void][] = [
      ["reading", () => drive(pet, [{ type: "turn_start", prompt: id }, { type: "tool", id: `${id}-r`, kind: "read", title: "Read a.ts", paths: ["a.ts"] }])],
      ["typing", () => drive(pet, [{ type: "tool", id: `${id}-e`, kind: "edit", title: "Edit a.ts", paths: ["a.ts"] }])],
      ["tugging", () => {
        pet.controller.brain.askPermission({ id: `${id}-sign`, kind: "execute", title: "npm test", detail: "$ npm test", deadline: Date.now() + 60_000 });
        pet.controller.tick();
      }],
      ["happy", () => {
        pet.controller.brain.resolvePermission(`${id}-sign`, "allow", Date.now());
        drive(pet, [{ type: "turn_end", outcome: "completed" }]);
      }],
      ["sick", () => drive(pet, [{ type: "turn_start", prompt: id }, { type: "turn_end", outcome: "failed" }])],
    ];
    for (const [label, step] of steps) {
      step();
      await shot(pet, `twins-${id}-${label}`, 700);
    }
    // back to idle, then point the look-around at frame 4 (90°, to the right)
    drive(pet, [{ type: "turn_start", prompt: id }, { type: "turn_end", outcome: "cancelled" }]);
    await sleep(4500);
    pet.trackCursor = false;
    pet.send("pet:look", 4);
    await shot(pet, `twins-${id}-look-right`, 400);
    const look = await evalIn<string>(pet, "document.body.dataset.look");
    check(`twins: ${id} turns to look at the cursor when idle`, look === "4" && pet.controller.brain.snapshot().state === "idle", `look=${look}`);
    pet.trackCursor = true;
    const size = await evalIn<{ w: number; h: number; render: string }>(
      pet,
      `(() => { const c = document.getElementById("pet"); const r = c.getBoundingClientRect();
        return { w: r.width, h: r.height, render: getComputedStyle(c).imageRendering }; })()`,
    );
    check(`twins: ${id} is shown at native 192×208 (no blurry resampling)`, size.w === 192 && size.h === 208, JSON.stringify(size));
  }
  await pet.setSkin("hikari-pixel", log);
  await shot(pet, "twins-hikari-pixel", 500);
  const pixel = await evalIn<string>(pet, `getComputedStyle(document.getElementById("pet")).imageRendering`);
  check("twins: the pixel version scales with sharp pixels", pixel === "pixelated", pixel);
  await pet.setSkin("chick", log);
}

async function scenarioScale(pet: PetWindow) {
  await updateSettings({ scale: 1.5 });
  await sleep(400);
  const [w, h] = pet.win.getSize();
  const zoom = pet.win.webContents.getZoomFactor();
  await shot(pet, "scale-150");
  // macOS doesn't let a window be taller than the screen.
  const room = process.platform === "darwin" ? screen.getDisplayMatching(pet.win.getBounds()).workArea.height : Infinity;
  const tall = Math.min(WIN_H * 1.5, room);
  check("scale: window and content grow to 150%", w === WIN_W * 1.5 && h === tall && zoom === 1.5, `${w}×${h} (room for ${room}) zoom ${zoom}`);
  await updateSettings({ scale: 1 });
  await updateSettings({ alwaysOnTop: false });
  check("always-on-top can be turned off", !pet.win.isAlwaysOnTop());
  await updateSettings({ alwaysOnTop: true });
  check("always-on-top can be turned back on", pet.win.isAlwaysOnTop());
}

async function scenarioTts(pet: PetWindow) {
  await updateSettings({ tts: true });
  await sleep(200);
  pet.controller.brain.say("測試說話 `npm test` 🎉");
  pet.controller.tick();
  await sleep(400);
  const spoken = await evalIn<string | undefined>(pet, "document.body.dataset.spoken");
  check("tts: bubble line is spoken (backticks/emoji stripped)", spoken === "測試說話 npm test", String(spoken));
  await updateSettings({ tts: false });
}

async function scenarioRelay(pet: PetWindow) {
  answerPolicy = "allow";
  const steps = new Set<string>();
  const timer = setInterval(() => {
    const p = pet.controller.brain.snapshot().progress;
    if (p) steps.add(`${p.step}/${p.total}`);
  }, 50);
  let shotTaken = false;
  const shooter = setInterval(() => {
    if (!shotTaken && pet.controller.brain.snapshot().progress?.step === 2) {
      shotTaken = true;
      void shot(pet, "relay-leg-2", 100);
    }
  }, 50);
  const before = pet.controller.diary.length;
  const outcome = await pet.controller.feed("/flow /demo >> /fail >> /demo", { demoSpeed: 4 });
  clearInterval(timer);
  clearInterval(shooter);
  const legs = pet.controller.diary.slice(before).map((d) => d.prompt);
  check("relay: legs run in order with a progress badge", steps.has("1/3") && steps.has("2/3"), [...steps].join(", "));
  check("relay: stops at the failed leg", outcome === "failed" && !steps.has("3/3") && legs.length === 2, `${outcome}; ${legs.join(" | ")}`);
  check("relay: progress badge clears afterwards", pet.controller.brain.snapshot().progress === null);
  await sleep(4500);
}

async function scenarioRace() {
  answerPolicy = "allow";
  const second = await addPet();
  await second.loaded;
  await sleep(500);
  check("multi-pet: second pet gets its own spot", second.win.getPosition()[0] !== pets[0]!.win.getPosition()[0]);
  check("multi-pet: second pet gets its own look", second.skin.id !== pets[0]!.skin.id, second.skin.id);
  await startRace("/demo");
  const lines = pets.map((p) => p.controller.brain.snapshot().line ?? "");
  await Promise.all(pets.map((p, i) => shot(p, `race-pet${i + 1}`, 200)));
  const winners = lines.filter((l) => l.includes("第一名")).length;
  const losers = lines.filter((l) => /第 2\/2 名/.test(l)).length;
  check("race: exactly one winner and one runner-up", winners === 1 && losers === 1, lines.join(" | "));
}

/** Ambient life with real windows: stroll, chat, interruption, and the hover layout fix. */
async function scenarioAmbient() {
  const [a, b] = [pets[0]!, pets[1]!];
  await sleep(4500); // let race reactions settle back to idle

  // hovering shows the stats panel; it must float, not push the pet into the bubble
  const artTop = (p: PetWindow) => evalIn<number>(p, `document.getElementById("art").getBoundingClientRect().top`);
  const before = await artTop(a);
  await evalIn(a, `document.getElementById("stats").classList.remove("hidden")`);
  const after = await artTop(a);
  await evalIn(a, `document.getElementById("stats").classList.add("hidden")`);
  check("hover: stats panel doesn't move the pet (text stays readable)", before === after, `${before} → ${after}`);

  const [x0] = a.win.getPosition();
  const walk = perform(pets, { kind: "wander", pet: 0, toX: x0! + 120 });
  await sleep(500);
  const walkingClass = await evalIn<boolean>(a, `document.getElementById("art").classList.contains("walking")`);
  await shot(a, "ambient-walking", 0);
  await walk;
  const [x1] = a.win.getPosition();
  const stopped = !(await evalIn<boolean>(a, `document.getElementById("art").classList.contains("walking")`));
  check("ambient: a stroll really moves the window and plays the walk", x1 === x0! + 120 && walkingClass && stopped, `${x0} → ${x1}`);

  await perform(pets, { kind: "chat", a: 0, b: 1, lines: ["ノゾミ,班表排好了嗎?", "還沒~"] });
  await sleep(300);
  const lines = [a.controller.brain.snapshot().line, b.controller.brain.snapshot().line];
  await Promise.all([shot(a, "ambient-chat-a", 0), shot(b, "ambient-chat-b", 0)]);
  check("ambient: two pets take turns talking", lines[0] === "ノゾミ,班表排好了嗎?" && lines[1] === "還沒~", lines.join(" | "));

  const [x2] = a.win.getPosition();
  const interrupted = perform(pets, { kind: "wander", pet: 0, toX: x2! + 400 });
  await sleep(300);
  a.controller.brain.askPermission({ id: "amb", title: "x", deadline: Date.now() + 60_000 });
  await interrupted;
  const [x3] = a.win.getPosition();
  check("ambient: work (a permission sign) stops a stroll on the spot", x3! > x2! && x3! < x2! + 400 && !a.walking, `${x2} → ${x3}`);
  check("ambient: a pet that is asking for permission is not free to wander", !a.isFree());
  a.controller.brain.resolvePermission("amb", "allow", Date.now());
}

/** Switch to English while running: menus, sign, stats, input box and diary, with no Chinese left. */
async function scenarioEnglish(pet: PetWindow) {
  await sleep(4500); // let earlier reactions settle
  await updateSettings({ language: "en" });
  await pet.setSkin("noren", log);
  await sleep(300);
  const chinese = /[\u3040-\u30ff\u4e00-\u9fff]/;
  type Item = { label?: string; submenu?: unknown };
  const labels = (items: Item[]): string[] =>
    items.flatMap((i) => [i.label ?? "", ...(Array.isArray(i.submenu) ? labels(i.submenu as Item[]) : [])]);
  // The language menu shows each language in its own name; the test skins have Chinese names.
  const menu = labels([...(await petMenu(pet)), ...(await appMenu())].filter((i) => !i.label?.startsWith("Language")));
  const left = menu.filter((l) => chinese.test(l) && !l.startsWith("測試") && !l.startsWith(pet.profile.name));
  check("english: the menus have no Chinese left", left.length === 0 && menu.includes("Quit"), left.join(" | "));

  pet.controller.brain.askPermission({ id: "en-sign", title: "Edit src/utils.ts", detail: "line\n".repeat(12), deadline: Date.now() + 60_000 });
  pet.controller.tick();
  await sleep(700);
  await evalIn(pet, `document.getElementById("stats").classList.remove("hidden")`);
  await shot(pet, "english-sign", 0);
  const fits = () => evalIn<boolean>(
    pet,
    `[...document.querySelectorAll(".sign-row > *")].every((e) => e.offsetHeight < 36 && e.scrollWidth <= e.clientWidth + 1)
      && document.querySelector(".sign-row").scrollWidth <= document.querySelector(".sign-row").clientWidth`,
  );
  const withTimer = await fits();
  pet.controller.brain.askPermission({ id: "en-sign-2", title: "my-app:Bash", detail: "$ npm test", deadline: Date.now() + 60_000, inTerminal: true });
  pet.controller.tick();
  await shot(pet, "english-sign-terminal", 300);
  const inTerminal = await fits();
  check("english: the sign's buttons and timer fit on one line", withTimer && inTerminal, `timer ${withTimer}, terminal ${inTerminal}`);
  pet.controller.brain.resolvePermission("en-sign-2", "allow", Date.now());
  pet.controller.tick();
  pet.send("pet:show-diary", []);
  pet.send("pet:open-input", "feed");
  await shot(pet, "english-diary-input", 300);
  const text = await evalIn<string>(
    pet,
    // not the name tag (names stay as they were saved), nor the hidden bubble with a line from before the switch
    `(() => { const c = document.getElementById("stage").cloneNode(true); c.querySelector("#name-tag").remove(); c.querySelector("#bubble").remove();
      return c.textContent + c.querySelector("#feed-input").placeholder; })()`,
  );
  check("english: the window has no Chinese left", !chinese.test(text) && text.includes("Allow"), text.replace(/\s+/g, " "));
  await evalIn(pet, `document.getElementById("diary").classList.add("hidden"); document.getElementById("stats").classList.add("hidden"); document.getElementById("feed-input").blur()`);

  const said = new Set<string>();
  const timer = setInterval(() => said.add(pet.controller.brain.snapshot().line ?? ""), 50);
  answerPolicy = "allow";
  await pet.controller.feed("/demo", { demoSpeed: 4 });
  await sleep(300);
  clearInterval(timer);
  await shot(pet, "english-done", 0);
  said.delete("");
  check("english: a whole demo is spoken in English", said.size > 2 && ![...said].some((l) => chinese.test(l)), [...said].join(" | "));
  await updateSettings({ language: "zh-TW" });
  await sleep(300);
  const back = await evalIn<string>(pet, `document.getElementById("allow").textContent`);
  check("english: switching back to Chinese works too", back === "准", back);
  await pet.setSkin("chick", log);
}

/** Runs the installed hook script like Claude Code does, and returns what it prints. */
function runHook(event: string, extra: object = {}): Promise<string> {
  const { KANBAN_MUSUME_PET: _, ...env } = process.env;
  const child = spawn("node", [join(petHome(), "hooks", HOOK_SCRIPT)], { env, windowsHide: true });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stdin.end(JSON.stringify({ hook_event_name: event, session_id: "smoke", cwd: "/code/my-app", ...extra }));
  return new Promise((r) => child.on("close", () => r(out)));
}

/** A Claude Code session in a terminal, up to clicking Allow on the real sign. */
async function scenarioClaudeCode(pet: PetWindow) {
  await sleep(4500); // let earlier reactions settle
  await claude.listen();
  const state = () => pet.controller.brain.snapshot().state;
  const bash = { tool_name: "Bash", tool_input: { command: `rm -rf dist\n${"echo cleaning\n".repeat(8)}npm run build` } };
  await runHook("UserPromptSubmit");
  await sleep(1300);
  await runHook("PreToolUse", { tool_name: "Read", tool_use_id: "h1", tool_input: { file_path: "/code/my-app/a.ts" } });
  await sleep(300);
  check("claude code: a Read in the terminal makes the pet read", state() === "reading", state());
  await shot(pet, "claude-reading", 0);

  const reply = runHook("PermissionRequest", bash);
  for (let i = 0; i < 40 && !pet.controller.brain.snapshot().permission; i++) await sleep(50);
  await sleep(200);
  const sign = await evalIn<{ shown: boolean; timer: string; more: boolean; held: boolean }>(
    pet,
    `({ shown: !document.getElementById("sign").classList.contains("hidden"), timer: document.getElementById("sign-timer").textContent,
        more: !document.getElementById("sign-more").classList.contains("hidden"), held: document.getElementById("allow").disabled })`,
  );
  check("claude code: the sign says the terminal works too, and to scroll", sign.shown && sign.more && sign.timer === "終端機也能回答", JSON.stringify(sign));
  check("claude code: a fresh sign ignores clicks for a moment", sign.held);
  await shot(pet, "claude-sign", 600);
  await evalIn(pet, `document.getElementById("allow").click()`);
  const out = await reply;
  check("claude code: clicking Allow answers the terminal", out.includes('"behavior":"allow"'), out);

  await runHook("Stop");
  await sleep(300);
  check("claude code: the end of the turn makes it happy", state() === "happy" || state() === "levelup", state());
  await claude.close();
}

async function scenarioGameMode(pet: PetWindow) {
  // Game mode parks the pet in a real screen corner; keep it invisible meanwhile.
  pet.win.setOpacity(0);
  const before = pet.win.getBounds();
  await updateSettings({ gameMode: true });
  pet.enterGameMode(config);
  await sleep(300);
  const small = pet.win.getBounds();
  const zoom = pet.win.webContents.getZoomFactor();
  const area = screen.getDisplayMatching(small).workArea;
  check(
    "game mode: shrinks to half size in the bottom corner",
    small.width === Math.round(before.width / 2) && zoom === 0.5 && small.y + small.height === area.y + area.height,
    `${before.width}×${before.height} → ${small.width}×${small.height} @${small.x},${small.y} zoom ${zoom}`,
  );
  check("game mode: the pet keeps still (not free to wander)", !pet.isFree(Date.now() + 120_000));
  pet.exitGameMode(config);
  await sleep(300);
  const back = pet.win.getBounds();
  pet.win.setOpacity(1);
  check(
    "game mode: leaving it restores size and place",
    back.x === before.x && back.y === before.y && back.width === before.width && back.height === before.height,
    `${back.width}×${back.height} @${back.x},${back.y}`,
  );
}

export async function runSmoke() {
  await mkdir(outDir, { recursive: true });
  const pet = pets[0]!;
  await pet.loaded;
  await updateSettings({ language: "zh-TW" }); // whatever this machine speaks, the checks below read Chinese
  const answering = setInterval(autoAnswer, 100);
  const scenarios: [string, () => Promise<void>][] = [
    ["poses", () => scenarioPoses(pet)],
    ["skins", () => scenarioSkins(pet)],
    ["mascots", () => scenarioMascots(pet)],
    ["twins", () => scenarioTwins(pet)],
    ["scale", () => scenarioScale(pet)],
    ["tts", () => scenarioTts(pet)],
    ["relay", () => scenarioRelay(pet)],
    ["race", () => scenarioRace()],
    ["ambient", () => scenarioAmbient()],
    ["claude code", () => scenarioClaudeCode(pet)],
    ["game mode", () => scenarioGameMode(pet)],
    ["english", () => scenarioEnglish(pet)],
  ];
  // ACP_PET_SMOKE_ONLY="poses,tts": run just these, so several runs can share the work.
  const only = process.env.ACP_PET_SMOKE_ONLY?.split(",");
  const bundled = new Set((await listSkins(skinDirs())).map((s) => s.id));
  for (const [name, run] of scenarios) {
    if (only && !only.includes(name)) continue;
    if (name === "twins" && !bundled.has("hikari")) {
      log("── skipped: twins (this package has no fan art)");
      continue;
    }
    log(`── scenario: ${name}`);
    try {
      await run();
    } catch (err) {
      check(`${name}: no crash`, false, err instanceof Error ? (err.stack ?? err.message) : String(err));
    }
  }
  clearInterval(answering);
  await sleep(600);
  const failed = checks.filter((c) => !c.ok);
  log(`${checks.length - failed.length}/${checks.length} checks passed`);
  log(failed.length ? `smoke FAILED: ${failed.map((c) => c.name).join("; ")}` : "smoke OK");
  app.exit(failed.length ? 1 : 0);
}
