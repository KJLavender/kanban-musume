import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { chatLines, mumblesFor, planAmbient, type AmbientPet } from "../src/core/ambient.js";
import { PetBrain } from "../src/core/brain.js";
import type { PetState } from "../src/core/events.js";
import { resolveLang, setLang } from "../src/core/i18n.js";
import * as lines from "../src/core/lines.js";
import { listSkins, loadSkin, PIXEL_SKINS, POSES } from "../src/core/skins.js";
import { newPetProfile, normalizeConfig, type PetProfile } from "../src/main/config.js";
import { helloFor } from "../vscode/src/rotation.js";

const CHINESE = /[\u3040-\u30ff\u4e00-\u9fff]/;
const CHARACTERS = ["noren", "caret", "kaji", "hikari", "nozomi", "deepseek", "flandre", "remilia", "miku", "my-cat"];
/** Every choice a picker can make, by sweeping the random number. */
const sweep = <T>(f: (rng: () => number) => T): T[] => Array.from({ length: 40 }, (_, i) => f(() => i / 40));

afterEach(() => setLang("zh-TW"));

describe("language", () => {
  it("follows the system unless one is picked", () => {
    expect(["zh-TW", "zh-Hant-TW", "zh-CN", "zh"].map((l) => resolveLang("auto", l))).toEqual(Array(4).fill("zh-TW"));
    expect(["en-US", "ja", "de-DE", ""].map((l) => resolveLang("auto", l))).toEqual(Array(4).fill("en"));
    expect(resolveLang("en", "zh-TW")).toBe("en");
    expect(resolveLang("zh-TW", "en-US")).toBe("zh-TW");
  });

  it("is saved in the config, and anything unknown means auto", () => {
    expect(normalizeConfig({ language: "en" }).language).toBe("en");
    expect(normalizeConfig({ language: "klingon" }).language).toBe("auto");
    expect(normalizeConfig({}).language).toBe("auto");
  });

  it("every line has an English version", () => {
    setLang("en");
    const said = [
      ...POSES.flatMap((p: PetState) => sweep((r) => [lines.lineFor(p, r), lines.lineFor(p, r, "a.ts")]).flat()),
      ...(["head", "cheek", "body"] as const).flatMap((z) => sweep((r) => lines.touchLine(z, r))),
      ...sweep(lines.petLine),
      ...sweep(lines.annoyedLine),
      lines.levelUpLine(2),
      lines.planLine(3),
      lines.toolFailedLine("npm test"),
      lines.tiredLine(),
      lines.raceWinLine(),
      lines.raceWinLevelUpLine(2),
      lines.raceLoseLine(2, 3),
      lines.relayLine(1, 2, "read the README"),
      ...CHARACTERS.flatMap((c) => [helloFor(c), ...mumblesFor(c)]),
      ...CHARACTERS.flatMap((a) => CHARACTERS.flatMap((b) => sweep((r) => chatLines({ name: a, skin: a }, { name: b, skin: b }, r)).flat())),
    ].filter((l) => l !== null);
    expect(said.filter((l) => CHINESE.test(l))).toEqual([]);
  });

  it("idle chatter and cheering are in English too", () => {
    setLang("en");
    const pet: AmbientPet = { name: "Noren", x: 500, width: 320, area: { x: 0, width: 1920 }, free: true, cursorOver: false, cursorNear: true, skin: "noren" };
    for (let i = 0; i < 400; i++) {
      const act = planAmbient([pet], Math.random, { userTyping: i % 2 === 0 });
      if (act && "line" in act) expect(act.line).not.toMatch(CHINESE);
    }
  });

  it("switching applies to the very next line", () => {
    const b = new PetBrain(0, { rng: () => 0 });
    b.interact("pet", 0);
    expect(b.snapshot().line).toMatch(CHINESE);
    setLang("en");
    b.interact("pet", 1);
    expect(b.snapshot().line).toBe("Hehe ♥");
  });

  it("new pets and every bundled look have English names", async () => {
    setLang("en");
    const pets: PetProfile[] = [];
    for (let i = 0; i < 8; i++) pets.push(newPetProfile(pets));
    expect(pets.map((p) => p.name).slice(0, 3)).toEqual(["Noren", "Caret", "Kaji"]);
    const names = [...pets.map((p) => p.name), ...(await listSkins("pets")).map((s) => s.name)];
    expect(names.length).toBeGreaterThan(8 + Object.keys(PIXEL_SKINS).length);
    expect(names.filter((n) => CHINESE.test(n))).toEqual([]);
    expect((await loadSkin("pets", "noren")).name).toBe("Noren");
  });

  it("a skin without an English name keeps the one it has", async () => {
    setLang("en");
    const dir = await mkdtemp(join(tmpdir(), "skins-"));
    await mkdir(join(dir, "cat"));
    await writeFile(join(dir, "cat", "idle.png"), "x");
    await writeFile(join(dir, "cat", "skin.json"), JSON.stringify({ name: "貓" }));
    expect((await listSkins(dir)).find((s) => s.id === "cat")?.name).toBe("貓");
  });
});
