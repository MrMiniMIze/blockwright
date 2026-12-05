// Blueprint ops (what the designer writes) -> a validated block list. Ported from mockup.html.
// Coordinates are local to the build zone: x/z centered on 0, y=1 is the first layer above the ground.
import { BLOCK_IDS, decodeState, encodeState, FACINGS, isFull, kindOf, parseState, stateKeys, STEP, type BlockId, type Facing, type State } from "./blocks.js";
import { expandKit, KIT_NAMES } from "./kits.js";

/** yMin: the lowest layer a build may use. 1 on flat ground; below 0 where the terrain dips (a ravine, a shore). */
export interface Limits { xz: number; y: number; yMin: number; blocks: number; ops: number }

/** The default build: a 31x31 footprint, 45 tall, capped at 3500 visible blocks. */
export const LIMITS: Limits = { xz: 15, y: 45, yMin: 1, blocks: 8000, ops: 400 };

/** Limits for a build area of half-width `r` and height `h`. Big areas are placed with /fill, so no block cap. */
export function limitsFor(r: number, h: number, yMin = 1): Limits {
  return { xz: r, y: h, yMin, blocks: r <= LIMITS.xz ? LIMITS.blocks : Infinity, ops: LIMITS.ops };
}

/** Height of the existing ground (its top block, relative to the site's y=0) at local x/z. */
export type Ground = (x: number, z: number) => number;
export const FLAT: Ground = () => 0;

export const OPS_SPEC = `Ops are applied in order. Later ops overwrite earlier ones. Use block "air" to carve (doors, windows, hollow rooms).
- {"op":"box","from":[x,y,z],"to":[x,y,z],"block":id,"hollow":bool}   solid cuboid, or only its shell when hollow
- {"op":"cylinder","center":[x,y,z],"radius":r,"height":h,"block":id,"hollow":bool}   vertical, base at center y
- {"op":"cone","center":[x,y,z],"radius":r,"height":h,"block":id}   tapers to a point going up (roofs, spires, trees)
- {"op":"sphere","center":[x,y,z],"radius":r,"block":id,"hollow":bool,"half":bool}   half = top dome only
- {"op":"ellipsoid","center":[x,y,z],"radii":[rx,ry,rz],"block":id,"hollow":bool}   stretched sphere (bodies, heads, snouts, leaves)
- {"op":"line","from":[x,y,z],"to":[x,y,z],"block":id}   1-block-thick line (beams, rails, ropes)
- {"op":"block","at":[x,y,z],"block":id}   single block (details)
- {"op":"layer","y":y,"origin":[x,z],"rows":["..ab..", ...],"key":{"a":id,"b":id}}   pixel layer: characters run along +x, each row steps +z; "." or unknown chars = skip
- {"op":"furniture","item":name,"at":[x,y,z],"facing":f,"wood":"oak|spruce|dark_oak|birch|cherry|mangrove","color":c,"size":[w,d],"height":h}   a furniture kit (see below)
Architecture ops (use these instead of placing roofs and windows block by block; they get the stair facings right):
- {"op":"roof","from":[x,y,z],"to":[x,y,z],"block":stairs_id,"style":"gable|hip|shed|flat","axis":"x|z","pitch":1|2,"overhang":0-3,"fill":wall_id,"slab":slab_id}   a full stair roof over the footprint from..to (the outer walls' corners), starting at layer y (the first layer above the wall top). gable: ridge along axis (default: the longer side), both ends filled with "fill" (the wall block) up to the roof; hip: slopes on all four sides; shed: one slope rising toward "facing"; flat: one layer. pitch 2 = twice as steep (cottages, towers, Gothic). The eaves overhang by 1 unless set. The ridge gets the matching slab.
- {"op":"windows","from":[x,y,z],"to":[x,y,z],"facing":"front|back|left|right","width":w,"height":h,"gap":g,"block":glass_id,"frame":id,"sill":stairs_or_slab_id,"shutters":trapdoor_id,"awning":stairs_id}   a row of windows set into a wall: from..to runs along the wall plane at the windows' bottom row (y = sill level + 1), facing = the way the wall faces out. Windows are spread evenly and centered; frame rings each one in the wall (logs turn sideways on the lintel and sill), sill/shutters/awning go on the outside face. Default glass_pane, 1 wide, 2 tall, gap 2.
- {"op":"repeat","count":n,"step":[dx,dy,dz],"ops":[...]}   its ops n times, each copy moved by one more step (pillars, battlements, fence posts, floors of a tower, rows of seats)
- {"op":"mirror","axis":"x|z","at":c,"ops":[...]}   its ops plus their reflection across the plane x=c (or z=c), facings flipped; c defaults to 0. Model one half of a symmetric build and mirror it.
Any op may add block states for detail blocks: "facing":"front|back|left|right" (front = +z, toward the player; left = -x; right = +x; back = -z; stairs climb toward their facing), "half":"bottom|top" (slabs also "double"), "open":true, "hanging":true (lanterns), "axis":"x|y|z" (logs, chains). A door or bed placed with "block" gets its other half automatically.`;

