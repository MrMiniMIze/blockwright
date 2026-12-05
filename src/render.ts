// Isometric preview of a block list as a PNG, no browser needed. Two views side by side:
// front-right (looking from +x,+z) and back-left (from -x,-z). Used for !improve and for reviewing designs.
import { deflateSync, crc32 } from "node:zlib";
import { color, decodeState, isFull, kindOf, mcId, type BlockId } from "./blocks.js";
import type { Block } from "./blueprint.js";

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

class Image {
  data: Uint8ClampedArray;
  constructor(readonly w: number, readonly h: number) { this.data = new Uint8ClampedArray(w * h * 3); }

  gradient(top: RGB, bottom: RGB) {
    for (let y = 0; y < this.h; y++) {
      const k = y / this.h;
      for (let x = 0; x < this.w; x++) {
        const i = (y * this.w + x) * 3;
        for (let c = 0; c < 3; c++) this.data[i + c] = top[c] + (bottom[c] - top[c]) * k;
      }
    }
  }

  /** Fill a convex polygon, blending with `alpha`. */
  poly(pts: [number, number][], rgb: RGB, alpha = 1) {
    const ys = pts.map((p) => p[1]);
    const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(this.h - 1, Math.ceil(Math.max(...ys)));
    for (let y = y0; y <= y1; y++) {
      const cy = y + 0.5;
      let xl = Infinity, xr = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
        if ((ay <= cy && by > cy) || (by <= cy && ay > cy)) {
          const x = ax + ((cy - ay) / (by - ay)) * (bx - ax);
          xl = Math.min(xl, x); xr = Math.max(xr, x);
        }
      }
      for (let x = Math.max(0, Math.round(xl)); x < Math.min(this.w, Math.round(xr)); x++) {
        const i = (y * this.w + x) * 3;
        for (let c = 0; c < 3; c++) this.data[i + c] = this.data[i + c] * (1 - alpha) + rgb[c] * alpha;
      }
    }
  }

  png(): Buffer {
    const raw = Buffer.alloc((this.w * 3 + 1) * this.h);
    for (let y = 0; y < this.h; y++) raw.set(this.data.subarray(y * this.w * 3, (y + 1) * this.w * 3), y * (this.w * 3 + 1) + 1);
    const chunk = (type: string, body: Buffer) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
      const tb = Buffer.concat([Buffer.from(type), body]);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(tb));
      return Buffer.concat([len, tb, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(this.w, 0); ihdr.writeUInt32BE(this.h, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  }
}

const shade = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

const PAD = 3; // grass margin around the footprint, in blocks

/** Footprint (with grass margin) of a view, after flipping for the back-left angle. Loops, not spreads: huge builds. */
function footprint(blocks: Block[], flip: boolean) {
  const pts = blocks.map((b) => (flip ? { ...b, x: -b.x, z: -b.z } : b));
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const b of pts) { x0 = Math.min(x0, b.x); x1 = Math.max(x1, b.x); z0 = Math.min(z0, b.z); z1 = Math.max(z1, b.z); }
  return { pts, x0: x0 - PAD, x1: x1 + 1 + PAD, z0: z0 - PAD, z1: z1 + 1 + PAD };
}

/** Screen position at scale 1: x runs along (x - z), y along (x + z)/2 - height. */
const iso = (x: number, y: number, z: number): [number, number] => [x - z, (x + z) * 0.5 - y];

/** Screen-space bounds of a view at scale 1. */
function extent(blocks: Block[], flip: boolean) {
  const f = footprint(blocks, flip);
  let top = 0;
  for (const b of blocks) top = Math.max(top, b.y);
  top += 0.5;
  const corners = [iso(f.x0, 0, f.z1), iso(f.x1, 0, f.z0), iso(f.x0, top, f.z0), iso(f.x1, 0, f.z1), iso(f.x0, 0, f.z0)];
  const sx = corners.map((c) => c[0]), sy = corners.map((c) => c[1]);
  return { minX: Math.min(...sx), maxX: Math.max(...sx), minY: Math.min(...sy), maxY: Math.max(...sy) };
}

/** A box inside one block cell, in unit coordinates: x/z 0..1 across the cell, y 0..1 from its bottom. */
type Part = [x0: number, x1: number, y0: number, y1: number, z0: number, z1: number];
const FULL: Part = [0, 1, 0, 1, 0, 1];

