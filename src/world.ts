// World-level operations on the build zone: finding it, preparing it, snapshot/undo, and verification.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Console } from "./console.js";
import type { Origin } from "./commands.js";
import { LIMITS, type Block } from "./blueprint.js";
import { mcId } from "./blocks.js";

/** The zone is a column centered on `origin` (x/z), with `origin.y` = the ground block. */
export interface Zone { origin: Origin; radius: number; height: number; vault: Origin }

const ZONE_FILE = new URL("../data/zone.json", import.meta.url);
const VAULT_OFFSET = 1000; // undo snapshots live this many blocks east of the zone
const MAX_EDIT = 32768; // gamerule max_block_modifications (default)

export function makeZone(origin: Origin): Zone {
  return {
    origin,
    radius: LIMITS.xz,
    height: LIMITS.y,
    vault: { x: origin.x + VAULT_OFFSET, y: origin.y, z: origin.z },
  };
}

export function loadZone(): Zone | null {
  try { return JSON.parse(readFileSync(ZONE_FILE, "utf8")); } catch { return null; }
}

export function saveZone(zone: Zone) {
  mkdirSync(dirname(ZONE_FILE.pathname), { recursive: true });
  writeFileSync(ZONE_FILE, JSON.stringify(zone, null, 2) + "\n");
}

const POS = /has the following entity data: \[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/;

/** Summon a marker with `execute <ctx> run summon ...`, read its position, remove it. */
async function markerAt(c: Console, ctx: string): Promise<Origin | null> {
  const tag = `arch_probe_${Math.random().toString(36).slice(2, 8)}`;
  const sel = `@e[type=minecraft:marker,tag=${tag},limit=1]`;
  await c.ask(`execute ${ctx} run summon minecraft:marker ~ ~ ~ {Tags:["${tag}"]}`, /Summoned new Marker|not loaded|No (player|entity)/);
  const m = await c.ask(`data get entity ${sel} Pos`, new RegExp(`${POS.source}|No entity was found`));
  await c.send(`kill ${sel}`);
  if (!m || !m[1]) return null;
  return { x: Math.floor(+m[1]), y: Math.floor(+m[2]), z: Math.floor(+m[3]) };
}

export async function forceload(c: Console, x1: number, z1: number, x2 = x1, z2 = z1) {
  await c.ask(`forceload add ${x1} ${z1} ${x2} ${z2}`, /force loaded|already/);
}

/** World spawn (the console's own position). */
export async function spawnPos(c: Console): Promise<Origin | null> {
  await c.ask("forceload add ~ ~", /force loaded|already/);
  return markerAt(c, "positioned ~ ~ ~");
}

/** Where a player is standing (rounded down to the block). */
export function playerPos(c: Console, player: string) {
  return markerAt(c, `at ${player}`);
}

/** Y of the top solid ground block at x/z (ignores leaves, so trees don't count). */
export async function groundY(c: Console, x: number, z: number): Promise<number | null> {
  await forceload(c, x, z);
  const p = await markerAt(c, `positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves`);
  return p ? p.y - 1 : null;
}

/** Keep the zone and its vault loaded even with nobody nearby. */
export async function loadZoneChunks(c: Console, z: Zone) {
  const r = z.radius + 4;
  for (const o of [z.origin, z.vault]) await forceload(c, o.x - r, o.z - r, o.x + r, o.z + r);
}

/** Split the zone's column (ground+1 .. ground+height, plus `below` layers) into slabs under the edit limit. */
function slabs(z: Zone, below = 0, margin = 0) {
  const side = 2 * (z.radius + margin) + 1;
  const per = Math.max(1, Math.floor(MAX_EDIT / (side * side)));
  const out: [number, number][] = [];
  for (let y = 1 - below; y <= z.height; y += per) out.push([y, Math.min(z.height, y + per - 1)]);
  return out;
}

const box = (o: Origin, r: number, y1: number, y2: number) =>
  `${o.x - r} ${o.y + y1} ${o.z - r} ${o.x + r} ${o.y + y2} ${o.z + r}`;

// Replies specific to /clone and /fill. Generic errors ("Incorrect argument") are deliberately not matched:
// replies to earlier fire-and-forget commands can arrive late and would be mistaken for ours.
const CLONED = /Successfully cloned|No blocks were cloned|Too many blocks|position is not loaded/;
const FILLED = /Successfully filled|No blocks were filled|Too many blocks|position is not loaded/;

/** Copy the zone into the vault so `restore` can put it back. Returns false if any slab failed. */
export async function snapshot(c: Console, z: Zone) {
  let ok = true;
  for (const [y1, y2] of slabs(z)) {
    const m = await c.ask(`clone ${box(z.origin, z.radius, y1, y2)} ${z.vault.x - z.radius} ${z.vault.y + y1} ${z.vault.z - z.radius}`, CLONED, 10000);
    if (!m || !/Successfully|No blocks/.test(m[0])) ok = false;
  }
  return ok;
}

export async function restore(c: Console, z: Zone) {
  let ok = true;
  for (const [y1, y2] of slabs(z)) {
    const m = await c.ask(`clone ${box(z.vault, z.radius, y1, y2)} ${z.origin.x - z.radius} ${z.origin.y + y1} ${z.origin.z - z.radius}`, CLONED, 10000);
    if (!m || !/Successfully|No blocks/.test(m[0])) ok = false;
  }
  return ok;
}

/** Empty the zone above the ground (top down, so nothing floats or falls mid-clear). */
export async function clearZone(c: Console, z: Zone) {
  for (const [y1, y2] of slabs(z).reverse()) await c.ask(`fill ${box(z.origin, z.radius, y1, y2)} minecraft:air`, FILLED, 10000);
}

/**
 * One-time site prep: flatten a grass pad at origin.y with a small margin so the edges blend,
 * and clear everything above it.
 */
export async function prepareZone(c: Console, z: Zone, margin = 3) {
  const r = z.radius + margin;
  for (const [y1, y2] of slabs(z, 0, margin).reverse()) await c.ask(`fill ${box(z.origin, r, y1, y2)} minecraft:air`, FILLED, 10000);
  await c.ask(`fill ${box(z.origin, r, -3, -1)} minecraft:dirt`, FILLED, 10000);
  await c.ask(`fill ${box(z.origin, r, 0, 0)} minecraft:grass_block`, FILLED, 10000);
}

/** Spot-check up to `n` placed blocks with `execute if block`. Returns how many matched. */
export async function verify(c: Console, o: Origin, blocks: Block[], n = 25) {
  const sample = [...blocks].sort(() => Math.random() - 0.5).slice(0, n);
  let passed = 0;
  for (const b of sample) {
    const id = mcId(b.t).replace(/\[.*$/, ""); // block states don't matter for the check
    const m = await c.ask(`execute if block ${o.x + b.x} ${o.y + b.y} ${o.z + b.z} ${id}`, /Test (passed|failed)|not loaded/);
    if (m?.[1] === "passed") passed++;
  }
  return { passed, checked: sample.length };
}
