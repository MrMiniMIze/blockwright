// Builds go where the player is looking. This module finds that spot (on the shore when the player looks at
// water), surveys the terrain there for the designer, and handles forceloading and the undo snapshot.
//
// The undo snapshot is cloned straight down into the deep underground under the site (just above the bedrock),
// so it works anywhere in the world without loading or overwriting any other area.
import type { Console } from "./console.js";
import { MAX_FILL, turn, type Origin, type Rot } from "./commands.js";
import type { Grid } from "./blueprint.js";
import { samplePoints, type Terrain } from "./terrain.js";

/** A world-space box, inclusive. */
export interface WBox { x1: number; y1: number; z1: number; x2: number; y2: number; z2: number }

export interface Site {
  origin: Origin; // local (0, 0, 0): x/z of the build center, y = the ground surface
  rot: Rot;
  box: WBox; // everything the build touches (blocks, carved air, supports), plus a 1-block margin
  vaultDy: number; // the snapshot lives at box shifted by this many blocks (negative: underground)
  onWater: boolean; // meant to sit on water (ship, pier)
}

/** Where a build will go, chosen before it's designed: a square area of half-width r, turned to face the player. */
export interface Area { origin: Origin; rot: Rot; r: number; terrain: Terrain | null; onWater: boolean }

export interface Look { feet: [number, number, number]; eye: [number, number, number]; yaw: number; pitch: number }

/** Local extent of a design: bounds() in blueprint.ts, plus the lowest layer used (default 1). */
export interface Footprint { x0: number; x1: number; z0: number; z1: number; top: number; bottom?: number }

const TAG = "arch_probe";
const MARKER = `@e[type=minecraft:marker,tag=${TAG},limit=1]`;
const TP = /Teleported Marker to (-?[\d.]+), (-?[\d.]+), (-?[\d.]+)/;
const MARGIN = 1; // saved ring around what the build touches
const VAULT_FLOOR = -59; // just above the bedrock layers
const WORLD_TOP = 319;

const key = (x: number, z: number) => `${x},${z}`;

/** Where a player stands and looks. Null if they're not online. */
export async function lookOf(c: Console, player: string): Promise<Look | null> {
  const pos = await c.ask(`data get entity ${player} Pos`, /has the following entity data: \[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]|No entity was found/);
  const rot = await c.ask(`data get entity ${player} Rotation`, /has the following entity data: \[(-?[\d.]+)f, (-?[\d.]+)f\]|No entity was found/);
  if (!pos?.[1] || !rot?.[1]) return null;
  const feet: [number, number, number] = [+pos[1], +pos[2], +pos[3]];
  return { feet, eye: [feet[0], feet[1] + 1.62, feet[2]], yaw: +rot[1], pitch: +rot[2] };
}

/** Run `fn` with a probe marker summoned next to the player; probes report positions by teleporting it. */
export async function withMarker<T>(c: Console, player: string, fn: () => Promise<T>): Promise<T> {
  await c.ask(`execute at ${player} run summon minecraft:marker ~ ~ ~ {Tags:["${TAG}"]}`, /Summoned new Marker|No (player|entity) was found/);
  try { return await fn(); } finally { await c.send(`kill @e[type=minecraft:marker,tag=${TAG}]`).catch(() => {}); }
}