/** The half of a cell on the side a facing points to (0 +z, 1 -x, 2 -z, 3 +x), between heights y0..y1. */
const sideHalf = (f: number, y0: number, y1: number, depth = 0.5): Part =>
  [[0, 1, y0, y1, 1 - depth, 1], [0, depth, y0, y1, 0, 1], [0, 1, y0, y1, 0, depth], [1 - depth, 1, y0, y1, 0, 1]][f] as Part;

/** The rough shape of a block, so stairs, slabs, panes and furniture read as themselves in renders. */
function shape(b: Block, flip: boolean, has: (dx: number, dz: number) => boolean): Part[] {
  const s = decodeState(b.s ?? 0);
  const f = flip ? (s.facing + 2) % 4 : s.facing; // the back-left view is turned half way round
  switch (kindOf(b.t)) {
    case "slab": return [s.half === 2 ? FULL : s.half ? [0, 1, 0.5, 1, 0, 1] : [0, 1, 0, 0.5, 0, 1]];
    case "stairs": return s.half ? [[0, 1, 0.5, 1, 0, 1], sideHalf(f, 0, 0.5)] : [[0, 1, 0, 0.5, 0, 1], sideHalf(f, 0.5, 1)];
    case "carpet": return [[0, 1, 0, 0.07, 0, 1]];
    case "bed": return [[0, 1, 0, 0.56, 0, 1]];
    case "door": return [sideHalf((f + 2) % 4, 0, 1, 0.19)];
    case "trapdoor": return [s.open ? sideHalf((f + 2) % 4, 0, 1, 0.19) : s.half ? [0, 1, 0.81, 1, 0, 1] : [0, 1, 0, 0.19, 0, 1]];
    case "thin": {
      if (b.t.includes("pane") || b.t.includes("bars")) return [has(1, 0) || has(-1, 0) ? [0, 1, 0, 1, 0.44, 0.56] : [0.44, 0.56, 0, 1, 0, 1]];
      const w = b.t.endsWith("wall") ? 0.25 : 0.375;
      return [[w, 1 - w, 0, b.t.endsWith("wall") ? 0.8 : 1, w, 1 - w]];
    }
    case "axis": return b.t === "chain" ? [[0.44, 0.56, 0, 1, 0.44, 0.56]] : [FULL];
    case "lantern": return [s.hanging ? [0.31, 0.69, 0.3, 0.75, 0.31, 0.69] : [0.31, 0.69, 0, 0.5, 0.31, 0.69]];
    case "detail": return b.t === "cauldron" ? [FULL] : [[0.32, 0.68, 0, 0.42, 0.32, 0.68]];
    case "facing": return b.t === "campfire" ? [[0, 1, 0, 0.44, 0, 1]] : [FULL];
    default: return [FULL];
  }
}

// ---- Surfaces -----------------------------------------------------------------------------------------------
// Each visible face is filled pixel by pixel: the pixel maps back to a spot on its block, which picks a texel of a
// small procedural texture (bricks, planks, bark, leaves...), then ambient occlusion and a thin outline on top.

type Pattern = "flat" | "fine" | "wool" | "brick" | "stonebrick" | "tiles" | "planks" | "log" | "leaves" | "cobble"
  | "glass" | "water" | "hay" | "books" | "grass";

const WOODS = /(oak|spruce|birch|jungle|acacia|mangrove|cherry|bamboo|crimson|warped|pale)/;

