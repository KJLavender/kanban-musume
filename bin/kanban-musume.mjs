#!/usr/bin/env node
// `npx kanban-musume`: starts the desktop pet and gives the terminal back.

import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);

if (args.includes("--help") || args.includes("-h")) {
  console.log(`Usage: kanban-musume [options]

  --demo      play a scripted demo, no agent needed
  --verbose   stay in this terminal and print what the pet sees
  --help      show this text

To quit the pet, right-click it or use its tray icon, and pick Quit (離開).`);
  process.exit(0);
}

// Importing electron downloads it on the first run (over 100 MB) and gives its path.
let electron;
try {
  electron = (await import("electron")).default;
} catch (err) {
  console.error(`Could not get Electron, which the pet runs on: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE; // set in some editors' terminals; it would start plain Node
const app = dirname(dirname(fileURLToPath(import.meta.url)));
const attached = args.includes("--verbose") || args.includes("--smoke");

/** On Windows a virus scanner can hold the freshly unpacked program for a moment (EBUSY). */
async function start(triesLeft = 10) {
  try {
    return spawn(electron, [app, ...args], {
      env,
      ...(attached ? { stdio: "inherit" } : { stdio: "ignore", detached: true, cwd: homedir() }),
    });
  } catch (err) {
    if (err.code !== "EBUSY" || triesLeft === 0) throw err;
    await new Promise((r) => setTimeout(r, 500));
    return start(triesLeft - 1);
  }
}

const failed = (err) => {
  console.error(`Could not start the pet: ${err.message}`);
  process.exit(1);
};
const child = await start().catch(failed);
child.on("error", failed);
if (attached) child.on("exit", (code) => process.exit(code ?? 1));
else
  child.on("spawn", () => {
    child.unref();
    console.log("The pet is on its way to the bottom-right corner of your screen. Right-click it for the menu.");
  });