/** The first non-air block along the player's line of sight, up to `max` blocks away (needs withMarker). */
export async function raycast(c: Console, look: Look, max = 160): Promise<[number, number, number] | null> {
  const yaw = (look.yaw * Math.PI) / 180, pitch = (look.pitch * Math.PI) / 180;
  const d = [-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const at = (t: number): [number, number, number] =>
    [Math.floor(look.eye[0] + d[0] * t), Math.floor(look.eye[1] + d[1] * t), Math.floor(look.eye[2] + d[2] * t)];
  // Only solid cells answer (by teleporting the probe marker there), and everything past the first hit is
  // usually underground and solid too. So walk the ray in short segments to keep the replies few.
  const solid = async (ts: number[]) => {
    const cells = ts.map(at).filter((p) => p[1] >= -64 && p[1] <= WORLD_TOP);
    const replies = await c.probe(cells.map((p) => `execute positioned ${p.join(" ")} unless block ~ ~ ~ #minecraft:air run tp ${MARKER} ~ ~ ~`), TP);
    const hit = new Set(replies.map((m) => [Math.floor(+m[1]), Math.floor(+m[2]), Math.floor(+m[3])].join(",")));
    return ts.filter((t) => hit.has(at(t).join(",")));
  };
  const STEP = 2.5;
  for (let t0 = 1; t0 <= max; t0 += 24 * STEP) {
    const coarse = Array.from({ length: 24 }, (_, i) => t0 + i * STEP).filter((t) => t <= max);
    const hits = await solid(coarse);
    if (!hits.length) continue;
    // Refine between the last clear sample and the first solid one.
    const first = Math.min(...hits);
    const fine = Array.from({ length: Math.ceil(STEP / 0.4) + 1 }, (_, i) => Math.max(0.5, first - STEP + i * 0.4)).filter((t) => t <= first);
    const exact = await solid(fine);
    return at(exact.length ? Math.min(...exact) : first);
  }
  return null;
}

export interface Column { y: number; water: boolean } // y = the top solid (or water) block

/**
 * Ground height and water at each x/z (needs withMarker and loaded chunks). Leaves are ignored so trees
 * don't count as ground. Surface probes land on x+0.5; water probes (only where the top block is water)
 * on x+0.75, which tells them apart. Keep `pts` to a few dozen: every answer is a console line.
 */
export async function survey(c: Console, pts: [number, number][], surface = true): Promise<Map<string, Column>> {
  const out = new Map<string, Column>();
  for (let i = 0; i < pts.length; i += 40) {
    const part = pts.slice(i, i + 40);
    for (const [x, z] of part) out.set(key(x, z), { y: NaN, water: false });
    const cmds = part.flatMap(([x, z]) => {
      const top = `execute positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves`;
      const water = `${top} positioned ~ ~-1 ~ if block ~ ~ ~ minecraft:water run tp ${MARKER} ~0.25 ~ ~`;
      return surface ? [`${top} run tp ${MARKER} ~ ~ ~`, water] : [water];
    });
    for (const m of await c.probe(cmds, TP)) {
      const x = Math.floor(+m[1]), z = Math.floor(+m[3]), frac = +m[1] - x;
      const col = out.get(key(x, z));
      if (!col) continue;
      if (frac > 0.6) col.water = true;
      else col.y = Math.floor(+m[2]) - 1;
    }
  }
  return out;
}

/** Quarter turn that makes the build's front (+z) face back toward a player looking along `yaw`. */
export function rotFor(yaw: number): Rot {
  const q = ((Math.round(yaw / 90) % 4) + 4) % 4; // 0: looking +z, 1: -x, 2: -z, 3: +x
  return ((q + 2) % 4) as Rot;
}

/** Unit step along the axis the player faces most. */
export function facing(yaw: number): [number, number] {
  return ([[0, 1], [-1, 0], [0, -1], [1, 0]] as const)[((Math.round(yaw / 90) % 4) + 4) % 4] as [number, number];
}

/** The footprint turned into world offsets from the origin. */
export function turnedFootprint(f: Footprint, rot: Rot) {
  const a = turn(f.x0, f.z0, rot), b = turn(f.x1, f.z1, rot);
  return { dx0: Math.min(a[0], b[0]), dx1: Math.max(a[0], b[0]), dz0: Math.min(a[1], b[1]), dz1: Math.max(a[1], b[1]) };
}

export interface AreaRequest {
  look: Look; // the player when they asked
  hit: [number, number, number] | null; // what they were looking at
  at?: { x: number; y?: number; z: number }; // explicit coordinates from the request
  r: number; // half-width of the build area
  onWater: boolean;
}

/**
 * Where the build goes, and the terrain there. The area is centered on the spot the player looked at (or
 * explicit coordinates) and turned to face them. Looking at water centers it on the shore instead, unless they
 * asked for something on water, so the designer sees both land and water. The player always stands outside it.
 */
export async function planArea(c: Console, player: string, req: AreaRequest): Promise<Area> {
  const { look, r } = req;
  const rot = rotFor(look.yaw);
  const [fx, fz] = facing(look.yaw);
  const [px, pz] = [Math.floor(look.feet[0]), Math.floor(look.feet[2])];
  const o = req.at ? { x: req.at.x, z: req.at.z }
    : req.hit ? { x: req.hit[0], z: req.hit[2] }
    : { x: px + fx * (r + 6), z: pz + fz * (r + 6) };
  // Slide forward (away from the player) until they stand clear of the area.
  const clearOfPlayer = () => {
    for (let i = 0; i < 1000 && Math.abs(px - o.x) <= r + 2 && Math.abs(pz - o.z) <= r + 2; i++) { o.x += fx; o.z += fz; }
  };
  const box = (): WBox => ({ x1: o.x - r, z1: o.z - r, x2: o.x + r, z2: o.z + r, y1: 0, y2: 0 });

  return withMarker(c, player, async () => {
    if (!req.at && !req.onWater) {
      const target = [o.x, o.z] as [number, number];
      await forceload(c, { x1: Math.min(px, o.x), z1: Math.min(pz, o.z), x2: Math.max(px, o.x), z2: Math.max(pz, o.z), y1: 0, y2: 0 }, true);
      if ((await survey(c, [target], false)).get(key(...target))?.water) {
        // Walk back toward the player to the first dry land. Only water answers, so no answer means land.
        const steps = Math.min(60, Math.ceil(Math.hypot(target[0] - px, target[1] - pz)));
        const line: [number, number][] = [];
        for (let s = 0; s <= steps; s++) line.push([Math.round(target[0] + ((px - target[0]) * s) / Math.max(1, steps)), Math.round(target[1] + ((pz - target[1]) * s) / Math.max(1, steps))]);
        const shore = await survey(c, line, false);
        const land = line.find(([x, z]) => !shore.get(key(x, z))?.water);
        if (land) [o.x, o.z] = land;
      }
    }
    if (!req.at) clearOfPlayer();

    // Height map on a grid in the build's own (turned) coordinates.
    await forceload(c, box(), true);
    const xs = samplePoints(r, 9), zs = samplePoints(r, 9);
    const world = (lx: number, lz: number): [number, number] => { const [dx, dz] = turn(lx, lz, rot); return [o.x + dx, o.z + dz]; };
    const cols = await survey(c, zs.flatMap((lz) => xs.map((lx) => world(lx, lz))));
    const col = (lx: number, lz: number) => cols.get(key(...world(lx, lz)));
    const center = col(xs[4], zs[4]);
    const known = [...cols.values()].map((v) => v.y).filter(Number.isFinite).sort((a, b) => a - b);
    const y = req.at?.y ?? (Number.isFinite(center?.y) ? center!.y : known[known.length >> 1] ?? Math.floor(look.feet[1]) - 1);
    const terrain: Terrain = {
      xs, zs,
      h: zs.map((lz) => xs.map((lx) => { const v = col(lx, lz)?.y; return v !== undefined && Number.isFinite(v) ? v - y : NaN; })),
      water: zs.map((lz) => xs.map((lx) => !!col(lx, lz)?.water)),
    };
    return { origin: { x: o.x, y, z: o.z }, rot, r, terrain, onWater: req.onWater };
  });
}

/** Local extent of everything a build touches: blocks, carved air and supports. */
export function extentOf(g: Grid, supports: { x1: number; y1: number; z1: number; x2: number; y2: number; z2: number }[] = []): Footprint {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, bottom = Infinity, top = -Infinity;
  for (let y = g.y0; y <= g.h; y++) for (let z = -g.r; z <= g.r; z++) for (let x = -g.r; x <= g.r; x++) {
    if (!g.cells[g.index(x, y, z)]) continue;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    bottom = Math.min(bottom, y); top = Math.max(top, y);
  }
  for (const b of supports) {
    x0 = Math.min(x0, b.x1); x1 = Math.max(x1, b.x2); z0 = Math.min(z0, b.z1); z1 = Math.max(z1, b.z2);
    bottom = Math.min(bottom, b.y1); top = Math.max(top, b.y2);
  }
  if (!Number.isFinite(x0)) return { x0: 0, x1: 0, z0: 0, z1: 0, top: 1, bottom: 1 };
  return { x0, x1, z0, z1, top, bottom };
}

/** A site at a known origin covering the extent `f`. Throws when there isn't room underground for the undo copy. */
export function makeSite(origin: Origin, rot: Rot, f: Footprint, onWater = false): Site {
  const tf = turnedFootprint(f, rot);
  const box: WBox = {
    x1: origin.x + tf.dx0 - MARGIN, z1: origin.z + tf.dz0 - MARGIN, x2: origin.x + tf.dx1 + MARGIN, z2: origin.z + tf.dz1 + MARGIN,
    y1: origin.y + Math.min(f.bottom ?? 1, 1) - 1, y2: Math.min(WORLD_TOP, origin.y + f.top + 1),
  };
  const height = box.y2 - box.y1 + 1;
  if (VAULT_FLOOR + height - 1 >= box.y1 - 1) throw new Error(`no room under the site for an undo copy ${height} blocks tall`);
  return { origin, rot, box, vaultDy: VAULT_FLOOR - box.y1, onWater };
}

/** Split a box into pieces /fill and /clone accept, bottom slab first within each column of tiles. */
export function pieces(b: WBox, max = MAX_FILL): WBox[] {
  const out: WBox[] = [];
  const s = Math.floor(Math.sqrt(max)); // 181: square tiles so even a 1-high slab fits
  for (let x = b.x1; x <= b.x2; x += s) for (let z = b.z1; z <= b.z2; z += s) {
    const x2 = Math.min(b.x2, x + s - 1), z2 = Math.min(b.z2, z + s - 1);
    const per = Math.max(1, Math.floor(max / ((x2 - x + 1) * (z2 - z + 1))));
    for (let y = b.y1; y <= b.y2; y += per) out.push({ x1: x, y1: y, z1: z, x2, y2: Math.min(b.y2, y + per - 1), z2 });
  }
  return out;
}

const fmt = (b: WBox) => `${b.x1} ${b.y1} ${b.z1} ${b.x2} ${b.y2} ${b.z2}`;
const shift = (b: WBox, dy: number): WBox => ({ ...b, y1: b.y1 + dy, y2: b.y2 + dy });

// Every /clone answers with one of these; only the first two mean it worked.
const CLONED = /Successfully cloned|No blocks were cloned|position is not loaded|Too many blocks|overlap|out of the world/;
const WORKED = /Successfully|No blocks were/;

/**
 * Keep (or stop keeping) the site's chunks loaded, in pieces of at most 256 chunks (the command's limit).
 * When adding, waits until every piece's corners report loaded.
 */
export async function forceload(c: Console, b: WBox, add: boolean) {
  const cx1 = b.x1 >> 4, cx2 = b.x2 >> 4, cz1 = b.z1 >> 4, cz2 = b.z2 >> 4;
  const tiles: WBox[] = [];
  for (let x = cx1; x <= cx2; x += 16) for (let z = cz1; z <= cz2; z += 16) {
    tiles.push({ x1: x * 16, z1: z * 16, x2: Math.min(cx2, x + 15) * 16 + 15, z2: Math.min(cz2, z + 15) * 16 + 15, y1: 0, y2: 0 });
  }
  await c.batch(tiles.map((t) => `forceload ${add ? "add" : "remove"} ${t.x1} ${t.z1} ${t.x2} ${t.z2}`), /force loaded|force loading|forceloaded/);
  if (!add) return;
  const corners = tiles.flatMap((t) => [[t.x1, t.z1], [t.x2, t.z2], [t.x1, t.z2], [t.x2, t.z1]]);
  // Usually loaded within a second. Don't wait long: an empty 1.21 server pauses (pause-when-empty-seconds)
  // and never reports them loaded, yet clone/fill still work; real failures show up in their replies.
  for (let i = 0; i < 4; i++) {
    const want = new Set(corners.map(([x, z]) => `${x >> 4}, ${z >> 4}`)).size;
    const loaded = await c.probe(corners.map(([x, z]) => `execute if loaded ${x} 0 ${z} run forceload query ${x} ${z}`), /Chunk at \[(-?\d+), (-?\d+)\]/, { expect: corners.length, timeoutMs: 4000 });
    if (new Set(loaded.map((m) => `${m[1]}, ${m[2]}`)).size >= want) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** Copy the site into its vault. Returns false if any piece failed (then nothing may be cleared). */
export async function snapshot(c: Console, s: Site) {
  const ps = pieces(s.box);
  return (await c.batch(ps.map((p) => `clone ${fmt(p)} ${p.x1} ${p.y1 + s.vaultDy} ${p.z1}`), CLONED, WORKED)) === ps.length;
}

/** Put the site back from its vault. */
export async function restore(c: Console, s: Site) {
  const ps = pieces(shift(s.box, s.vaultDy));
  return (await c.batch(ps.map((p) => `clone ${fmt(p)} ${p.x1} ${p.y1 - s.vaultDy} ${p.z1}`), CLONED, WORKED)) === ps.length;
}