/** The texture a block gets, guessed from its Minecraft id so new blocks look right without a table. */
function patternOf(t: BlockId): Pattern {
  const id = mcId(t).replace(/^minecraft:/, "").replace(/\[.*$/, "");
  if (id === "water") return "water";
  if (id.includes("glass") || id === "ice" || id === "packed_ice" || id === "blue_ice") return "glass";
  if (id.includes("leaves") || id.includes("azalea") && !id.includes("potted") || id === "moss_block") return "leaves";
  if (id.includes("bookshelf")) return "books";
  if (/_log$|_wood$|_stem$|_hyphae$|^stripped_/.test(id)) return "log";
  if (id === "hay_block") return "hay";
  if (id.includes("cobble") || id.includes("mossy")) return "cobble";
  if (/^bricks$|^brick_|^nether_brick|^red_nether_brick|^mud_brick/.test(id)) return "brick";
  if (id.includes("tile")) return "tiles";
  if (id.includes("brick")) return "stonebrick";
  if (WOODS.test(id) && /planks|stairs|slab|fence|door|trapdoor|sign|pressure_plate/.test(id) || /barrel|crafting_table|chest|composter|lectern/.test(id)) return "planks";
  if (id.includes("wool") || id.includes("carpet") || id.endsWith("_bed")) return "wool";
  if (/concrete$|quartz|smooth|polished|cut_|_block$|copper|iron|gold|lantern|glowstone|froglight|shroomlight/.test(id) && !id.includes("powder")) return "flat";
  return "fine";
}

/** Blocks that give off light: drawn bright, unshaded, with a soft halo. */
function glowsOf(t: BlockId) {
  const id = mcId(t);
  return /glowstone|sea_lantern|lantern|torch|candle|shroomlight|froglight|magma|campfire|redstone_lamp|jack_o_lantern|lava|end_rod/.test(id);
}

const SEE_THROUGH_PAT = new Set<Pattern>(["glass", "water"]);

/** Integer hash -> [0, 1). Deterministic, so a build renders the same every time. */
function hash(a: number, b: number, c: number, d: number) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1) ^ Math.imul(d | 0, 0x85ebca77);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const MORTAR: RGB = [196, 188, 178];
const DARK_MORTAR: RGB = [62, 40, 44];
const MOSS: RGB = [88, 120, 52];
const BOOKS: RGB[] = [[146, 42, 36], [48, 72, 122], [62, 102, 52], [176, 132, 58], [96, 52, 96], [196, 186, 160], [40, 40, 44]];
const WHITE: RGB = [255, 255, 255];

/** One face to fill: what it's made of and where it sits on its block. */
interface Face {
  base: RGB; light: number; alpha: number; pat: Pattern; glow: boolean;
  bx: number; by: number; bz: number; fid: number; // block cell and which face (0 top, 1 +x, 2 +z): seeds the noise
  top: boolean; end: boolean; stripesOnS: boolean; // log end grain, and which way bark stripes run
  dark: boolean; // nether bricks: dark mortar
  // Face-local coordinates at u=0 / u=1 and v=0 / v=1, in block units (0..1 across the cell): s across, t up.
  s0: number; s1: number; t0: number; t1: number;
  ao: number; // bits: 1 s-, 2 s+, 4 t-, 8 t+, 16 s-t-, 32 s+t-, 64 s-t+, 128 s+t+
  aoStrength: number;
  outline: number; // bits: 1 u=0, 2 u=1, 4 v=0, 8 v=1
}

// Scratch output of texel(): a brightness multiplier and an optional color to mix toward.
let tk = 1, mixA = 0, mixC: RGB = WHITE, aMul = 1;

