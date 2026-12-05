// Huge builds go through a datapack: the commands are uploaded as .mcfunction files, the server reloads once,
// and each `function` call runs thousands of fills in a single tick with a single line of console output.
// Measured on BY14: a 3-million-block function runs in under a second, and the server stays responsive.
import type { Console } from "./console.js";
import { getServer } from "./exaroton.js";
import { mkdirs, remove, upload } from "./files.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PACK = { pack: { description: "Blockwright builds", pack_format: 94, min_format: 48, max_format: 200, supported_formats: [48, 200] } };
const MAX_BLOCKS = 3_000_000; // per function call
const MAX_COMMANDS = 5000; // well under maxCommandChainLength (65536)

let world: string | null = null;
let ready = false;
let previous: string[] = []; // the last build's function files, deleted before the next upload

/** The world folder (level-name in server.properties), read once through exaroton's config API. */
async function worldFolder() {
  if (!world) {
    const s = await getServer();
    const opts = await s.getFile("server.properties").getConfig().getOptions();
    world = String(opts.get("level-name")?.getValue() ?? "world");
  }
  return world;
}

/** Blocks a /fill covers (1 for /setblock and anything else). */
export function volume(cmd: string) {
  const n = cmd.split(" ");
  if (n[0] !== "fill") return 1;
  const [x1, y1, z1, x2, y2, z2] = n.slice(1, 7).map(Number);
  return (Math.abs(x2 - x1) + 1) * (Math.abs(y2 - y1) + 1) * (Math.abs(z2 - z1) + 1);
}

/** Split commands (already in placement order) into function bodies of at most ~3M blocks each. */
export function chunk(cmds: string[]): string[][] {
  const out: string[][] = [];
  let cur: string[] = [], blocks = 0;
  for (const cmd of cmds) {
    const v = volume(cmd);
    if (cur.length && (blocks + v > MAX_BLOCKS || cur.length >= MAX_COMMANDS)) { out.push(cur); cur = []; blocks = 0; }
    cur.push(cmd);
    blocks += v;
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Run commands as datapack functions, in order. Returns how many commands ran.
 * Uploading and the reload take a few seconds; then each call is ~1 s for up to 3M blocks.
 */
export async function runAsFunctions(c: Console, cmds: string[], opts: { onProgress?: (f: number) => void; cancelled?: () => boolean } = {}) {
  const dir = `${await worldFolder()}/datapacks/architect`;
  if (!ready) {
    await mkdirs(`${dir}/data/arch/function`);
    await upload(`${dir}/pack.mcmeta`, JSON.stringify(PACK));
    ready = true;
  }
  for (const f of previous) await remove(f).catch(() => {});
  const id = Math.random().toString(36).slice(2, 8);
  const parts = chunk(cmds);
  previous = [];
  for (let i = 0; i < parts.length; i++) {
    const file = `${dir}/data/arch/function/b${id}_${i}.mcfunction`;
    await upload(file, parts[i].join("\n") + "\n");
    previous.push(file);
  }
  await c.ask("reload", /Reloading!/, 15_000);

  let ran = 0;
  for (let i = 0; i < parts.length; i++) {
    if (opts.cancelled?.()) break;
    const name = `arch:b${id}_${i}`;
    // Right after a reload the function may not be registered yet: retry briefly.
    for (let attempt = 0; attempt < 15; attempt++) {
      const m = await c.ask(`function ${name}`, new RegExp(`Running function ${name}|Unknown function ${name}`), 20_000);
      if (m && !m[0].startsWith("Unknown")) break;
      await sleep(1000);
    }
    ran += parts[i].length;
    opts.onProgress?.(ran / cmds.length);
    await sleep(Math.max(300, parts[i].reduce((s, cmd) => s + volume(cmd), 0) / 3000)); // ~1 s per 3M blocks
  }
  return ran;
}