/** Furniture kits, described for the designer. */
export const KITS_SPEC = `Furniture kits (use these for interiors; "at" is the first air cell above the floor, sized kits are centered on it; facing = the side a person uses):
- chair, bench (size [w]), sofa (size [w], with armrests), table (size [w,d]; 1x1 is a small round table), desk (with lamp and chair), rug (size [w,d], color), bed (size [2] = double; color red|white|blue|green|yellow|purple; the head goes toward the back of its facing), nightstand (with lamp), wardrobe (2 wide), bookshelf (size [w], height h), kitchen (size [w], counter run), storage (size [w], chests), fireplace (height h, needs a wall behind it; it builds its own hearth), chandelier ("at" = the cell right under the ceiling; hangs 3 down), plant (potted), staircase (size [w], height h; climbs toward its facing; leave the floor above open over it).`;

/** `s`: the state byte (facing/half/open/hanging/axis, see blocks.ts); 0 or absent for plain blocks. */
export interface Block { x: number; y: number; z: number; t: BlockId; s?: number }

export interface Blueprint { name?: string; brief?: string; critique?: string; ops: unknown[] }

/**
 * The build as a dense voxel grid: x and z from -r to r, y from y0 to h. Cell value 0 = untouched (the
 * terrain stays as it is), AIR = carved out, otherwise 1 + the index into BLOCK_IDS. Dense so a 500x500
 * build still fits in a few tens of MB.
 */
export class Grid {
  readonly w: number;
  readonly cells: Uint8Array;
  readonly states: Uint8Array; // per-cell state byte for detail blocks
  constructor(readonly r: number, readonly h: number, readonly y0 = 1) {
    this.w = 2 * r + 1;
    this.cells = new Uint8Array(this.w * this.w * (h - y0 + 1));
    this.states = new Uint8Array(this.cells.length);
  }
  inside(x: number, y: number, z: number) { return y >= this.y0 && y <= this.h && Math.abs(x) <= this.r && Math.abs(z) <= this.r; }
  index(x: number, y: number, z: number) { return ((y - this.y0) * this.w + (z + this.r)) * this.w + (x + this.r); }
  /** 0 when empty or outside. */
  get(x: number, y: number, z: number) { return this.inside(x, y, z) ? this.cells[this.index(x, y, z)] : 0; }
  set(x: number, y: number, z: number, code: number, state = 0) {
    const i = this.index(x, y, z);
    this.cells[i] = code;
    this.states[i] = code === AIR ? 0 : state;
  }
  state(x: number, y: number, z: number) { return this.inside(x, y, z) ? this.states[this.index(x, y, z)] : 0; }

  static fromBlocks(blocks: Block[]) {
    let r = 1, h = 1;
    for (const b of blocks) { r = Math.max(r, Math.abs(b.x), Math.abs(b.z)); h = Math.max(h, b.y); }
    const g = new Grid(r, h);
    for (const b of blocks) if (b.y >= 1) g.set(b.x, b.y, b.z, code(b.t), b.s ?? 0);
    return g;
  }
}

/** Cell code for "carve this out": placed as minecraft:air, replacing whatever terrain is there. */
export const AIR = 255;
export const code = (t: BlockId) => BLOCK_IDS.indexOf(t) + 1;
export const idOf = (c: number): BlockId | "air" => (c === AIR ? "air" : BLOCK_IDS[c - 1]);
const solidCode = (c: number) => c !== 0 && c !== AIR;