/** The texel at face coordinates (s, t) for an N-texel texture. Sets tk / mixA / mixC / aMul. */
function texel(f: Face, s: number, t: number, N: number) {
  tk = 1; mixA = 0; aMul = 1;
  const seedA = f.bx * 7 + f.fid, seedB = f.by, seedC = f.bz;
  if (!N) { tk = 1 + (hash(seedA, seedB, seedC, 0) - 0.5) * 0.06; return; }
  const tu = Math.min(N - 1, Math.max(0, Math.floor(s * N))), tv = Math.min(N - 1, Math.max(0, Math.floor(t * N)));
  const n = hash(seedA, seedB, seedC, tu * 64 + tv);
  const q = N / 16; // texels per Minecraft pixel-ish unit: 1 at N=16, 0.5 at N=8
  switch (f.pat) {
    case "flat": tk = 1 + (n - 0.5) * 0.035; return;
    case "water": tk = 1 + (hash(seedA, seedB, seedC, 50 + ((tu + tv * 2) >> 1)) - 0.5) * 0.1; return;
    case "fine": tk = 1 + (n - 0.5) * 0.11; return;
    case "wool": tk = 1 + (n - 0.5) * 0.08 + (tv % 2 ? 0.015 : -0.015); return;
    case "grass": tk = 1 + (n - 0.5) * 0.13; if (n < 0.08) tk *= 0.88; return;
    case "leaves": {
      tk = 0.8 + n * 0.38;
      if (hash(seedA + 3, seedB, seedC, tu * 64 + tv) < 0.14) tk = 0.55;
      return;
    }
    case "brick": {
      const rowH = Math.max(1, N / 4), row = Math.floor(tv / rowH);
      const off = row % 2 ? N / 4 : 0, len = N / 2;
      const col = Math.floor(((tu + off) % N) / len);
      if (tv % rowH === 0 || (tu + off) % len === 0) { mixA = 0.62; mixC = f.dark ? DARK_MORTAR : MORTAR; tk = 1; return; }
      tk = 1 + (hash(seedA, seedB, seedC, 900 + row * 8 + col) - 0.5) * 0.18 + (n - 0.5) * 0.06;
      return;
    }
    case "stonebrick": {
      const rowH = Math.max(1, N / 2), row = Math.floor(tv / rowH);
      const off = row % 2 ? N / 2 : 0;
      if (tv % rowH === 0 || (tu + off) % N === 0) { tk = 0.7; return; }
      // A lighter top edge on each brick gives it a bevel.
      const bevel = tv % rowH === rowH - 1 ? 1.06 : 1;
      const hb = hash(seedA, seedB, seedC, 700 + row);
      tk = bevel * (1 + (hb - 0.5) * 0.1 + (n - 0.5) * 0.08);
      if (f.dark && (hb < 0.3 || n < 0.12)) { mixA = 0.65; mixC = MOSS; } // mossy stone bricks
      return;
    }
    case "tiles": {
      const cell = Math.max(1, N / 4);
      if (tu % cell === 0 || tv % cell === 0) { tk = 0.74; return; }
      tk = 1 + (hash(seedA, seedB, seedC, 500 + Math.floor(tu / cell) * 8 + Math.floor(tv / cell)) - 0.5) * 0.12 + (n - 0.5) * 0.05;
      return;
    }
    case "planks": {
      const rowH = Math.max(1, N / 4), row = Math.floor(tv / rowH);
      if (tv % rowH === 0) { tk = 0.8; return; }
      // Each board has its own tone, with grain running along it and a butt joint somewhere along its length.
      const joint = Math.floor(hash(seedA, seedB, seedC, 300 + row) * N);
      if (tu === joint && hash(seedA, seedB, seedC, 400 + row) < 0.5) { tk = 0.84; return; }
      tk = 1 + (hash(seedA, seedB, seedC, 200 + row) - 0.5) * 0.12 + (hash(seedA, row, tv, Math.floor(tu / (3 * q + 1))) - 0.5) * 0.07;
      return;
    }
    case "log": {
      if (f.end) {
        const d = Math.max(Math.abs(s - 0.5), Math.abs(t - 0.5));
        if (d > 0.4) { tk = 0.72 + n * 0.12; return; }
        const ring = Math.floor(d * N * 0.5) % 2;
        tk = (f.base[0] + f.base[1] + f.base[2] > 330 ? 1.05 : 1.5) * (ring ? 0.94 : 1.02) * (1 + (n - 0.5) * 0.04);
        return;
      }
      const c = f.stripesOnS ? tu : tv;
      const stripe = hash(seedA, seedB, seedC, 100 + c);
      tk = (stripe < 0.22 ? 0.72 : 0.92 + stripe * 0.16) * (1 + (n - 0.5) * 0.06);
      return;
    }
    case "cobble": {
      const cs = Math.max(1, Math.round(N / 4)), cu = Math.floor(tu / cs), cv = Math.floor(tv / cs);
      const h = hash(seedA, seedB, seedC, 600 + cu * 8 + cv);
      const joint = (tu % cs === 0 && hash(seedA, cv, seedC, 610 + cu) < 0.75) || (tv % cs === 0 && hash(seedA, cu, seedC, 620 + cv) < 0.75);
      tk = joint ? 0.68 : 0.82 + h * 0.34 + (n - 0.5) * 0.06;
      if (f.pat === "cobble" && f.dark && h < 0.42) { mixA = 0.7; mixC = MOSS; }
      return;
    }
    case "glass": {
      const e = 1 / N;
      if (s < e || s > 1 - e || t < e || t > 1 - e) { mixA = 0.45; mixC = WHITE; aMul = 2; return; }
      // A diagonal glint.
      const g = (tu + tv) % N;
      if (g === Math.floor(N / 2) || g === Math.floor(N / 2) + 1) { mixA = 0.35; mixC = WHITE; }
      tk = 1.05;
      return;
    }
    case "hay": {
      if (Math.abs(t - 0.22) < 0.07 || Math.abs(t - 0.78) < 0.07) { tk = 0.72; return; }
      tk = 0.88 + hash(seedA, seedB, seedC, 100 + tu) * 0.22;
      return;
    }
    case "books": {
      if (f.top) { // planks on top
        const rowH = Math.max(1, N / 4);
        tk = tv % rowH === 0 ? 0.8 : 1 + (n - 0.5) * 0.08;
        return;
      }
      const shelf = N / 2;
      if (tv === 0 || tv === N - 1 || tv === shelf || tv === shelf - 1) { tk = 0.85; return; }
      const w = Math.max(1, N / 8), book = Math.floor(tu / w), level = tv < shelf ? 0 : 1;
      const hb = hash(seedA, seedB, seedC, 800 + book * 4 + level);
      if (hb < 0.12) { tk = 0.45; return; } // a gap
      mixA = 0.88; mixC = BOOKS[Math.floor(hb * 977) % BOOKS.length];
      tk = 0.9 + hash(seedA, seedB, seedC, 850 + book) * 0.2;
      return;
    }
  }
}

