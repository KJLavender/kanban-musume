// Local mailbox for the hook script. Listens on 127.0.0.1 only, on a random
// port, and wants a random token, so web pages and other machines can't fake
// events. Port and token are in ~/.acp-pet/hook-server.json while it runs.

import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname } from "node:path";
import { parseHookMessage, type HookMessage } from "./claude-hooks.js";
import type { PermissionAnswer } from "./events.js";

const MAX_BODY = 256 * 1024;

export type HookServerOptions = {
  /** Where the hook script finds the port and token. */
  file: string;
  onEvent: (m: HookMessage) => void;
  onPermission: (m: HookMessage, signal: AbortSignal) => Promise<PermissionAnswer>;
};

export type HookServer = { port: number; close(): Promise<void> };

async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > MAX_BODY) return null;
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function startHookServer(opts: HookServerOptions): Promise<HookServer> {
  const token = randomBytes(24).toString("hex");

  const onRequest = async (req: IncomingMessage, res: ServerResponse) => {
    const reply = (status: number, body: object = {}) => {
      if (!res.destroyed) res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    if (req.method !== "POST" || req.url !== "/hook") return reply(404);
    if (req.headers["x-kanban-token"] !== token) return reply(403);
    const body = await readBody(req);
    if (body === null) return reply(413);
    let message: HookMessage | null = null;
    try {
      message = parseHookMessage(JSON.parse(body));
    } catch {
      /* not JSON */
    }
    if (!message) return reply(400);
    if (message.event !== "PermissionRequest") {
      opts.onEvent(message);
      return reply(200);
    }
    // Claude Code ends the hook when you refuse in the terminal or quit, which closes the connection.
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    reply(200, { decision: await opts.onPermission(message, gone.signal) });
  };

  const server = createServer((req, res) => {
    onRequest(req, res).catch(() => res.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  await mkdir(dirname(opts.file), { recursive: true });
  await writeFile(opts.file, JSON.stringify({ port, token }), { encoding: "utf8", mode: 0o600 });

  return {
    port,
    async close() {
      await rm(opts.file, { force: true });
      const closed = new Promise<void>((r) => server.close(() => r()));
      server.closeAllConnections();
      await closed;
    },
  };
}