export interface OpsResult {
  blocks: Block[]; // visible blocks only
  grid: Grid; // everything, including buried blocks and carved air (what /fill places)
  hidden: number; // fully enclosed blocks left out of `blocks` because nobody can see them
  unknown: number; // unknown block ids replaced with stone (and unknown furniture kits, skipped)
  badStates: number; // state fields that don't apply to their block (ignored)
  skipped: number; // blocks outside the zone
  clipped: number; // visible blocks dropped for the block limit
}

// Case-insensitive so "sanddark" or "Glass" still resolve.
const ID_LOOKUP = new Map(BLOCK_IDS.map((id) => [id.toLowerCase(), id]));

// ---- repeat and mirror -------------------------------------------------------------------------------------
// Expanded into plain ops before anything is placed, so every other op stays simple.

const MAX_EXPANDED = 3000;
const N = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const POINTS = ["at", "from", "to", "center"];

/** An op moved by d (nested repeat/mirror children too). */
function shift(o: any, d: number[]): any {
  const c: any = { ...o };
  for (const k of POINTS) if (Array.isArray(o[k]) && o[k].length >= 3) c[k] = [N(o[k][0]) + d[0], N(o[k][1]) + d[1], N(o[k][2]) + d[2]];
  if (o.op === "layer") { const g = Array.isArray(o.origin) ? o.origin : [0, 0]; c.y = N(o.y) + d[1]; c.origin = [N(g[0]) + d[0], N(g[1]) + d[2]]; }
  if (o.op === "mirror") c.at = N(o.at) + (o.axis === "z" ? d[2] : d[0]);
  if (Array.isArray(o.ops)) c.ops = o.ops.map((x: any) => (x && typeof x === "object" ? shift(x, d) : x));
  return c;
}

const SWAP: Record<string, Record<string, string>> = { x: { left: "right", right: "left" }, z: { front: "back", back: "front" } };

/** An op reflected across the plane x = at (or z = at). Facings flip with it. */
function flip(o: any, axis: "x" | "z", at: number): any {
  const i = axis === "x" ? 0 : 2;
  const c: any = { ...o };
  for (const k of POINTS) if (Array.isArray(o[k]) && o[k].length >= 3) {
    const v = [N(o[k][0]), N(o[k][1]), N(o[k][2])];
    v[i] = 2 * at - v[i];
    c[k] = v;
  }
  if (typeof o.facing === "string") c.facing = SWAP[axis][o.facing.toLowerCase()] ?? o.facing;
  if (o.op === "layer" && Array.isArray(o.rows)) {
    const rows = o.rows.map((r: unknown) => [...String(r)]), g = Array.isArray(o.origin) ? o.origin : [0, 0];
    if (axis === "x") {
      const L = Math.max(0, ...rows.map((r: string[]) => r.length));
      c.rows = rows.map((r: string[]) => [...r, ...Array(L - r.length).fill("\u0000")].reverse().join(""));
      c.origin = [2 * at - (N(g[0]) + L - 1), N(g[1])];
    } else {
      c.rows = rows.map((r: string[]) => r.join("")).reverse();
      c.origin = [N(g[0]), 2 * at - (N(g[1]) + rows.length - 1)];
    }
  }
  if (o.op === "mirror" && (o.axis === "z" ? "z" : "x") === axis) c.at = 2 * at - N(o.at);
  if (Array.isArray(o.ops)) c.ops = o.ops.map((x: any) => (x && typeof x === "object" ? flip(x, axis, at) : x));
  return c;
}

/** Expand repeat and mirror ops (nested up to 3 deep) into plain ops. */
export function expandOps(ops: unknown[], depth = 0, out: any[] = []): any[] {
  for (const o of ops as any[]) {
    if (out.length >= MAX_EXPANDED) break;
    if (!o || typeof o !== "object") continue;
    if (o.op !== "repeat" && o.op !== "mirror") { out.push(o); continue; }
    if (depth >= 3) continue;
    const kids = (Array.isArray(o.ops) ? o.ops : []).filter((k: unknown) => k && typeof k === "object");
    if (o.op === "repeat") {
      const n = Math.max(0, Math.min(64, Math.round(N(o.count))));
      const d = Array.isArray(o.step) ? [N(o.step[0]), N(o.step[1]), N(o.step[2])] : [0, 0, 0];
      for (let i = 0; i < n; i++) expandOps(kids.map((k: any) => shift(k, d.map((v) => v * i))), depth + 1, out);
    } else {
      const axis = o.axis === "z" ? "z" : "x", at = N(o.at);
      expandOps(kids, depth + 1, out);
      expandOps(kids.map((k: any) => flip(k, axis, at)), depth + 1, out);
    }
  }
  return out;
}