/** Darkening near edges where a neighbor block meets the face (cheap ambient occlusion). */
function occlusion(f: Face, s: number, t: number) {
  if (!f.ao) return 1;
  const R = 0.5;
  const ramp = (d: number) => (d < R ? (1 - d / R) * (1 - d / R) : 0);
  let a = 0;
  if (f.ao & 1) a += ramp(s);
  if (f.ao & 2) a += ramp(1 - s);
  if (f.ao & 4) a += ramp(t);
  if (f.ao & 8) a += ramp(1 - t);
  if (f.ao & 16 && !(f.ao & 5)) a += ramp(Math.hypot(s, t));
  if (f.ao & 32 && !(f.ao & 6)) a += ramp(Math.hypot(1 - s, t));
  if (f.ao & 64 && !(f.ao & 9)) a += ramp(Math.hypot(s, 1 - t));
  if (f.ao & 128 && !(f.ao & 10)) a += ramp(Math.hypot(1 - s, 1 - t));
  return Math.max(0.5, 1 - f.aoStrength * Math.min(1.4, a));
}

/** Fill the parallelogram O + u*EU + v*EV (screen space), texturing each pixel. */
function fillFace(img: Image, O: [number, number], EU: [number, number], EV: [number, number], f: Face, N: number, T: number) {
  const det = EU[0] * EV[1] - EU[1] * EV[0];
  if (Math.abs(det) < 1e-6) return;
  const xs = [O[0], O[0] + EU[0], O[0] + EV[0], O[0] + EU[0] + EV[0]], ys = [O[1], O[1] + EU[1], O[1] + EV[1], O[1] + EU[1] + EV[1]];
  const xa = Math.max(0, Math.floor(Math.min(...xs))), xb = Math.min(img.w - 1, Math.ceil(Math.max(...xs)));
  const ya = Math.max(0, Math.floor(Math.min(...ys))), yb = Math.min(img.h - 1, Math.ceil(Math.max(...ys)));
  // Pixels per unit of u and v, measured across the face (so the outline is about one pixel thick).
  const duPx = Math.abs(det) / Math.hypot(EV[0], EV[1]), dvPx = Math.abs(det) / Math.hypot(EU[0], EU[1]);
  const lineW = T >= 8 ? 1.05 : 0;
  const ds = f.s1 - f.s0, dt = f.t1 - f.t0;
  const E = 0.002; // overlap neighbors a hair so coplanar faces never leave a seam
  const data = img.data;
  for (let py = ya; py <= yb; py++) {
    const dy = py + 0.5 - O[1];
    for (let px = xa; px <= xb; px++) {
      const dx = px + 0.5 - O[0];
      const u = (dx * EV[1] - dy * EV[0]) / det, v = (EU[0] * dy - EU[1] * dx) / det;
      if (u < -E || u > 1 + E || v < -E || v > 1 + E) continue;
      const s = f.s0 + u * ds, t = f.t0 + v * dt;
      texel(f, s, t, N);
      let k = tk * f.light * occlusion(f, s, t);
      if (lineW && f.outline) {
        let d = Infinity;
        if (f.outline & 1) d = Math.min(d, u * duPx);
        if (f.outline & 2) d = Math.min(d, (1 - u) * duPx);
        if (f.outline & 4) d = Math.min(d, v * dvPx);
        if (f.outline & 8) d = Math.min(d, (1 - v) * dvPx);
        if (d < lineW) k *= 0.8;
      }
      let r = f.base[0], g = f.base[1], b = f.base[2];
      if (mixA) { r += (mixC[0] - r) * mixA; g += (mixC[1] - g) * mixA; b += (mixC[2] - b) * mixA; }
      const alpha = Math.min(1, f.alpha * aMul);
      const i = (py * img.w + px) * 3;
      data[i] = data[i] * (1 - alpha) + r * k * alpha;
      data[i + 1] = data[i + 1] * (1 - alpha) + g * k * alpha;
      data[i + 2] = data[i + 2] * (1 - alpha) + b * k * alpha;
    }
  }
}

