// exaroton files API (upload, mkdir, delete, list) over plain fetch with retries.
// The npm client's putContent returned 500s, and exaroton's file endpoint often resets connections,
// so every call retries a few times.
import { loadApiKey } from "./exaroton.js";
import { config } from "./config.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(method: string, path: string, init: { body?: Buffer; type?: string; binary?: true } = {}): Promise<any> {
  const url = `https://api.exaroton.com/v1/servers/${config.serverId}/files/data/${path.split("/").map(encodeURIComponent).join("/")}`;
  let last: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${loadApiKey()}`, Connection: "close", ...(init.type ? { "Content-Type": init.type } : {}) },
        body: init.body ? new Uint8Array(init.body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok && init.binary) return Buffer.from(await res.arrayBuffer());
      const text = await res.text();
      if (res.ok) return text;
      // A missing parent or file is an answer, not a hiccup: don't retry it.
      if (res.status === 400 || res.status === 404) throw Object.assign(new Error(`${method} ${path}: ${res.status} ${text.slice(0, 120)}`), { final: true });
      last = new Error(`${method} ${path}: ${res.status} ${text.slice(0, 120)}`);
    } catch (e) {
      if ((e as { final?: boolean }).final) throw e;
      last = e;
    }
    await sleep(500 * 2 ** attempt);
  }
  throw last;
}

export const upload = (path: string, content: string | Buffer) =>
  call("PUT", path, { body: Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8"), type: "application/octet-stream" });

/** Create a directory and its parents (exaroton won't create parents for you). */
export async function mkdirs(path: string) {
  const parts = path.split("/");
  for (let i = 1; i <= parts.length; i++) await call("PUT", parts.slice(0, i).join("/"), { type: "inode/directory" });
}

export async function remove(path: string) {
  try { await call("DELETE", path); } catch (e) { if (!String(e).includes("404")) throw e; }
}

/** A file's raw bytes. */
export const download = (path: string): Promise<Buffer> => call("GET", path, { binary: true });