export function runOps(ops: unknown, limits: Limits = LIMITS, ground: Ground = FLAT): OpsResult {
  const grid = new Grid(limits.xz, limits.y, limits.yMin);
  let unknown = 0, skipped = 0, badStates = 0;
  const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const v3 = (a: unknown): [number, number, number] | null =>
    Array.isArray(a) && a.length >= 3 ? [num(a[0]), num(a[1]), num(a[2])] : null;
  const B = (t: unknown): BlockId | "air" => {
    const s = String(t ?? "").trim().toLowerCase().replace(/^minecraft:/, "");
    if (s === "air") return "air";
    const id = ID_LOOKUP.get(s);
    if (id) return id;
    unknown++;
    return "stone";
  };
  // Shapes may be as big as the area (a 500-wide arena is one cylinder), but at least 16 like the original.
  const RMAX = Math.max(16, limits.xz + 1), SPAN = Math.max(40, 2 * limits.xz + 1);
  const cl = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
  const place = (x: number, y: number, z: number, t: BlockId | "air", s = 0) => {
    x = Math.round(x); y = Math.round(y); z = Math.round(z);
    if (!grid.inside(x, y, z)) { skipped++; return; }
    grid.set(x, y, z, t === "air" ? AIR : code(t), s);
    if (t === "air") return;
    // Two-block pieces: a door's upper half above it, a bed's head one step toward its facing.
    const st = decodeState(s);
    const kind = kindOf(t);
    if (kind === "door" && st.half === 0 && grid.inside(x, y + 1, z)) grid.set(x, y + 1, z, code(t), encodeState({ ...st, half: 1 }));
    if (kind === "bed" && st.half === 0) {
      const [dx, dz] = STEP[st.facing];
      if (grid.inside(x + dx, y, z + dz)) grid.set(x + dx, y, z + dz, code(t), encodeState({ ...st, half: 1 }));
    }
  };

  // A block's states, keeping only the fields its kind takes.
  const st = (t: BlockId | "air", s: Partial<State>) => {
    if (t === "air") return 0;
    const keys = stateKeys(t);
    return encodeState(Object.fromEntries(Object.entries(s).filter(([k]) => keys.includes(k as keyof State))));
  };
  // The slab that matches a stairs id (oak_stairs -> oak_slab), for roof ridges.
  const slabOf = (t: BlockId | "air"): BlockId | "air" => {
    const s = typeof t === "string" ? ID_LOOKUP.get(t.replace(/_stairs$/, "_slab").toLowerCase()) : undefined;
    return s ?? t;
  };

  for (const o of expandOps((Array.isArray(ops) ? ops : []).slice(0, limits.ops))) {
    if (!o || typeof o !== "object") continue;
    if (o.op === "furniture") {
      const cells = expandKit(o);
      if (!cells) { unknown++; continue; }
      // Never half a bed: a kit that doesn't fit the area is dropped whole.
      if (cells.some((c) => !grid.inside(c.x, c.y, c.z))) { skipped += cells.length; continue; }
      for (const c of cells) place(c.x, c.y, c.z, c.t, c.s);
      continue;
    }
    const t = o.op === "layer" ? "air" : B(o.block ?? (o.op === "windows" ? "glass_pane" : undefined));
    let s = 0;
    // Roofs and windows set their own states per block.
    if (t !== "air" && o.op !== "roof" && o.op !== "windows") { const p = parseState(t, o); s = p.state; badStates += p.invalid; }
    // The op's states apply to its own block; layer ops pick blocks per cell and carry no states.
    const put = (x: number, y: number, z: number, tt: BlockId | "air") => place(x, y, z, tt, tt === t ? s : 0);
    switch (o.op) {
      case "block": { const p = v3(o.at); if (p) put(p[0], p[1], p[2], t); break; }
      case "box": {
        const a = v3(o.from), b = v3(o.to); if (!a || !b) break;
        const x1 = cl(Math.min(a[0], b[0]), -limits.xz, limits.xz), x2 = cl(Math.max(a[0], b[0]), -limits.xz, limits.xz);
        const y1 = cl(Math.min(a[1], b[1]), limits.yMin, limits.y), y2 = cl(Math.max(a[1], b[1]), limits.yMin, limits.y);
        const z1 = cl(Math.min(a[2], b[2]), -limits.xz, limits.xz), z2 = cl(Math.max(a[2], b[2]), -limits.xz, limits.xz);
        for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) {
          if (o.hollow && x > x1 && x < x2 && y > y1 && y < y2 && z > z1 && z < z2) continue;
          put(x, y, z, t);
        }
        break;
      }
      case "cylinder": case "cone": {
        const c = v3(o.center); if (!c) break;
        const r = Math.min(RMAX, Math.max(0, num(o.radius))), h = cl(num(o.height) || 1, 1, limits.y), R = Math.ceil(r) + 1;
        for (let yy = 0; yy < h; yy++) {
          const rr = o.op === "cone" ? r * (1 - yy / h) : r;
          for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) {
            const d = Math.hypot(dx, dz);
            if (d <= rr + 0.35 && (!o.hollow || d > rr - 0.65)) put(c[0] + dx, c[1] + yy, c[2] + dz, t);
          }
        }
        break;
      }
      case "sphere": {
        const c = v3(o.center); if (!c) break;
        const r = Math.min(RMAX, Math.max(0, num(o.radius))), R = Math.ceil(r);
        for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) for (let dz = -R; dz <= R; dz++) {
          if (o.half && dy < 0) continue;
          const d = Math.hypot(dx, dy, dz);
          if (d <= r + 0.35 && (!o.hollow || d > r - 0.65)) put(c[0] + dx, c[1] + dy, c[2] + dz, t);
        }
        break;
      }
      case "ellipsoid": {
        const c = v3(o.center), rr = v3(o.radii); if (!c || !rr) break;
        const [rx, ry, rz] = rr.map((v) => Math.min(RMAX, Math.max(0.5, v)));
        const [RX, RY, RZ] = [Math.ceil(rx), Math.ceil(ry), Math.ceil(rz)];
        for (let dx = -RX; dx <= RX; dx++) for (let dy = -RY; dy <= RY; dy++) for (let dz = -RZ; dz <= RZ; dz++) {
          // Normalized distance; the +0.35 block slack matches the sphere so small shapes don't vanish.
          const d = Math.hypot(dx / (rx + 0.35), dy / (ry + 0.35), dz / (rz + 0.35));
          if (d > 1) continue;
          if (o.hollow) {
            const inner = Math.hypot(dx / Math.max(0.5, rx - 0.65), dy / Math.max(0.5, ry - 0.65), dz / Math.max(0.5, rz - 0.65));
            if (inner <= 1) continue;
          }
          put(c[0] + dx, c[1] + dy, c[2] + dz, t);
        }
        break;
      }
      case "line": {
        const a = v3(o.from), b = v3(o.to); if (!a || !b) break;
        const n = Math.min(2 * SPAN, Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), Math.abs(b[2] - a[2])) | 0);
        for (let i = 0; i <= n; i++) {
          const k = n ? i / n : 0;
          put(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, t);
        }
        break;
      }
      case "layer": {
        const y = num(o.y), org = Array.isArray(o.origin) ? o.origin : [0, 0];
        const key = o.key && typeof o.key === "object" ? o.key : {};
        (Array.isArray(o.rows) ? o.rows : []).slice(0, SPAN).forEach((row: unknown, zi: number) =>
          [...String(row)].slice(0, SPAN).forEach((ch, xi) => {
            if (!Object.hasOwn(key, ch)) return;
            put(num(org[0]) + xi, y, num(org[1]) + zi, B(key[ch]));
          }));
        break;
      }
      case "roof": {
        const a = v3(o.from), b = v3(o.to); if (!a || !b || t === "air") break;
        const ov = cl(o.overhang ?? 1, 0, 3), p = num(o.pitch) >= 2 ? 2 : 1;
        const X0 = Math.round(Math.min(a[0], b[0])) - ov, X1 = Math.round(Math.max(a[0], b[0])) + ov;
        const Z0 = Math.round(Math.min(a[2], b[2])) - ov, Z1 = Math.round(Math.max(a[2], b[2])) + ov;
        const y0 = Math.round(Math.min(a[1], b[1]));
        const slab = o.slab ? B(o.slab) : slabOf(t), under = o.under ? B(o.under) : t, fill = o.fill ? B(o.fill) : null;
        const style = ["gable", "hip", "shed", "flat"].includes(o.style) ? o.style : "gable";
        const alongX = o.axis === "x" || (o.axis !== "z" && X1 - X0 >= Z1 - Z0);
        // One roof cell, p layers tall: solid under it, a stair climbing toward `f` on top (null = ridge slab).
        const cell = (x: number, z: number, k: number, f: number | null) => {
          const yb = y0 + k * p;
          for (let j = 0; j < p - 1; j++) place(x, yb + j, z, under, st(under, { facing: f ?? 0 }));
          if (f === null) place(x, yb + p - 1, z, slab, st(slab, { half: 0 }));
          else place(x, yb + p - 1, z, t, st(t, { facing: f }));
        };
        // Gable ends: the wall material fills the triangle under the roof, in the wall planes (not the overhang).
        const gableFill = (x: number, z: number, k: number) => { if (fill) for (let j = 0; j < p; j++) place(x, y0 + k * p + j, z, fill, 0); };
        if (style === "flat") {
          const top = kindOf(t as BlockId) === "stairs" ? slab : t;
          for (let x = X0; x <= X1; x++) for (let z = Z0; z <= Z1; z++) place(x, y0, z, top, 0);
        } else if (style === "hip") {
          for (let k = 0; k <= 64; k++) {
            const xl = X0 + k, xh = X1 - k, zl = Z0 + k, zh = Z1 - k;
            if (xl > xh || zl > zh) break;
            if (xl === xh || zl === zh) { for (let x = xl; x <= xh; x++) for (let z = zl; z <= zh; z++) cell(x, z, k, null); break; }
            for (let x = xl; x <= xh; x++) { cell(x, zl, k, 0); cell(x, zh, k, 2); }
            for (let z = zl + 1; z < zh; z++) { cell(xl, z, k, 3); cell(xh, z, k, 1); }
          }
        } else if (style === "shed") {
          // Rises toward `facing` (default back), from the low eave to the high one.
          const F = Math.max(0, FACINGS.indexOf(String(o.facing ?? "back").toLowerCase() as Facing));
          for (let x = X0; x <= X1; x++) for (let z = Z0; z <= Z1; z++) {
            const k = [z - Z0, X1 - x, Z1 - z, x - X0][F];
            cell(x, z, k, F);
            const side = F % 2 === 0 ? (x === X0 + ov || x === X1 - ov) && z >= Z0 + ov && z <= Z1 - ov : (z === Z0 + ov || z === Z1 - ov) && x >= X0 + ov && x <= X1 - ov;
            if (side) for (let kk = 0; kk < k; kk++) gableFill(x, z, kk);
          }
        } else if (alongX) {
          for (let k = 0; Z0 + k <= Z1 - k && k <= 64; k++) {
            const zl = Z0 + k, zh = Z1 - k;
            for (let x = X0; x <= X1; x++) if (zl === zh) cell(x, zl, k, null); else { cell(x, zl, k, 0); cell(x, zh, k, 2); }
            for (const x of [X0 + ov, X1 - ov]) for (let z = Math.max(zl + 1, Z0 + ov); z <= Math.min(zh - 1, Z1 - ov); z++) gableFill(x, z, k);
          }
        } else {
          for (let k = 0; X0 + k <= X1 - k && k <= 64; k++) {
            const xl = X0 + k, xh = X1 - k;
            for (let z = Z0; z <= Z1; z++) if (xl === xh) cell(xl, z, k, null); else { cell(xl, z, k, 3); cell(xh, z, k, 1); }
            for (const z of [Z0 + ov, Z1 - ov]) for (let x = Math.max(xl + 1, X0 + ov); x <= Math.min(xh - 1, X1 - ov); x++) gableFill(x, z, k);
          }
        }
        break;
      }
      case "windows": {
        const a = v3(o.from), b = v3(o.to); if (!a || !b) break;
        const F = Math.max(0, FACINGS.indexOf(String(o.facing ?? "front").toLowerCase() as Facing)), back = (F + 2) % 4;
        const [ox, oz] = STEP[F], alongX = F % 2 === 0;
        const w = cl(o.width ?? 1, 1, 8), h = cl(o.height ?? 2, 1, 10), gap = cl(o.gap ?? 2, 1, 16);
        const a1 = Math.round(alongX ? Math.min(a[0], b[0]) : Math.min(a[2], b[2])), a2 = Math.round(alongX ? Math.max(a[0], b[0]) : Math.max(a[2], b[2]));
        const plane = Math.round(alongX ? a[2] : a[0]), yb = Math.round(Math.min(a[1], b[1]));
        const L = a2 - a1 + 1, n = Math.max(1, Math.floor((L + gap) / (w + gap))), start = a1 + Math.floor((L - (n * w + (n - 1) * gap)) / 2);
        // u runs along the wall; out = 1 is the cell just outside it.
        const at = (u: number, y: number, out = 0): [number, number, number] => alongX ? [u + ox * out, y, plane + oz * out] : [plane + ox * out, y, u + oz * out];
        const frame = o.frame ? B(o.frame) : null, sill = o.sill ? B(o.sill) : null, shut = o.shutters ? B(o.shutters) : null, awn = o.awning ? B(o.awning) : null;
        for (let i = 0; i < n; i++) {
          const s0 = start + i * (w + gap), s1 = s0 + w - 1;
          if (frame) for (let u = s0 - 1; u <= s1 + 1; u++) for (let y = yb - 1; y <= yb + h; y++) {
            if (u >= s0 && u <= s1 && y >= yb && y < yb + h) continue;
            const level = (y === yb - 1 || y === yb + h) && u >= s0 && u <= s1;
            place(...at(u, y), frame, st(frame, { axis: level ? (alongX ? 1 : 2) : 0 }));
          }
          for (let u = s0; u <= s1; u++) for (let y = yb; y < yb + h; y++) place(...at(u, y), t, 0);
          if (sill) for (let u = s0; u <= s1; u++) place(...at(u, yb - 1, 1), sill, st(sill, { facing: back, half: 1 }));
          if (shut) for (let y = yb; y < yb + h; y++) for (const u of [s0 - 1, s1 + 1]) place(...at(u, y, 1), shut, st(shut, { facing: F, open: true }));
          if (awn) for (let u = s0 - 1; u <= s1 + 1; u++) place(...at(u, yb + h, 1), awn, st(awn, { facing: back, half: 0 }));
        }
        break;
      }
    }
  }
  const r = finish(grid, limits, unknown, skipped, ground);
  return { ...r, badStates };
}

