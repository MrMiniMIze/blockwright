// Export a design as a schematic builders can paste into their own worlds:
//   .schem  Sponge schematic v3 (WorldEdit, FAWE, Axiom and most other tools)
//   .nbt    vanilla structure file (structure blocks, /place template)
// Exported in the build's own orientation: its front faces south (+z). Carved cells are written as air so a paste
// clears its interior; untouched cells are air in .schem (paste with //paste -a to keep the terrain) and left out
// of .nbt entirely.
import { gzipSync } from "node:zlib";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { AIR, idOf, type Grid } from "./blueprint.js";
import { blockString, type BlockId } from "./blocks.js";
import { nbt, readNBT, writeNBT, type Tag } from "./nbt.js";

/**
 * Minecraft 1.21.11. Downloads use this on purpose: tools upgrade older schematics but refuse newer ones, so an
 * older stamp works on more servers (1.21.9+, including 26.x). Our newest block (iron_chain) arrived in 1.21.9.
 */
export const DEFAULT_DATA_VERSION = 4671;

interface Cell { x: number; y: number; z: number; block: string }

/** Every cell the design touches (blocks and carved air), relative to the min corner, plus the size. */
function cells(g: Grid) {
  const out: Cell[] = [];
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let y = g.y0; y <= g.h; y++) for (let z = -g.r; z <= g.r; z++) for (let x = -g.r; x <= g.r; x++) {
    const i = g.index(x, y, z);
    if (!g.cells[i]) continue;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z); x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z);
  }
  if (!Number.isFinite(x0)) return { cells: out, w: 1, h: 1, l: 1, min: [0, 1, 0] };
  for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
    const i = g.index(x, y, z);
    const c = g.cells[i];
    if (!c) continue;
    out.push({ x: x - x0, y: y - y0, z: z - z0, block: c === AIR ? "minecraft:air" : blockString(idOf(c) as BlockId, g.states[i], 0) });
  }
  return { cells: out, w: x1 - x0 + 1, h: y1 - y0 + 1, l: z1 - z0 + 1, min: [x0, y0, z0] };
}

const varints = (values: number[]) => {
  const out: number[] = [];
  for (let v of values) { while (v & ~0x7f) { out.push((v & 0x7f) | 0x80); v >>>= 7; } out.push(v); }
  return Uint8Array.from(out);
};

/** Sponge schematic v3. Pasting puts the build's base (y=1) at the paster's feet, centered on them. */
export function toSchem(g: Grid, meta: { name: string; author?: string; dataVersion?: number }): Buffer {
  const { cells: cs, w, h, l, min } = cells(g);
  const palette = new Map<string, number>([["minecraft:air", 0]]);
  const data = new Array<number>(w * h * l).fill(0);
  for (const c of cs) {
    if (!palette.has(c.block)) palette.set(c.block, palette.size);
    data[c.x + c.z * w + c.y * w * l] = palette.get(c.block)!;
  }
  const root = nbt.compound({
    Schematic: nbt.compound({
      Version: nbt.int(3),
      DataVersion: nbt.int(meta.dataVersion ?? DEFAULT_DATA_VERSION),
      Metadata: nbt.compound({ Name: nbt.string(meta.name), Author: nbt.string(meta.author ?? "Blockwright"), Date: nbt.long(BigInt(Date.now())) }),
      Width: nbt.short(w), Height: nbt.short(h), Length: nbt.short(l),
      // The min corner relative to the paste origin: the build's local (0, 1, 0).
      Offset: nbt.intArray([min[0], min[1] - 1, min[2]]),
      Blocks: nbt.compound({
        Palette: nbt.compound(Object.fromEntries([...palette].map(([k, v]) => [k, nbt.int(v)]))),
        Data: nbt.byteArray(varints(data)),
        BlockEntities: nbt.list("compound", []),
      }),
    }),
  });
  return gzipSync(writeNBT(root as Tag & { type: "compound" }));
}

/** "minecraft:oak_stairs[facing=east,half=top]" -> { Name, Properties } */
function stateTag(block: string): Tag {
  const m = block.match(/^([^[]+)(?:\[(.*)\])?$/)!;
  const props = m[2] ? Object.fromEntries(m[2].split(",").map((kv) => kv.split("=")).map(([k, v]) => [k, nbt.string(v)])) : null;
  return nbt.compound(props ? { Name: nbt.string(m[1]), Properties: nbt.compound(props) } : { Name: nbt.string(m[1]) });
}

/** Vanilla structure file: what structure blocks and /place template load. Untouched cells are left out. */
export function toStructure(g: Grid, meta: { dataVersion?: number } = {}): Buffer {
  const { cells: cs, w, h, l } = cells(g);
  const palette = new Map<string, number>();
  for (const c of cs) if (!palette.has(c.block)) palette.set(c.block, palette.size);
  const root = nbt.compound({
    DataVersion: nbt.int(meta.dataVersion ?? DEFAULT_DATA_VERSION),
    size: nbt.list("int", [nbt.int(w), nbt.int(h), nbt.int(l)]),
    palette: nbt.list("compound", [...palette.keys()].map(stateTag)),
    blocks: nbt.list("compound", cs.map((c) => nbt.compound({
      pos: nbt.list("int", [nbt.int(c.x), nbt.int(c.y), nbt.int(c.z)]),
      state: nbt.int(palette.get(c.block)!),
    }))),
    entities: nbt.list("compound", []),
  });
  return gzipSync(writeNBT(root as Tag & { type: "compound" }));
}

/** Decode a schematic back into cells (tests, and a sanity check before offering a download). */
export function readSchem(file: Buffer) {
  const s = readNBT(gunzipSync(file)).value.Schematic;
  const names = Object.fromEntries(Object.entries(s.Blocks.Palette as Record<string, number>).map(([k, v]) => [v, k]));
  const values: number[] = [];
  const d: Uint8Array = s.Blocks.Data;
  for (let i = 0; i < d.length;) { let v = 0, shift = 0, b; do { b = d[i++]; v |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80); values.push(v); }
  return { version: s.Version, dataVersion: s.DataVersion, w: s.Width, h: s.Height, l: s.Length, offset: s.Offset, palette: names, blocks: values };
}

const CACHE = new URL("../data/dataversion.json", import.meta.url);

/** The server's DataVersion from its level.dat (cached in data/), so schematics match its Minecraft version. */
export async function serverDataVersion(world: string): Promise<number> {
  try { return JSON.parse(readFileSync(CACHE, "utf8")).dataVersion; } catch {}
  try {
    const { download } = await import("./files.js");
    const level = readNBT(gunzipSync(await download(`${world}/level.dat`))).value;
    const v = Number(level.Data?.DataVersion ?? level.DataVersion);
    if (Number.isFinite(v) && v > 0) {
      mkdirSync(new URL("../data/", import.meta.url), { recursive: true });
      writeFileSync(CACHE, JSON.stringify({ dataVersion: v, world, at: new Date().toISOString() }));
      return v;
    }
  } catch {}
  return DEFAULT_DATA_VERSION;
}
