// Block list -> Minecraft console commands, grouped by layer.
import { blockString, mcId, type BlockId } from "./blocks.js";
import { idOf, type Block, type Grid } from "./blueprint.js";

/** Where local (0, 0, 0) sits in the world: x/z is the zone center, y is the ground surface. */
export interface Origin { x: number; y: number; z: number }

export interface Layer { y: number; commands: string[]; blocks: number }

interface Rect { x1: number; x2: number; z1: number; z2: number; t: BlockId }

/**
 * Merge one layer's blocks into rectangles: same-type runs along x first,
 * then runs with identical x-span on consecutive z rows are stacked.
 */
export function layerRects(blocks: Block[]): Rect[] {
  const rows = new Map<number, Block[]>();
  for (const b of blocks) rows.set(b.z, [...(rows.get(b.z) ?? []), b]);

  const runs: Rect[] = [];
  for (const [z, row] of [...rows].sort((a, b) => a[0] - b[0])) {
    row.sort((a, b) => a.x - b.x);
    let cur: Rect | null = null;
    for (const b of row) {
      if (cur && b.t === cur.t && b.x === cur.x2 + 1) cur.x2 = b.x;
      else { if (cur) runs.push(cur); cur = { x1: b.x, x2: b.x, z1: z, z2: z, t: b.t }; }
    }
    if (cur) runs.push(cur);
  }

  // Stack runs into rectangles. `open` holds rectangles that ended on the previous row.
  const done: Rect[] = [];
  let open = new Map<string, Rect>();
  let lastZ = NaN;
  for (const r of runs) {
    if (r.z1 !== lastZ) {
      // New row: anything not continued from two rows back is finished.
      for (const [k, o] of open) if (o.z2 < r.z1 - 1) { done.push(o); open.delete(k); }
      lastZ = r.z1;
    }
    const k = `${r.x1},${r.x2},${r.t}`;
    const o = open.get(k);
    if (o && o.z2 === r.z1 - 1) o.z2 = r.z1;
    else { if (o) done.push(o); open.set(k, { ...r }); }
  }
  done.push(...open.values());
  return done.sort((a, b) => a.z1 - b.z1 || a.x1 - b.x1);
}

export function rectCommand(r: Rect, y: number, o: Origin): string {
  const id = mcId(r.t);
  const [x1, x2, z1, z2] = [o.x + r.x1, o.x + r.x2, o.z + r.z1, o.z + r.z2];
  const wy = o.y + y;
  return x1 === x2 && z1 === z2
    ? `setblock ${x1} ${wy} ${z1} ${id}`
    : `fill ${x1} ${wy} ${z1} ${x2} ${wy} ${z2} ${id}`;
}

/** Commands for a whole build, bottom layer first. */
export function buildLayers(blocks: Block[], o: Origin): Layer[] {
  const byY = new Map<number, Block[]>();
  for (const b of blocks) byY.set(b.y, [...(byY.get(b.y) ?? []), b]);
  return [...byY].sort((a, b) => a[0] - b[0]).map(([y, layer]) => ({
    y,
    blocks: layer.length,
    commands: layerRects(layer).map((r) => rectCommand(r, y, o)),
  }));
}

/** Quarter turns applied to a build (counter-clockwise seen from above), so its front can face the player. */
export type Rot = 0 | 1 | 2 | 3;

/** Where a build sits in the world: local (0, 0, 0) lands on `origin`, turned by `rot`. */
export interface Placement { origin: Origin; rot: Rot }

/** Local x/z -> world offset for a turn. Local +z (the build's front) maps to +z, -x, -z, +x for rot 0..3. */
export function turn(x: number, z: number, rot: Rot): [number, number] {
  switch (rot) {
    case 0: return [x, z];
    case 1: return [-z, x];
    case 2: return [-x, -z];
    case 3: return [z, -x];
  }
}