/** Add a soft warm glow around a light (screen-space disc). */
function halo(img: Image, cx: number, cy: number, R: number) {
  const x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(img.w - 1, Math.ceil(cx + R));
  const y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(img.h - 1, Math.ceil(cy + R));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / R;
    if (d >= 1) continue;
    const a = 0.2 * (1 - d) * (1 - d);
    const i = (y * img.w + x) * 3;
    img.data[i] += (255 - img.data[i]) * a;
    img.data[i + 1] += (214 - img.data[i + 1]) * a;
    img.data[i + 2] += (140 - img.data[i + 2]) * a * 0.6;
  }
}

/** Draw one view into `img`, shifted so screen point (0,0) lands at (ox, oy). */
function drawView(img: Image, blocks: Block[], flip: boolean, T: number, ox: number, oy: number) {
  const { pts, x0, x1, z0, z1 } = footprint(blocks, flip);
  const K = (x: number, y: number, z: number) => ((x + 2048) * 4096 + (y + 2048)) * 4096 + (z + 2048);
  const solid = new Set<number>(), any = new Set<number>();
  for (const b of pts) { const k = K(b.x, b.y, b.z); any.add(k); if (isFull(b.t)) solid.add(k); }
  const S = (x: number, y: number, z: number) => solid.has(K(x, y, z));
  // For occlusion the ground counts as solid too.
  const G = (x: number, y: number, z: number) => y <= 0 || solid.has(K(x, y, z));
  const P = (x: number, y: number, z: number): [number, number] => [ox + (x - z) * T, oy + ((x + z) * 0.5 - y) * T];
  const N = T >= 12 ? 16 : T >= 5 ? 8 : 0;
  const sub = (a: [number, number], b: [number, number]): [number, number] => [b[0] - a[0], b[1] - a[1]];
  const bits = (...flags: boolean[]) => flags.reduce((m, f, i) => m | (f ? 1 << i : 0), 0);

  // Grass pad under the build, with soft contact shadows where walls meet it.
  for (let x = x0; x < x1; x++) for (let z = z0; z < z1; z++) {
    if (S(x, 1, z)) continue; // hidden under a block
    const base: RGB = (x + z) & 1 ? [111, 166, 68] : [104, 158, 63];
    const f: Face = {
      base, light: 1, alpha: 1, pat: "grass", glow: false, bx: x, by: 0, bz: z, fid: 0, top: true, end: false, stripesOnS: false, dark: false,
      s0: 0, s1: 1, t0: 0, t1: 1, outline: 0, aoStrength: 0.42,
      ao: bits(S(x - 1, 1, z), S(x + 1, 1, z), S(x, 1, z - 1), S(x, 1, z + 1), S(x - 1, 1, z - 1), S(x + 1, 1, z - 1), S(x - 1, 1, z + 1), S(x + 1, 1, z + 1)),
    };
    const o = P(x, 0.5, z);
    fillFace(img, o, sub(o, P(x + 1, 0.5, z)), sub(o, P(x, 0.5, z + 1)), f, N, T);
  }

  // Far to near, bottom to top. Faces of full blocks hidden by a full neighbor are skipped.
  pts.sort((a, b) => a.x + a.z - (b.x + b.z) || a.y - b.y || a.x - b.x);
  const lights: [number, number][] = [];
  const pats = new Map<BlockId, Pattern>(), glows = new Map<BlockId, boolean>();
  for (const b of pts) {
    let pat = pats.get(b.t); if (!pat) { pat = patternOf(b.t); pats.set(b.t, pat); }
    let glow = glows.get(b.t); if (glow === undefined) { glow = glowsOf(b.t); glows.set(b.t, glow); }
    const base = hex(color(b.t));
    const full = isFull(b.t);
    const alpha = SEE_THROUGH_PAT.has(pat) ? (kindOf(b.t) === "thin" ? 0.55 : 0.42) : 1;
    const lit = glow ? 1.22 : 1;
    const axis = kindOf(b.t) === "axis" ? decodeState(b.s ?? 0).axis : 0;
    const id = mcId(b.t);
    const dark = /nether_brick|mossy/.test(id);
    const has = (dx: number, dy: number, dz: number) => full && S(b.x + dx, b.y + dy, b.z + dz);
    const near = (dx: number, dz: number) => any.has(K(b.x + dx, b.y, b.z + dz));
    const parts = shape(b, flip, near);
    const { x, y, z } = b;
    for (const [px0, px1, py0, py1, pz0, pz1] of parts) {
      const whole = px0 === 0 && px1 === 1 && py0 === 0 && py1 === 1 && pz0 === 0 && pz1 === 1;
      const [ax, bx, az, bz] = [x + px0, x + px1, z + pz0, z + pz1];
      const bot = y - 0.5 + py0, top = y - 0.5 + py1;
      const common = { base, alpha, pat, glow, bx: x, by: y, bz: z, dark };
      // Top face: s along +x, t along +z.
      if (!(py1 === 1 && has(0, 1, 0))) {
        const o = P(ax, top, az);
        fillFace(img, o, sub(o, P(bx, top, az)), sub(o, P(ax, top, bz)), {
          ...common, light: lit, fid: 0, top: true, end: axis === 0, stripesOnS: axis === 2,
          s0: px0, s1: px1, t0: pz0, t1: pz1, aoStrength: 0.34,
          ao: py1 === 1 ? bits(G(x - 1, y + 1, z), G(x + 1, y + 1, z), G(x, y + 1, z - 1), G(x, y + 1, z + 1), G(x - 1, y + 1, z - 1), G(x + 1, y + 1, z - 1), G(x - 1, y + 1, z + 1), G(x + 1, y + 1, z + 1)) : 0,
          outline: whole ? bits(!(S(x - 1, y, z) && !S(x - 1, y + 1, z)), !(S(x + 1, y, z) && !S(x + 1, y + 1, z)), !(S(x, y, z - 1) && !S(x, y + 1, z - 1)), !(S(x, y, z + 1) && !S(x, y + 1, z + 1))) : 15,
        }, N, T);
      }
      // +x face: s along +z, t up (v runs down from the top edge).
      if (!(px1 === 1 && has(1, 0, 0))) {
        const o = P(bx, top, az);
        fillFace(img, o, sub(o, P(bx, top, bz)), sub(o, P(bx, bot, az)), {
          ...common, light: glow ? lit : 0.78, fid: 1, top: false, end: axis === 1, stripesOnS: axis === 0,
          s0: pz0, s1: pz1, t0: py1, t1: py0, aoStrength: 0.3,
          ao: px1 === 1 ? bits(G(x + 1, y, z - 1), G(x + 1, y, z + 1), G(x + 1, y - 1, z), G(x + 1, y + 1, z), G(x + 1, y - 1, z - 1), G(x + 1, y - 1, z + 1), G(x + 1, y + 1, z - 1), G(x + 1, y + 1, z + 1)) : 0,
          outline: whole ? bits(!(S(x, y, z - 1) && !S(x + 1, y, z - 1)), !(S(x, y, z + 1) && !S(x + 1, y, z + 1)), !(S(x, y + 1, z) && !S(x + 1, y + 1, z)), !(S(x, y - 1, z) && !S(x + 1, y - 1, z))) : 15,
        }, N, T);
      }
      // +z face: s along +x, t up.
      if (!(pz1 === 1 && has(0, 0, 1))) {
        const o = P(ax, top, bz);
        fillFace(img, o, sub(o, P(bx, top, bz)), sub(o, P(ax, bot, bz)), {
          ...common, light: glow ? lit * 0.95 : 0.6, fid: 2, top: false, end: axis === 2, stripesOnS: axis === 0,
          s0: px0, s1: px1, t0: py1, t1: py0, aoStrength: 0.3,
          ao: pz1 === 1 ? bits(G(x - 1, y, z + 1), G(x + 1, y, z + 1), G(x, y - 1, z + 1), G(x, y + 1, z + 1), G(x - 1, y - 1, z + 1), G(x + 1, y - 1, z + 1), G(x - 1, y + 1, z + 1), G(x + 1, y + 1, z + 1)) : 0,
          outline: whole ? bits(!(S(x - 1, y, z) && !S(x - 1, y, z + 1)), !(S(x + 1, y, z) && !S(x + 1, y, z + 1)), !(S(x, y + 1, z) && !S(x, y + 1, z + 1)), !(S(x, y - 1, z) && !S(x, y - 1, z + 1))) : 15,
        }, N, T);
      }
    }
    // A light only glows if nothing stands between it and the camera (cells along +x+y+z share its screen spot).
    if (glow) {
      let hidden = false;
      for (let i = 1; i <= 64 && !hidden; i++) hidden = any.has(K(x + i, y + i, z + i)) || any.has(K(x + i, y + i - 1, z + i));
      if (!hidden) lights.push(P(x + 0.5, y, z + 0.5));
    }
  }
  if (T >= 5) for (const [cx, cy] of lights) halo(img, cx, cy, T * 1.7);
}