/** Blocks you can see through, so they don't hide what's behind them. */
const SEE_THROUGH = new Set<BlockId>([...BLOCK_IDS.filter((id) => /leaves|glass/.test(id)), "water", "ice"]);

/** Water containment, culling and the block limit. Shared by designs and scripted presets. */
export function finish(grid: Grid, limits: Limits = LIMITS, unknown = 0, skipped = 0, ground: Ground = FLAT): OpsResult {
  const { r, h, y0, cells } = grid;
  const WATER = code("water"), ICE = code("ice");
  // See-through: empty, carved, glass-like, and every detail block (stairs, panes, furniture...).
  const clear = new Set([0, AIR, ...[...SEE_THROUGH].map(code), ...BLOCK_IDS.filter((id) => !isFull(id)).map(code)]);
  const holdsWater = (c: number) => solidCode(c) && (isFull(idOf(c) as BlockId) || c === WATER || c === ICE);

  // Water only stays water where it can't flow anywhere (walled in on 4 sides, something below it).
  // Anything that could spill becomes packed ice, which reads as water without flooding the land.
  // Ice counts as a wall, so freezing one cell never lets another spill: one pass is enough.
  // The terrain holds water too: anything at or below the ground there.
  const holds = (x: number, y: number, z: number) => y <= ground(x, z) && grid.get(x, y, z) !== AIR || holdsWater(grid.get(x, y, z));
  for (let y = y0; y <= h; y++) for (let z = -r; z <= r; z++) for (let x = -r; x <= r; x++) {
    const i = grid.index(x, y, z);
    if (cells[i] !== WATER) continue;
    if (!(holds(x + 1, y, z) && holds(x - 1, y, z) && holds(x, y, z + 1) && holds(x, y, z - 1) && holds(x, y - 1, z))) cells[i] = ICE;
  }

  // Blocks buried on all six sides cost commands in block-by-block mode but can't be seen. The ground counts as cover.
  const opaque = (x: number, y: number, z: number) => {
    const c = grid.get(x, y, z);
    return c ? !clear.has(c) : y <= ground(x, z);
  };
  let hidden = 0;
  let blocks: Block[] = [];
  for (let y = y0; y <= h; y++) for (let z = -r; z <= r; z++) for (let x = -r; x <= r; x++) {
    const c = cells[grid.index(x, y, z)];
    if (!solidCode(c)) continue;
    if (opaque(x + 1, y, z) && opaque(x - 1, y, z) && opaque(x, y + 1, z) && opaque(x, y - 1, z) && opaque(x, y, z + 1) && opaque(x, y, z - 1)) { hidden++; continue; }
    const s = grid.states[grid.index(x, y, z)];
    blocks.push(s ? { x, y, z, t: idOf(c) as BlockId, s } : { x, y, z, t: idOf(c) as BlockId });
  }

  // Over the limit: keep the lowest layers (blocks are already in y order) and drop the rest from the grid too.
  let clipped = 0;
  if (blocks.length > limits.blocks) {
    clipped = blocks.length - limits.blocks;
    const topY = blocks[limits.blocks].y;
    blocks = blocks.slice(0, limits.blocks);
    const keep = new Set(blocks.filter((b) => b.y === topY).map((b) => grid.index(b.x, b.y, b.z)));
    for (let y = topY; y <= h; y++) for (let z = -r; z <= r; z++) for (let x = -r; x <= r; x++) {
      const i = grid.index(x, y, z);
      if (solidCode(cells[i]) && (y > topY || !keep.has(i))) cells[i] = 0;
    }
  }
  return { blocks, grid, hidden, unknown, skipped, clipped, badStates: 0 };
}