export function toWorld(p: Placement, x: number, y: number, z: number): [number, number, number] {
  const [dx, dz] = turn(x, z, p.rot);
  return [p.origin.x + dx, p.origin.y + y, p.origin.z + dz];
}

/** An axis-aligned box of one block type, in local coordinates (inclusive). `onlyAir`: fill only air (supports). */
export interface Box { x1: number; y1: number; z1: number; x2: number; y2: number; z2: number; t: BlockId | "air"; s?: number; onlyAir?: boolean }

/** /fill (or /setblock for a single block) for a local box placed in the world. */
export function boxCommand(b: Box, p: Placement): string {
  const [ax, ay, az] = toWorld(p, b.x1, b.y1, b.z1);
  const [bx, by, bz] = toWorld(p, b.x2, b.y2, b.z2);
  const id = b.t === "air" ? "minecraft:air" : blockString(b.t, b.s ?? 0, p.rot);
  if (b.onlyAir) return `fill ${ax} ${ay} ${az} ${bx} ${by} ${bz} ${id} replace minecraft:air`;
  // Carving uses /fill even for one cell: /setblock reports an error when the cell is already air.
  if (b.t === "air") return `fill ${ax} ${ay} ${az} ${bx} ${by} ${bz} ${id}`;
  return ax === bx && ay === by && az === bz ? `setblock ${ax} ${ay} ${az} ${id}` : `fill ${ax} ${ay} ${az} ${bx} ${by} ${bz} ${id}`;
}

export const MAX_FILL = 32768; // /fill refuses bigger volumes (gamerule max_block_modifications)

/**
 * Greedy-merge one layer of the grid into rectangles (each at most MAX_FILL blocks).
 * Grows along x first, then along z while the whole row segment matches.
 */
function gridLayerRects(g: Grid, y: number, used: Uint8Array, keep: (c: number) => boolean): Box[] {
  const { r, cells, states } = g;
  const out: Box[] = [];
  for (let z = -r; z <= r; z++) for (let x = -r; x <= r; x++) {
    const i = g.index(x, y, z);
    const c = cells[i], s = states[i];
    if (!c || used[i] || !keep(c)) continue;
    const same = (j: number) => cells[j] === c && states[j] === s && !used[j];
    let x2 = x;
    while (x2 < r && x2 - x + 1 < MAX_FILL && same(i + (x2 - x + 1))) x2++;
    const width = x2 - x + 1;
    let z2 = z;
    grow: while (z2 < r && (z2 - z + 2) * width <= MAX_FILL) {
      const row = g.index(x, y, z2 + 1);
      for (let k = 0; k < width; k++) if (!same(row + k)) break grow;
      z2++;
    }
    for (let zz = z; zz <= z2; zz++) used.fill(1, g.index(x, y, zz), g.index(x, y, zz) + width);
    out.push(s ? { x1: x, y1: y, z1: z, x2, y2: y, z2, t: idOf(c), s } : { x1: x, y1: y, z1: z, x2, y2: y, z2, t: idOf(c) });
  }
  return out;
}

/**
 * Each layer of the grid as rectangles, bottom first: the build still rises layer by layer, ~10x fewer commands.
 * `keep` picks which cell codes to include (default: every non-empty cell).
 */
export function gridLayers(g: Grid, keep: (c: number) => boolean = () => true): Box[][] {
  const used = new Uint8Array(g.cells.length);
  const out: Box[][] = [];
  for (let y = g.y0; y <= g.h; y++) {
    const rects = gridLayerRects(g, y, used, keep);
    if (rects.length) out.push(rects);
  }
  return out;
}

/**
 * The whole grid as 3D boxes (each at most MAX_FILL blocks): layer rectangles stacked upward wherever the
 * same rectangle repeats on the next layer. A wall becomes one command instead of one per layer.
 */
