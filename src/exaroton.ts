import { readFileSync } from "node:fs";
import { Client, ServerStatus, type Server } from "exaroton";
import { config } from "./config.js";

// The key file holds notes around the key, so pull out the one long token instead of reading it raw.
export function loadApiKey(): string {
  if (process.env.EXAROTON_API_KEY) return process.env.EXAROTON_API_KEY;
  const match = readFileSync(config.apiKeyFile, "utf8").match(/[A-Za-z0-9_-]{30,}/);
  if (!match) throw new Error(`No API key found in ${config.apiKeyFile}`);
  return match[0];
}

export async function getServer(serverId = config.serverId): Promise<Server> {
  if (!serverId) throw new Error("Set EXAROTON_SERVER_ID (see CLAUDE.md for ids).");
  const server = new Client(loadApiKey()).server(serverId);
  await server.get();
  return server;
}

export function isOnline(server: Server): boolean {
  return server.status === ServerStatus.ONLINE;
}

/** Subscribe to the console and resolve once the stream is live, so commands go over the websocket. */
export function streamConsole(server: Server, onLine: (line: string) => void, timeoutMs = 60_000): Promise<void> {
  server.on("console:line", ({ line }) => onLine(line));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Console stream didn't start within ${timeoutMs / 1000}s`)), timeoutMs);
    // "started" is emitted on the stream itself and not forwarded to the server, so listen there.
    server.getWebsocketClient().getStream("console").once("started", () => { clearTimeout(timer); resolve(); });
    server.subscribe("console");
  });
}
