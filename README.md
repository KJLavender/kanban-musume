# Kanban Musume: anime mascots that keep you company while you code

**English** | [繁體中文](README.zh-TW.md)

Kanban Musume (看板娘, "the shop's mascot girl") puts anime characters next to your code. In VS Code, a character stands in the corner of the editor over a faded illustration of herself, walks along the edge of the window, types along with you, reacts when you click her, and every few minutes hands over to the next character. There is also a desktop pet that acts out what your coding agent is doing.

<p align="center"><img src="docs/vscode-editor.png" width="100%" alt="Hikari standing in the corner of the VS Code editor over a faded illustration"></p>

## Quick start (VS Code)

1. Download `kanban-musume-vscode-0.2.0.vsix` from the [latest release](https://github.com/KJLavender/kanban-musume/releases/latest). It is built for Windows.
2. Install it. In VS Code: Extensions view, the `...` menu, "Install from VSIX...", and pick the file. Or in a terminal:

   ```bash
   code --install-extension kanban-musume-vscode-0.2.0.vsix
   ```

3. Press `Ctrl+Shift+P`, run "Kanban Musume: 把角色放進編輯器" (put the character in the editor), click 繼續 (continue), then click 重新載入視窗 (reload window).

She appears in the bottom-right corner. Right-click her for the next character, drag her anywhere, click her head or cheek. Characters: DeepSeek-tan, Flandre and Remilia (Touhou Project), and Hikari and Nozomi (Blue Archive), each with her own background illustration. To take her out again, run "Kanban Musume: 把角色從編輯器移除" before uninstalling. More in [In VS Code](#in-vs-code).

## The desktop pet

The desktop pet shows what a coding agent is doing right now. When the agent reads a file, the pet reads a book. When it edits code, the pet types. When it needs your approval for something risky, the pet holds up a sign with Allow and Deny buttons.

There are two ways to give her something to act out:

- Keep using Claude Code the way you do now, in a terminal or an editor. She follows along. See [Follow your own Claude Code](#follow-your-own-claude-code).
- Give her a task yourself. She starts an agent and shows its work.

For tasks you give her, she works with agents that speak [ACP](https://agentclientprotocol.com) (the Agent Client Protocol, a standard way for programs to talk to coding agents), such as Claude Code (the default), Codex or Gemini CLI. The pet doesn't chat and doesn't guess from logs. It reads the agent's real events and acts each one out as it arrives.

<p align="center">
  <img src="docs/pets/noren.gif" width="192" height="208" alt="Noren">
  <img src="docs/pets/caret.gif" width="192" height="208" alt="Caret">
  <img src="docs/pets/kaji.gif" width="192" height="208" alt="Kaji">
</p>

The first pet you get is Noren, and the next two are Caret and Kaji. They are original characters made for this project ([more below](#noren-caret-and-kaji)). There are also fan-art characters and a chick drawn in code, and you can use your own images or Codex pet packs.

## What the pet does

Here is how the built-in chick reacts:

![poses](docs/poses.png)

| What the agent is doing | What the chick does |
|---|---|
| Thinking or writing a plan | a light bulb above its head, pacing |
| `tool_call` read or search | reads a book |
| `tool_call` edit, delete or move | types fast |
| `tool_call` execute | hammers on an anvil |
| `tool_call` fetch | looks through a telescope |
| `request_permission` | runs over holding a sign with Allow and Deny. Auto-denied after 60 seconds |
| Turn succeeded | jumps with hearts, and levels up when it has enough XP |
| Turn failed | turns grey under a rain cloud |
| Permission denied or task cancelled | turns its back on you |
| Idle for a long time | gets bored, then falls asleep |

On top of that there is a small virtual-pet game. Energy drains with every tool call and refills while the pet sleeps. Boredom rises while it is idle, and when it is high enough the pet comes over to ask for a task. Every finished task gives XP, and a streak of successes gives a bonus. The chick grows a comb at level 3 and a crown at level 5. Everything is saved in `~/.acp-pet/`.

![features](docs/features.png)

## Install and run

You need Node.js 22.13 or newer, plus a coding agent that is already installed and logged in.

```bash
npx kanban-musume          # start the pet
npx kanban-musume --demo   # a scripted demo turn, no agent needed
```

The first run downloads Electron (over 100 MB), so it takes a minute or so. Packaged builds are tested on Windows and macOS.

The pet starts agents through [acpx](https://github.com/openclaw/acpx), a tool that runs ACP agents. It is installed along with the pet.

To run it from this repo, which also has the fan-art characters:

```bash
npm install
npm run demo      # a scripted demo turn, no agent needed
npm start         # the real thing
```

The last two commands build the app first, then open it with Electron.

### Follow your own Claude Code

The first time you start her, the pet asks whether to follow your Claude Code. Say yes, then use Claude Code as usual. If she doesn't react, start a new Claude Code session. You can switch this on and off later with the "Follow my Claude Code" menu item.

It uses [hooks](https://code.claude.com/docs/en/hooks), commands that Claude Code runs at each step. What to expect:

- When Claude Code asks for permission in the terminal, the pet holds up the same question. Answer in either place; the first answer counts. If you don't answer, the sign goes away after 60 seconds (`permissionTimeoutSec`) and the terminal keeps waiting. The pet never says yes or no for you.
- If you say yes in the terminal, Claude Code doesn't tell the pet right away, so the sign can stay up until the command finishes or the 60 seconds are over.
- Questions with several options, plans, and very long commands are left to the terminal.
- With several pets, sessions that run at the same time are spread over them.
- If the pet isn't running, nothing happens and Claude Code works as before.

What it changes: it adds hooks to `~/.claude/settings.json` and keeps your other settings and hooks. The previous version is saved next to it as `settings.json.kanban-musume.bak`. Switching the menu item off removes the hooks again. The pet gets file names, commands, web addresses and the folder name, which stay on your computer. It doesn't get your prompts, Claude's replies, file contents or command output. The exception is a permission request, where it gets everything the sign has to show you.

You need `node` on your PATH. Pressing Esc in Claude Code is noticed from version 2.1.335 on; with an older version the pet may keep thinking for up to 10 minutes. This has been tried on Windows only.

### Controls

- Click the pet to pet it. Where you click matters: a pat on the head makes it happy, a poke on the cheek gets a pout, and five clicks in a few seconds make it sulk. Double-click to open the task box. Drag to move it.
- Right-click the pet, or click the tray icon, for the menu.

What you can type in the task box:

| Input | What happens |
|---|---|
| `fix the failing test` | sent to the real agent |
| `/demo`, `/fail` | scripted turns, one success and one failure |
| `/flow step one >> step two >> step three` | a relay: the steps run one after another in the same session, with a "2/3" badge. It stops at the first step that fails |

The main menu items are: Follow my Claude Code, Give a task, Play a demo, Look, Diary, Sleep, Race, Add a pet, Size, Always on top, Read lines aloud (TTS), Wander and chat, Language, Quit.

Menus and speech come in English and Traditional Chinese. The pet follows your system: Chinese if the system is in Chinese, English otherwise. You can switch under "Language / 語言" in the menu, and it applies right away. A pet keeps the name it was given when it was added.

## Noren, Caret and Kaji

<p align="center"><img src="docs/mascots.png" width="100%" alt="Noren, Caret and Kaji idle, thinking, reading, typing, asking, hammering, cheering and sleeping"></p>

- Noren (ノレン) is the signboard girl of a small tea house. Her name is the curtain that hangs at a shop's door. She has a shell prompt stitched on her apron, and holding up signs is her job.
- Caret (キャレ) lives in the terminal. Her headphones are shaped like `^`, and her hair clip blinks like a cursor.
- Kaji (カジ) is a helmswoman with a ship's wheel in her hair. In Japanese her name sounds like both "rudder" and "fire".

`scripts/pets/draw_mascots.py` draws every frame from code, so there is no source artwork. Each has her own drawing for everything in the table above except getting bored, and turns to follow your mouse when idle. They are under the MIT license like the code, so you can use and change them freely.

If you used the app before these three were added, your pets stay as they are. Pick the new ones under the Look menu.

## Hikari and Nozomi

<p align="center"><img src="docs/showcase.png" width="100%" alt="Hikari and Nozomi in every pose, illustrated and pixel"></p>

These two are the Tachibana twins from Blue Archive: Hikari (calm, deadpan, salutes at the cap) and Nozomi (side ponytail, fang grin). Scripts in `scripts/pets/` draw every frame, and each pet has two looks that you switch under the Look menu:

- Illustrated (`hikari`, `nozomi`): a smooth chibi drawing. `draw_twins_hd.py` paints each frame at 4x size, shrinks it to smooth the edges, and adds a sticker outline.
- Pixel (`hikari-pixel`, `nozomi-pixel`): 48x52 pixel art, scaled 4x by `draw_twins.py` with sharp edges. Previews are in `docs/pets/*-pixel.gif`.

Both are Codex pet packs in the v2 format: `pets/<id>/pet.json` plus an 8x11 `spritesheet.webp`. The same format is used by [awesome-codex-pet](https://github.com/legeling/awesome-codex-pet). v2 packs include 16 look directions, so an idle pet turns to follow your mouse.

- To use them in Codex too, run `npm run pets:install-codex`. It copies them to `~/.codex/pets/`. Then pick one in Codex settings.
- To redraw them (and the original three) after editing the scripts, run `npm run pets:draw`. This needs Python with Pillow.
- They are fan art. See [ASSETS-LICENSE.md](ASSETS-LICENSE.md). The characters belong to NEXON Games and Yostar, and the sprites are for non-commercial use.

## DeepSeek-tan, Flandre and Remilia

Three more pets come built in: DeepSeek-tan (a whale girl in a maid dress, a fan mascot of the DeepSeek model) and the Scarlet sisters from Touhou Project, Flandre and Remilia. Pick them under the Look menu.

<p align="center"><img src="docs/guests.png" width="100%" alt="DeepSeek-tan, Flandre and Remilia idle, reading, typing, asking, cheering and thinking"></p>

These are picture skins, not sprite sheets: one PNG per pose in `pets/<id>/`, so they don't turn their heads or animate frame by frame. Instead the pet hops, shakes and sways. The pictures were made with an image generator from a pose-grid prompt, then cut up by `scripts/pets/import_sheet.py`. The source grids are in `scripts/pets/sheets/`. To rebuild one:

```bash
python scripts/pets/import_sheet.py scripts/pets/sheets/flandre-main.jpg flandre --out pets --name "フランドール" \
    --poses idle,reading,typing,tugging,happy,sick,sleeping,thinking \
    --also scripts/pets/sheets/flandre-extra.jpg 4x2 _,hammering,peeking,_,sulking,_,levelup \
    --also scripts/pets/sheets/flandre-extra2.jpg 4x2 ref,bored,working,_,ref
```

`--also` adds a second grid to the same skin and scales it to match the first; `_` skips a cell, and `ref` marks a plain standing pose used only to match the size. They are fan art for non-commercial use, see [ASSETS-LICENSE.md](ASSETS-LICENSE.md).

## Several pets and racing

The "Add a pet" menu item adds another pet to the desktop. Each pet has its own agent, workspace, look and save file. The "Race" item sends the same task to every idle pet at once. The first to finish gets a trophy and 15 bonus XP, and the others sulk. To race different agents against each other, give each pet a different `agent` in the config.

## Life on the desktop

Like the classic [Shimeji](https://kilkakon.com/shimeji/), the pets move around while you work on something else:

- They stroll back and forth along the bottom of the screen, at the height where you left them.
- Two idle pets walk to each other and chat. Hikari and Nozomi have their own twin banter, and so do Flandre and Remilia.
- When your mouse comes close, they sometimes turn and say hi.
- Now and then they mumble to themselves. Noren, Caret, Kaji, DeepSeek-tan, Flandre, Remilia and Miku have their own lines.
- While you type, they stay where they are and cheer you on once in a while. "Typing" means the system sees keyboard input while the mouse stays still for 3 seconds.

They stay put while working, while holding a permission sign, while being dragged, and for a minute after you drop them. A mouse resting on a pet also keeps it from walking off. The "Wander and chat" menu item turns all of this off. You can also set `"wander": false` in the config.

### When you play a game

On Windows the pets get out of the way while a full-screen game runs. They shrink to half size, line up in the bottom-right corner, stop walking and talking, and turn off read-aloud. When the game closes they go back to where they were. If a task is running, it keeps going, and a permission sign still shows up (just smaller).

The app asks Windows every 3 seconds whether something full-screen owns the display (the same check Windows uses for its own do-not-disturb). Games in a borderless window don't count as full-screen, so you can also list them by process name in the config, for example `"gameProcesses": ["Genshin.exe"]`. The "Shrink into a corner during games" menu item, or `"gameMode": false`, turns this off. Full-screen videos and presentations also count as full-screen.

## Looks (skins)

The Look menu switches a pet's appearance. There are three kinds:

1. Built-in looks: Noren, Caret and Kaji, Hikari and Nozomi, DeepSeek-tan, Flandre and Remilia, Hatsune Miku, plus the code-drawn chick in five colors (chick, snow, mint, sakura, night). The chicks come with hand-drawn props such as a book, keyboard and hammer.
2. Your own pictures. Make a folder in `~/.acp-pet/skins/` with one image per pose. PNG, GIF (animated is fine), WebP and JPG all work. Only `idle` is required. Missing poses fall back to another pose:

   ```
   ~/.acp-pet/skins/my-cat/
   ├── idle.gif        required
   ├── working.gif     used for thinking, reading, typing, hammering and peeking
   ├── happy.png       also used for levelup
   ├── sick.png        also used for sulking
   ├── reading.png     any pose name overrides the fallback (see the table above)
   └── skin.json       optional: { "name": "My cat", "pixelated": true }
   ```

   Picture skins have no hand-drawn props. The pet shows a badge and moves (hops, shakes, sways) to say what it is doing.
3. Codex pet packs. Put a pet pack folder (`pet.json` plus a spritesheet with 192x208 cells; v1 is 8x9, v2 is 8x11) into `~/.acp-pet/skins/`. It works as it is, so you can reuse the pets on [awesome-codex-pet](https://github.com/legeling/awesome-codex-pet) or [OpenPet](https://github.com/dengyie/OpenPet). If your sheet has extra rows, a `skin.json` next to it can say which pose uses which row; see `pets/noren/skin.json`.

The menu re-reads the folder each time it opens, so new skins show up without a restart. Images over 8 MB, and paths that point outside the skin folder, are refused.

## In VS Code

There is also a VS Code version in `vscode/`. The pet lives in a panel called Kanban Musume at the bottom of the Explorer sidebar, and the characters take turns: every 5 minutes the next one comes on and says hello. It never switches in the middle of a task or while a permission sign is up.

What it reacts to:

- Your own editing: it types along while you type, gets sick when new errors show up and cheers when they are all fixed, hammers while a task runs, and looks through its telescope while you debug.
- Tasks for the agent: run "Kanban Musume: 餵任務給寵物 (Give the pet a task)" from the Command Palette, or double-click the pet. The agent works in the first folder you have open. Unlike the desktop app, this is your real project, so the permission sign matters: edits and commands still need your Allow in the panel.
- Clicks: same as on the desktop (head pat, cheek poke). Right-click opens a small menu.

It is not on the Marketplace. Install the `.vsix` from Releases (see [Quick start](#quick-start-vs-code)), or run it from this repo:

```bash
npm install
npm run vscode:build
code --extensionDevelopmentPath="$PWD/vscode"
```

That opens a second VS Code window with the extension loaded. `npm run vscode:package` builds the `.vsix` (in Windows PowerShell, type `npm.cmd` if `npm` is blocked by the script execution policy). Settings (search for `acpPet`):

- `acpPet.characters`: which characters take turns, in order. Default: `deepseek`, `flandre`, `remilia`, `hikari-art`, `nozomi-art`, `miku`. Ones that aren't installed are skipped.
- `acpPet.rotateMinutes`: minutes between switches. `0` keeps the current character.
- `acpPet.agent`: the acpx agent for tasks, `claude` by default. After changing it, reload the window.
- `acpPet.reactToEditor`: turn off the reactions to your own editing.
- `acpPet.permissionTimeoutSec`: seconds before an unanswered sign counts as Deny.

### The character in the editor

Like [doki-theme](https://github.com/doki-theme/doki-theme-vscode), the extension can also put the character right in the editor: she stands in the bottom-right corner over a faded background illustration. Run "Kanban Musume: 把角色放進編輯器 (Put the character in the editor)" from the Command Palette and reload the window.

- She breathes, types along while you type, and reacts when you click her (pat her head, poke her cheek; five clicks in a few seconds and she sulks).
- She strolls back and forth along the bottom edge of the window. Drag her anywhere; she remembers the spot (dragged off the bottom edge, she stays put). Right-click her for the next character.
- While she's in the editor, the sidebar panel is hidden, and when the agent asks for permission you get a VS Code notification with Allow (准) and Deny (不准) instead.
- She falls asleep after 10 minutes without keyboard or mouse, and wakes up when you come back. Now and then she mumbles to herself.
- Every few minutes (`acpPet.rotateMinutes`) the next character takes over, and the background changes with her.

Only picture characters are used: the bundled DeepSeek-tan, Flandre, Remilia, Hikari, Nozomi (`hikari-art`, `nozomi-art`) and Hatsune Miku (`miku`), plus any picture folders you add to `~/.acp-pet/skins`. Each bundled character comes with a background in `pets/<id>/background.png`. To use your own, put `~/.acp-pet/backgrounds/<id>.png` (or `.webp`, `.jpg`); it wins over the bundled one. Use a cut-out with a transparent background, like doki-theme's; `python scripts/pets/cut_background.py art.jpg deepseek` removes a plain white backdrop (`--backdrop black` for black, `both` for both). For a full scene with no plain backdrop, use `--backdrop none --feather 0.15` so its edges fade out instead of ending in a box; if the figure runs off the bottom of the picture, add `--no-bottom` so pale skin there isn't taken for backdrop. `acpPet.editor.backgroundOpacity` sets how strongly the background shows (default 0.12, 0 hides it) and `acpPet.editor.height` sets her size.

This works by changing one of VS Code's own files (`workbench.html`): it adds one script line and a folder of pictures next to it, and updates the file's checksum in `product.json` so VS Code doesn't report a corrupt install. After a VS Code update the change is gone; the extension notices and offers to put it back. To undo it, run "Kanban Musume: 把角色從編輯器移除 (Remove the character from the editor)" before uninstalling the extension.

Messages and speech follow VS Code's display language: Chinese if it is Chinese, English otherwise. The 0.2.0 release is still in Chinese only; for now you get English by running the extension from this repo.

The VS Code pet keeps its own save file, `~/.acp-pet/vscode-save.json`, so its level is separate from the desktop pets.

## In Orca

[Orca](https://orca.build) has a pet of its own in the status bar that reacts to your agents' status (working, waiting for you, done, failed). It can load these characters too. Download `orca-<character>.zip` from [Releases](https://github.com/KJLavender/kanban-musume/releases/latest) and unzip it, or build them yourself:

```bash
python scripts/pets/make_orca_bundle.py      # writes dist-orca/<id>/ for every picture character
```

Then in Orca, import a pet bundle from its pet menu in the status bar and pick the `pet.json`. Orca's pet only shows in the desktop app, not in Orca Mobile. Each bundle turns the character's poses into Orca's animations (idle, walking, waving, jumping, failed, waiting, working, review) at 320x400 per frame. Orca's pet has no background illustration and doesn't take turns between characters; switch pets in its menu.

## Configuration

On first launch the app writes `~/.acp-pet/config.json`:

```json
{
  "pets": [
    { "id": "pet1", "name": "Noren", "agent": "claude", "workspace": "C:\\Users\\you\\acp-pet-workspace", "skin": "noren" }
  ],
  "permissionTimeoutSec": 60,
  "scale": 1,
  "alwaysOnTop": true,
  "tts": false,
  "wander": true,
  "gameMode": true,
  "gameProcesses": [],
  "language": "auto"
}
```

- `agent` is any [acpx agent name](https://github.com/openclaw/acpx), such as `codex` or `gemini`. The agent must already be installed and logged in.
- `workspace` is the folder the agent works in. Use a separate practice folder for each pet.
- `scale` (0.75, 1, 1.25, 1.5 or 2), `alwaysOnTop`, `tts` (read the speech bubbles aloud), `wander` and `gameMode` can also be changed from the menu.
- `gameProcesses` lists extra games to watch for, by process name (`Genshin.exe` or `genshin`). The list is read when the app starts.
- `language` is `auto` (follow the system), `en` or `zh-TW`. It can also be changed from the menu.
- An old v0.1 config (`{ "agent", "workspace" }`) is converted automatically.

## Safety

acpx is not a sandbox, so the pet adds its own guard rails:

- Permissions fail closed. Read, search and think are allowed automatically. Anything else (edit, execute, fetch and so on) needs you to click Allow. If you don't answer before the timeout, it is denied. This is for tasks you give the pet. For your own Claude Code sessions the pet decides nothing by itself, see [above](#follow-your-own-claude-code).
- acpx's client-side file and terminal callbacks are turned off, so `request_permission`, and with it the pet's sign, is the only gate.
- Each pet's `workspace` must be a dedicated folder. The app refuses your home directory, a drive root, `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config` and `~/.acp-pet`.
- `/flow` relays run on the pet's own session and not on acpx's `FlowRunner`, because `FlowRunner` has no permission callback and would skip the sign.
- For real isolation, run the agent as a separate user or in a container.

## How it is built

```
acpx runtime ─ AcpRuntimeEvent ─▶ AcpEventNormalizer ─ PetEvent ─▶ PetBrain ─ PetSnapshot ─▶ renderer (sprite / skin)
      ▲                                                                ▲
      └──── onPermissionRequest ──▶ PermissionGate ──── sign ──────────┘ ◀── Allow / Deny
```

| File | What it does |
|---|---|
| `src/core/acp-source.ts` | The only file that touches acpx. acpx is pre-1.0, so the coupling stays in one place |
| `src/hook/kanban-musume-hook.mjs` | The script Claude Code runs on each hook. Sends a short summary to the pet and never gets in Claude's way |
| `src/core/hook-server.ts` | Receives those summaries. Only reachable from this computer, and needs a random token |
| `src/core/claude-hooks.ts` | Turns hook events into pet events and decides which pet follows which session |
| `src/core/claude-settings.ts` | Adds and removes the hooks in Claude Code's `settings.json` |
| `src/core/brain.ts` | State machine: maps events to poses and tracks the pet's stats. It has no clock of its own, so it is deterministic |
| `src/core/permission.ts` | Permission gate that fails closed, with a timeout |
| `src/core/controller.ts` | Wires one pet together, plus relay runs. No Electron code |
| `src/core/race.ts` | Race referee |
| `src/core/ambient.ts` | Decides who strolls, chats or says hi next |
| `src/core/i18n.ts` | The two languages. Each text is written as `t("中文", "English")` where it is used |
| `src/core/skins.ts` | Loads skins: recolors, picture folders, Codex pet packs (v1 and v2) |
| `src/core/look.ts` | v2 look-around: mouse angle to one of 16 frames |
| `src/core/game.ts` | Rules for "is a game running" and "is the user typing" |
| `src/core/fake-source.ts` | Scripted turns for `/demo` and `/fail` |
| `src/main/` | Electron side: one transparent click-through window per pet, tray, menus, settings, and the game and typing watcher (`game-watch.ts`) |
| `src/renderer/` | Pixel sprite drawn in code, skin rendering, speech bubble, permission sign, read-aloud |
| `bin/kanban-musume.mjs` | Starts the app from the npm package. The package has the three original characters and the chicks, but no fan art |
| `pets/` | Bundled pets: Hikari and Nozomi (illustrated and pixel), DeepSeek-tan, Flandre and Remilia (pictures) |
| `scripts/pets/` | Python scripts that draw the twins' sprite sheets and cut pose grids into picture skins |
| `vscode/` | The VS Code extension: sidebar webview, character rotation, editor reactions. Reuses `src/core` |

## Tests

```bash
npm test          # unit and integration tests
npm run smoke     # starts the real Electron app and runs about 30 checks; screenshots go to smoke-out/
ACP_PET_SMOKE_ONLY="poses,tts" npm run smoke   # only some of those checks; names are at the end of src/main/smoke.ts
npm run vscode:test   # downloads a separate VS Code once (into .vscode-test/), opens the extension with a throwaway profile, and checks the panel, rotation, typing and a /demo task
ACP_PET_LIVE=1 npx vitest run test/live.test.ts   # drives a real agent in a temp folder: one turn and a two-step relay (uses your agent quota)
```

## Credits

- [acpx](https://github.com/openclaw/acpx): the ACP runtime
- [qq-slime-pet](https://github.com/DTSFO/qq-slime-pet): sprites drawn in code, and the click-through hit-test trick
- [Shimeji](https://kilkakon.com/shimeji/): the idea of desktop pets that wander on their own
- [vscode-pets](https://github.com/tonybaloney/vscode-pets) and [doki-theme-vscode](https://github.com/doki-theme/doki-theme-vscode): ideas for a pet and characters inside VS Code
- [awesome-codex-pet](https://github.com/legeling/awesome-codex-pet): the Codex pet v2 format
- [OpenPet](https://github.com/dengyie/OpenPet): the Codex pet pack layout
- [codex-has-a-pet-too](https://github.com/ChenxiChu001/codex-has-a-pet-too) and [miku-on-desktop](https://github.com/thunguo/miku-on-desktop): other agent pets that inspired this one

## License

Code: MIT. The Hikari and Nozomi sprites are Blue Archive fan art for non-commercial use. See [ASSETS-LICENSE.md](ASSETS-LICENSE.md).