export function gridBoxes(g: Grid, keep: (c: number) => boolean = () => true): Box[] {
  const layers = gridLayers(g, keep);
  const done: Box[] = [];
  let open = new Map<string, Box>();
  let lastY = -Infinity;
  for (const layer of layers) {
    const y = layer[0].y1;
    const next = new Map<string, Box>();
    for (const r of layer) {
      const k = `${r.x1},${r.z1},${r.x2},${r.z2},${r.t},${r.s ?? 0}`;
      const o = open.get(k);
      const area = (r.x2 - r.x1 + 1) * (r.z2 - r.z1 + 1);
      if (o && y === lastY + 1 && (o.y2 - o.y1 + 2) * area <= MAX_FILL) { o.y2 = y; next.set(k, o); open.delete(k); }
      else next.set(k, { ...r });
    }
    done.push(...open.values());
    open = next;
    lastY = y;
  }
  done.push(...open.values());
  return done.sort((a, b) => a.y1 - b.y1 || a.z1 - b.z1 || a.x1 - b.x1);
}

/** A chat message from Blockwright, styled like the mockup. */
export function tellraw(text: string, color = "white"): string {
  return `tellraw @a ${JSON.stringify([
    { text: "[Blockwright] ", color: "gold", bold: true },
    { text, color, bold: false },
  ])}`;
}

/** One line of !help: a command (click to type it into chat), what it does, and an example. */
export interface HelpLine { cmd: string; what: string; example?: string }

export const HELP: HelpLine[] = [
  { cmd: "!build ", what: "Look at a spot, say what you want, and I design and build it there, facing you.", example: "!build a cozy cottage with a garden" },
  { cmd: "!build a 100 by 100 ", what: "Sizes: \"100 by 100\", \"64x64x30\", \"huge\", \"small\", \"80 blocks tall\" (up to 512 wide).", example: "!build a 100 by 100 medieval town" },
  { cmd: "!build a tower at ", what: "Places: look at water for a lakeside build, ask for a ship or pier to build on it, or give coordinates.", example: "!build a tower at 100 70 -200" },
  { cmd: "!build detailed ", what: "Quality: start with \"detailed\" for a furnishing pass, or \"masterpiece\" for furnishing plus a review. Takes longer.", example: "!build detailed a cozy tavern" },
  { cmd: "!improve ", what: "Rework the last build. Add a note, or leave it empty for my own critique.", example: "!improve make the roof taller" },
  { cmd: "!undo", what: "Remove the last build and put the land back exactly." },
  { cmd: "!plot", what: "Trial server: get your own plot and jump to it. Builds go up there." },
  { cmd: "!link ", what: "Trial server: link your Blockwright account (code from the website) to build with your credits.", example: "!link ABCD1234" },
  { cmd: "!stop", what: "Cancel the build in progress." },
  { cmd: "!speed ", what: "slow = block by block, normal = layer by layer, fast = whole walls at once.", example: "!speed fast" },
  { cmd: "!stage ", what: "Lighting for filming: golden, dusk, day, night, or live to unfreeze.", example: "!stage golden" },
];

/** !help as tellraw commands for one player. Clicking a line puts the command (or its example) in their chat box. */
export function helpCommands(player: string): string[] {
  const head = [{ text: "[Blockwright] ", color: "gold", bold: true }, { text: "What I can do (click a line to type it):", color: "white", bold: false }];
  const lines = HELP.map((h) => {
    const fill = h.example ?? h.cmd;
    const click = { click_event: { action: "suggest_command", command: fill }, hover_event: { action: "show_text", value: `Click to type: ${fill}` } };
    return [
      { text: " " + h.cmd.trim().split(" ")[0], color: "yellow", bold: true, ...click },
      { text: "  " + h.what, color: "white", bold: false, ...click },
      ...(h.example ? [{ text: `  e.g. ${h.example}`, color: "gray", italic: true, ...click }] : []),
    ];
  });
  return [head, ...lines].map((parts) => `tellraw ${player} ${JSON.stringify(parts)}`);
}