/** The layer to cut a build at so its ground-floor interior shows: three layers above its lowest one. */
export function cutHeight(blocks: Block[]) {
  let low = Infinity;
  for (const b of blocks) low = Math.min(low, b.y);
  return low + 3;
}

/** Render a build as a PNG with two views side by side, each about `size` px on its long side. */
export function renderPNG(blocks: Block[], size = 600, opts: { cutaway?: boolean } = {}): Buffer {
  if (!blocks.length) return new Image(8, 8).png();
  // Optional third panel: the front-right view cut a few layers up, so the ground-floor interior shows.
  const cut = cutHeight(blocks);
  const below = blocks.filter((b) => b.y <= cut);
  const panels = [{ blocks, flip: false }, { blocks, flip: true }, ...(opts.cutaway && below.length < blocks.length ? [{ blocks: below, flip: false }] : [])];
  const views = panels.map((p) => ({ ...p, e: extent(p.blocks, p.flip) }));
  const spanX = Math.max(...views.map((v) => v.e.maxX - v.e.minX));
  const spanY = Math.max(...views.map((v) => v.e.maxY - v.e.minY));
  const T = Math.max(1, Math.min(24, Math.floor(size / Math.max(spanX, spanY))));
  const margin = 16;
  const w = Math.ceil(spanX * T) + margin * 2, h = Math.ceil(spanY * T) + margin * 2;
  const img = new Image(w * views.length, h);
  img.gradient([94, 156, 211], [242, 221, 184]);
  views.forEach(({ blocks: bs, flip, e }, i) => {
    const ox = w * i + (w - (e.maxX - e.minX) * T) / 2 - e.minX * T;
    const oy = (h - (e.maxY - e.minY) * T) / 2 - e.minY * T;
    drawView(img, bs, flip, T, ox, oy);
  });
  return img.png();
}

/** Several builds (front-right view only) tiled in a grid, for comparing designs at a glance. */
export function renderSheet(builds: Block[][], cell = 360, cols = 3, opts: { cutaway?: boolean } = {}): Buffer {
  if (opts.cutaway) builds = builds.map((bs) => { const cut = cutHeight(bs); return bs.filter((b) => b.y <= cut); });
  const rows = Math.ceil(builds.length / cols);
  const img = new Image(cell * cols, cell * rows);
  img.gradient([94, 156, 211], [242, 221, 184]);
  builds.forEach((blocks, i) => {
    if (!blocks.length) return;
    const e = extent(blocks, false);
    const T = Math.max(2, Math.min(20, Math.floor((cell - 20) / Math.max(e.maxX - e.minX, e.maxY - e.minY))));
    const cx = (i % cols) * cell, cy = Math.floor(i / cols) * cell;
    drawView(img, blocks, false, T, cx + (cell - (e.maxX - e.minX) * T) / 2 - e.minX * T, cy + (cell - (e.maxY - e.minY) * T) / 2 - e.minY * T);
  });
  return img.png();
}
