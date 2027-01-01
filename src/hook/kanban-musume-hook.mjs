// Claude Code runs this on every hook event. It passes a short summary to the
// pet, if one is running, and gets out of the way.
//
// Rules: always exit 0 and stay silent, so a closed pet never bothers Claude
// Code. Prompts, replies, file contents and tool output are never forwarded.
//
// The app copies this file to ~/.acp-pet/hooks/, next to hook-server.json.

import { readFileSync } from "node:fs";
import { request } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** What the pet shows while a tool runs: a file name, a command, a URL. */
const SHOWN = ["command", "file_path", "path", "notebook_path", "pattern", "url", "query"];
/** File contents; the sign shows the path instead. */
const CONTENTS = ["content", "old_string", "new_string", "new_source", "edits"];

function summarize(input) {
  const toolInput = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
  const asking = input.hook_event_name === "PermissionRequest";
  const fileTool = /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(input.tool_name ?? "");
  const kept = Object.entries(toolInput)
    // You must see all of what you approve, so a permission request keeps every other field, uncut.
    .filter(([k]) => (asking ? !(fileTool && CONTENTS.includes(k)) : SHOWN.includes(k)))
    .map(([k, v]) => [k, !asking && typeof v === "string" ? v.slice(0, 300) : v]);
  return {
    event: input.hook_event_name,
    session: input.session_id,
    cwd: input.cwd,
    tool: input.tool_name,
    toolId: input.tool_use_id,
    input: Object.fromEntries(kept),
    subagent: Boolean(input.agent_id),
    source: input.source,
    interrupted: input.is_interrupt === true,
  };
}

function post(server, message) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(message);
    const req = request(
      {
        host: "127.0.0.1",
        port: server.port,
        path: "/hook",
        method: "POST",
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), "x-kanban-token": server.token },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve(text));
        res.on("error", reject);
      },
    );
    // A permission request waits for your answer; anything else should be instant.
    if (message.event !== "PermissionRequest") req.setTimeout(800, () => req.destroy());
    req.on("error", reject);
    req.end(body);
  });
}

async function main() {
  // Set by the pet for agents it starts itself: those already report over ACP.
  if (process.env.KANBAN_MUSUME_PET) return;
  let server;
  try {
    server = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "hook-server.json"), "utf8"));
  } catch {
    return; // the pet isn't running
  }
  let raw = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) raw += chunk;
  const message = summarize(JSON.parse(raw));
  const reply = await post(server, message);
  if (message.event !== "PermissionRequest") return;
  const { decision } = JSON.parse(reply);
  // Anything but a clear answer prints nothing, which leaves it to the terminal.
  if (decision !== "allow" && decision !== "reject") return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision:
          decision === "allow" ? { behavior: "allow" } : { behavior: "deny", message: "The user clicked Deny on the desktop pet's sign." },
      },
    }),
  );
}

main().catch(() => {});
