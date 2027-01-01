// Copies the bundled pets (pets/<id>/pet.json + spritesheet.webp) into Codex,
// so the same Hikari / Nozomi packs work as Codex app pets too.
//
//   node scripts/install-codex-pets.mjs [hikari nozomi] [--force] [--codex-home <dir>]

import { copyFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const force = args.includes("--force");
const homeFlag = args.indexOf("--codex-home");
const codexHome = homeFlag >= 0 ? args[homeFlag + 1] : (process.env.CODEX_HOME ?? join(homedir(), ".codex"));
const wanted = args.filter((a, i) => !a.startsWith("--") && i !== homeFlag + 1);

const exists = (p) => stat(p).then(() => true, () => false);
const all = (await readdir(join(root, "pets"), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
const json = (id, file) => readFile(join(root, "pets", id, file), "utf8").then(JSON.parse, () => null);
/** Codex reads the standard 11-row sheet: not picture folders, and not sheets with extra rows. */
const fitsCodex = async (id) => Boolean((await json(id, "pet.json"))?.spritesheetPath) && !(await json(id, "skin.json"))?.rows;
const ids = [];
for (const id of wanted.length ? wanted : all) if (wanted.length || (await fitsCodex(id))) ids.push(id);

let failed = false;
for (const id of ids) {
  if (!all.includes(id)) {
    console.error(`✗ ${id}: no such pet in pets/ (have: ${all.join(", ")})`);
    failed = true;
    continue;
  }
  if (!(await fitsCodex(id))) {
    console.error(`✗ ${id}: not in the format Codex reads`);
    failed = true;
    continue;
  }
  const manifest = await json(id, "pet.json");
  const target = join(codexHome, "pets", id);
  if ((await exists(target)) && !force) {
    console.error(`✗ ${id}: ${target} already exists (use --force to replace)`);
    failed = true;
    continue;
  }
  await mkdir(target, { recursive: true });
  for (const file of ["pet.json", manifest.spritesheetPath]) await copyFile(join(root, "pets", id, file), join(target, file));
  console.log(`✓ ${manifest.displayName} → ${target}`);
}
if (!failed) console.log("Pick the pet in Codex settings (restart Codex if it doesn't show up).");
process.exit(failed ? 1 : 0);