/** Bottom-up, snaking across each layer: the order that makes the timelapse read well. */
export function placementOrder(blocks: Block[]): Block[] {
  return [...blocks].sort((a, b) => a.y - b.y || a.z - b.z || (a.z % 2 ? b.x - a.x : a.x - b.x));
}

/** Materials list, most-used first. */
export function materials(blocks: Block[]): [BlockId, number][] {
  const counts = new Map<BlockId, number>();
  for (const b of blocks) counts.set(b.t, (counts.get(b.t) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

export function bounds(blocks: Block[]) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, top = 0;
  for (const b of blocks) {
    x0 = Math.min(x0, b.x); x1 = Math.max(x1, b.x);
    z0 = Math.min(z0, b.z); z1 = Math.max(z1, b.z);
    top = Math.max(top, b.y);
  }
  return { x0, x1, z0, z1, top, width: x1 - x0 + 1, depth: z1 - z0 + 1 };
}

/** Pull a JSON object out of a model reply (plain, fenced, or with chatter around it). */
export function parseJSON(text: string): any {
  const t = String(text ?? "").trim();
  try { return JSON.parse(t); } catch {}
  const f = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (f) { try { return JSON.parse(f[1]); } catch {} }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
  return null;
}

/**
 * Where a build has interior floor space: empty cells with a block under them and a ceiling within 6 above.
 * One line per floor level, for the furnishing pass: "y=2: 63 cells, x -4..4, z -3..3".
 */
export function interiorFloors(g: Grid): string {
  const levels: string[] = [];
  const solid = (x: number, y: number, z: number) => { const c = g.get(x, y, z); return c !== 0 && c !== AIR; };
  for (let y = g.y0 + 1; y <= g.h - 2; y++) {
    let n = 0, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let z = -g.r; z <= g.r; z++) for (let x = -g.r; x <= g.r; x++) {
      if (solid(x, y, z) || !solid(x, y - 1, z)) continue;
      let roofed = false;
      for (let k = 1; k <= 6 && !roofed; k++) roofed = solid(x, y + k, z);
      if (!roofed) continue;
      n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    if (n >= 6) levels.push(`y=${y}: ${n} cells, x ${x0}..${x1}, z ${z0}..${z1}`);
  }
  return levels.slice(0, 8).join("\n");
}
