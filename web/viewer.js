// The 3D viewer shared by the bot's approval page and the web studio: a build (blocks with their real shapes,
// or merged boxes for huge builds) on a grass pad cut from its terrain, orbit controls, and a cutaway slider.
// Load three.js through an import map ("three" and "three/addons/") before importing this module.
//
// How it draws: every visible face goes into one merged mesh per material (palette entry, plus an end-grain or
// top variant for logs and bookshelves). Faces hidden by a full neighbor are skipped, each vertex gets cheap
// ambient occlusion from its neighbors, and UVs are in block units so a small procedural texture (bricks,
// planks, bark... picked by src/preview.ts the same way src/render.ts does) repeats once per block, merged boxes
// included. Faces are emitted bottom layer first, so the cutaway is just a shorter draw range plus a small cap.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

// ---- Procedural textures (16x16, one per material, cached for the page's lifetime) ------------------------------

const N = 16;
/** Integer hash -> [0, 1). Deterministic, so a material always gets the same texture. */
function hash(a, b, c, d) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1) ^ Math.imul(d | 0, 0x85ebca77);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
const MORTAR = [196, 188, 178], DARK_MORTAR = [62, 40, 44], MOSS = [88, 120, 52], WHITE = [255, 255, 255];
const BOOKS = [[146, 42, 36], [48, 72, 122], [62, 102, 52], [176, 132, 58], [96, 52, 96], [196, 186, 160], [40, 40, 44]];
const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/**
 * One texel: brightness k, an optional color to mix toward (mixA, mixC), and alpha. tu runs right, tv runs up.
 * Mirrors texel() in src/render.ts; `variant` 1 is a log's end grain or a bookshelf's top.
 */
function texel(pat, variant, dark, base, alpha, tu, tv) {
  const n = hash(7, 11, 13, tu * 64 + tv), s = (tu + 0.5) / N, t = (tv + 0.5) / N;
  const out = { k: 1, mixA: 0, mixC: WHITE, a: 1 };
  const edge = tu === 0 || tv === 0; // one-pixel seam so plain blocks still read as blocks
  switch (pat) {
    case "flat": out.k = (1 + (n - 0.5) * 0.035) * (edge ? 0.9 : 1); break;
    case "fine": out.k = (1 + (n - 0.5) * 0.11) * (edge ? 0.9 : 1); break;
    case "wool": out.k = (1 + (n - 0.5) * 0.08 + (tv % 2 ? 0.015 : -0.015)) * (edge ? 0.9 : 1); break;
    case "water": out.k = 1 + (hash(3, 5, 7, 50 + ((tu + tv * 2) >> 1)) - 0.5) * 0.1; out.a = alpha; break;
    case "leaves": {
      out.k = 0.8 + n * 0.38;
      const h = hash(10, 5, 7, tu * 64 + tv);
      if (h < 0.14) out.k = 0.55;
      else if (h > 0.9) out.a = 0; // gaps you can see through (alpha-tested)
      break;
    }
    case "brick": {
      const rowH = 4, row = Math.floor(tv / rowH), off = row % 2 ? 4 : 0, len = 8;
      const col = Math.floor(((tu + off) % N) / len);
      if (tv % rowH === 0 || (tu + off) % len === 0) { out.mixA = 0.62; out.mixC = dark ? DARK_MORTAR : MORTAR; break; }
      out.k = 1 + (hash(1, 2, 3, 900 + row * 8 + col) - 0.5) * 0.18 + (n - 0.5) * 0.06;
      break;
    }
    case "stonebrick": {
      const rowH = 8, row = Math.floor(tv / rowH), off = row % 2 ? 8 : 0;
      if (tv % rowH === 0 || (tu + off) % N === 0) { out.k = 0.7; break; }
      const bevel = tv % rowH === rowH - 1 ? 1.06 : 1;
      const hb = hash(1, 2, 3, 700 + row * 4 + Math.floor((tu + off) / N));
      out.k = bevel * (1 + (hb - 0.5) * 0.1 + (n - 0.5) * 0.08);
      if (dark && (hb < 0.3 || n < 0.12)) { out.mixA = 0.65; out.mixC = MOSS; }
      break;
    }
    case "tiles": {
      const cell = 4;
      if (tu % cell === 0 || tv % cell === 0) { out.k = 0.74; break; }
      out.k = 1 + (hash(1, 2, 3, 500 + Math.floor(tu / cell) * 8 + Math.floor(tv / cell)) - 0.5) * 0.12 + (n - 0.5) * 0.05;
      break;
    }
    case "planks": {
      const rowH = 4, row = Math.floor(tv / rowH);
      if (tv % rowH === 0) { out.k = 0.8; break; }
      const joint = Math.floor(hash(1, 2, 3, 300 + row) * N);
      if (tu === joint && hash(1, 2, 3, 400 + row) < 0.5) { out.k = 0.84; break; }
      out.k = 1 + (hash(1, 2, 3, 200 + row) - 0.5) * 0.12 + (hash(1, row, tv, Math.floor(tu / 4)) - 0.5) * 0.07;
      break;
    }
    case "log": {
      if (variant) {
        const d = Math.max(Math.abs(s - 0.5), Math.abs(t - 0.5));
        if (d > 0.4) { out.k = 0.72 + n * 0.12; break; }
        const ring = Math.floor(d * N * 0.5) % 2;
        out.k = (base[0] + base[1] + base[2] > 330 ? 1.05 : 1.5) * (ring ? 0.94 : 1.02) * (1 + (n - 0.5) * 0.04);
        break;
      }
      const stripe = hash(1, 2, 3, 100 + tu); // bark runs along v (the log's axis)
      out.k = (stripe < 0.22 ? 0.72 : 0.92 + stripe * 0.16) * (1 + (n - 0.5) * 0.06);
      break;
    }
    case "cobble": {
      const cs = 4, cu = Math.floor(tu / cs), cv = Math.floor(tv / cs);
      const h = hash(1, 2, 3, 600 + cu * 8 + cv);
      const joint = (tu % cs === 0 && hash(1, cv, 3, 610 + cu) < 0.75) || (tv % cs === 0 && hash(1, cu, 3, 620 + cv) < 0.75);
      out.k = joint ? 0.68 : 0.82 + h * 0.34 + (n - 0.5) * 0.06;
      if (dark && h < 0.42) { out.mixA = 0.7; out.mixC = MOSS; }
      break;
    }
    case "glass": {
      out.a = alpha;
      if (tu === 0 || tv === 0 || tu === N - 1 || tv === N - 1) { out.mixA = 0.45; out.a = Math.min(1, alpha * 2); break; }
      const g = (tu + tv) % N;
      if (g === 8 || g === 9) { out.mixA = 0.35; out.a = Math.min(1, alpha * 1.4); }
      out.k = 1.05;
      break;
    }
    case "hay": {
      if (Math.abs(t - 0.22) < 0.07 || Math.abs(t - 0.78) < 0.07) { out.k = 0.72; break; }
      out.k = 0.88 + hash(1, 2, 3, 100 + tu) * 0.22;
      break;
    }
    case "books": {
      if (variant) { out.k = tv % 4 === 0 ? 0.8 : 1 + (n - 0.5) * 0.08; break; } // planks on top
      if (tv === 0 || tv === N - 1 || tv === 8 || tv === 7) { out.k = 0.85; break; }
      const book = Math.floor(tu / 2), level = tv < 8 ? 0 : 1;
      const hb = hash(1, 2, 3, 800 + book * 4 + level);
      if (hb < 0.12) { out.k = 0.45; break; }
      out.mixA = 0.88; out.mixC = BOOKS[Math.floor(hb * 977) % BOOKS.length];
      out.k = 0.9 + hash(1, 2, 3, 850 + book) * 0.2;
      break;
    }
    case "grass": out.k = 1 + (n - 0.5) * 0.16; if (n < 0.08) out.k *= 0.86; break;
    case "dirt": out.k = 1 + (n - 0.5) * 0.2; if (n > 0.93) out.k *= 0.8; break;
  }
  return out;
}

const TEXTURES = new Map();
let maxAniso = 1;
/** The texture for a pattern / color / variant, drawn once and cached. */
function texture(pat, color, { variant = 0, dark = false, alpha = 1 } = {}) {
  const key = [pat, color, variant, dark, alpha].join("|");
  let tex = TEXTURES.get(key);
  if (tex) return tex;
  const c = document.createElement("canvas"); c.width = c.height = N;
  const g = c.getContext("2d"), img = g.createImageData(N, N), base = rgb(color);
  for (let row = 0; row < N; row++) for (let tu = 0; tu < N; tu++) {
    const { k, mixA, mixC, a } = texel(pat, variant, dark, base, alpha, tu, N - 1 - row);
    const i = (row * N + tu) * 4;
    for (let ch = 0; ch < 3; ch++) img.data[i + ch] = Math.max(0, Math.min(255, (base[ch] + (mixC[ch] - base[ch]) * mixA) * k));
    img.data[i + 3] = Math.round(a * 255);
  }
  g.putImageData(img, 0, 0);
  tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  TEXTURES.set(key, tex);
  return tex;
}

/** A soft round glow for light halos. */
let haloTex = null;
function halo() {
  if (haloTex) return haloTex;
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d"), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,226,160,0.9)"); grad.addColorStop(0.35, "rgba(255,200,120,0.35)"); grad.addColorStop(1, "rgba(255,190,110,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  haloTex = new THREE.CanvasTexture(c); haloTex.colorSpace = THREE.SRGBColorSpace;
  return haloTex;
}

// ---- Shapes ------------------------------------------------------------------------------------------------------

// Rough block shapes in unit cell coordinates [x0,x1,y0,y1,z0,z1]; mirrors render.ts. Facing: 0 front (+z),
// 1 left (-x), 2 back (-z), 3 right (+x).
const FULL = [0, 1, 0, 1, 0, 1];
const sideHalf = (f, y0, y1, depth = 0.5) => [[0, 1, y0, y1, 1 - depth, 1], [0, depth, y0, y1, 0, 1], [0, 1, y0, y1, 0, depth], [1 - depth, 1, y0, y1, 0, 1]][f];
function shapeOf(p, s, near) {
  const f = s & 3, half = (s >> 2) & 3, open = (s >> 4) & 1, hanging = (s >> 5) & 1;
  switch (p.kind) {
    case "slab": return [half === 2 ? FULL : half ? [0, 1, 0.5, 1, 0, 1] : [0, 1, 0, 0.5, 0, 1]];
    case "stairs": return half ? [[0, 1, 0.5, 1, 0, 1], sideHalf(f, 0, 0.5)] : [[0, 1, 0, 0.5, 0, 1], sideHalf(f, 0.5, 1)];
    case "carpet": return [[0, 1, 0, 0.07, 0, 1]];
    case "bed": return [[0, 1, 0, 0.56, 0, 1]];
    case "door": return [sideHalf((f + 2) % 4, 0, 1, 0.19)];
    case "trapdoor": return [open ? sideHalf((f + 2) % 4, 0, 1, 0.19) : half ? [0, 1, 0.81, 1, 0, 1] : [0, 1, 0, 0.19, 0, 1]];
    case "thin": {
      if (p.id.includes("pane") || p.id.includes("bars")) return [near(1, 0) || near(-1, 0) ? [0, 1, 0, 1, 0.44, 0.56] : [0.44, 0.56, 0, 1, 0, 1]];
      const w = p.id.endsWith("wall") ? 0.25 : 0.375;
      return [[w, 1 - w, 0, p.id.endsWith("wall") ? 0.8 : 1, w, 1 - w]];
    }
    case "axis": return p.id === "chain" ? [[0.44, 0.56, 0, 1, 0.44, 0.56]] : [FULL];
    case "lantern": return [hanging ? [0.31, 0.69, 0.3, 0.75, 0.31, 0.69] : [0.31, 0.69, 0, 0.5, 0.31, 0.69]];
    case "detail": return p.id === "cauldron" ? [FULL] : [[0.32, 0.68, 0, 0.42, 0.32, 0.68]];
    case "facing": return p.id === "campfire" ? [[0, 1, 0, 0.44, 0, 1]] : [FULL];
    default: return [FULL];
  }
}

// The six faces: normal axis and sign, then the in-plane axes (u, v) with signs so that u x v = normal
// (counter-clockwise from outside). Axes: 0 x, 1 y, 2 z.
const FACES = [
  { a: 0, s: 1, u: 2, us: -1, v: 1, vs: 1 },
  { a: 0, s: -1, u: 2, us: 1, v: 1, vs: 1 },
  { a: 1, s: 1, u: 0, us: 1, v: 2, vs: -1 },
  { a: 1, s: -1, u: 0, us: 1, v: 2, vs: 1 },
  { a: 2, s: 1, u: 0, us: 1, v: 1, vs: 1 },
  { a: 2, s: -1, u: 0, us: -1, v: 1, vs: 1 },
];
const AO_LEVEL = [0.5, 0.68, 0.84, 1];

/** Growable vertex/index buffers for one material. */
class Builder {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = []; this.verts = 0; }
  /**
   * One quad. lo/hi: the box's min/max corner; f: a FACES entry; ao: 4 brightness values (u0v0, u1v0, u1v1, u0v1);
   * swap: run the texture's v along u instead (log bark follows the log's axis).
   */
  quad(lo, hi, f, ao, swap) {
    const p = [0, 0, 0];
    p[f.a] = f.s > 0 ? hi[f.a] : lo[f.a];
    const u0 = f.us > 0 ? lo[f.u] : hi[f.u], u1 = f.us > 0 ? hi[f.u] : lo[f.u];
    const v0 = f.vs > 0 ? lo[f.v] : hi[f.v], v1 = f.vs > 0 ? hi[f.v] : lo[f.v];
    const base = this.verts;
    for (let c = 0; c < 4; c++) {
      const cu = c === 1 || c === 2 ? u1 : u0, cv = c >= 2 ? v1 : v0;
      p[f.u] = cu; p[f.v] = cv;
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(f.a === 0 ? f.s : 0, f.a === 1 ? f.s : 0, f.a === 2 ? f.s : 0);
      // Texture coordinates in block units (block edges sit on half-integers), so the texture repeats per block.
      const tu = cu * f.us + 0.5, tv = cv * f.vs + 0.5;
      if (swap) this.uv.push(tv, tu); else this.uv.push(tu, tv);
      this.col.push(ao[c], ao[c], ao[c]);
    }
    // Split along the brighter diagonal so occlusion gradients don't crease.
    if (ao[0] + ao[2] >= ao[1] + ao[3]) this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else this.idx.push(base, base + 1, base + 3, base + 1, base + 2, base + 3);
    this.verts += 4;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.verts > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    return g;
  }
}

/**
 * Mount a viewer in `stage` (a positioned element). `ui.slider` / `ui.label` are an optional range input and
 * its label for the cutaway; `ui.front` marks the side facing the player with an arrow. Returns { show(data) }, where data is the preview format (see src/preview.ts).
 */
export function createViewer(stage, ui = {}) {
const $ = (id) => ({ cut: ui.slider, cutLabel: ui.label, loading: ui.loading })[id] ?? { style: {}, set textContent(v) {} };
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
maxAniso = Math.max(maxAniso, Math.min(8, renderer.capabilities.getMaxAnisotropy()));
stage.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.6;
controls.maxPolarAngle = Math.PI * 0.49; // stay above the ground
let moved = false; // once the user takes the camera, resizes stop re-framing it
controls.addEventListener("start", () => { controls.autoRotate = false; moved = true; });
scene.add(new THREE.HemisphereLight(0xdcebff, 0x5d5a45, 1.05));
const sun = new THREE.DirectionalLight(0xfff0d8, 1.9);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun, sun.target);

const materials = new Map();
/** The material for a palette entry (variant 1: end grain / top). Shared between shows of the same build. */
function material(p, variant) {
  const key = [p.id, p.color, p.alpha, variant].join("|");
  let m = materials.get(key);
  if (m) return m;
  const pattern = p.pattern ?? "fine", leaves = pattern === "leaves";
  const see = p.alpha < 1 && !leaves;
  const map = texture(pattern, p.color, { variant, dark: !!p.dark, alpha: see ? p.alpha : 1 });
  m = new THREE.MeshLambertMaterial({
    map, vertexColors: true,
    transparent: see, depthWrite: !see || p.alpha >= 0.9,
    alphaTest: leaves ? 0.5 : 0,
    side: leaves || (see && p.kind === "thin") ? THREE.DoubleSide : THREE.FrontSide,
  });
  if (p.glow) { m.emissive = new THREE.Color(0xffffff); m.emissiveMap = map; m.emissiveIntensity = 0.85; }
  materials.set(key, m);
  return m;
}

let group = null, view = null; // view: what framing needs to redo itself on resize
function show(d) {
  const t0 = performance.now();
  if (group) {
    scene.remove(group);
    // Geometry is per build; block materials are shared between builds, the rest (ground, halos) are not.
    group.traverse((o) => { o.geometry?.dispose(); if (o.material?.userData.own) o.material.dispose(); });
  }
  group = new THREE.Group();
  scene.add(group);
  const pal = d.palette;
  const r = d.r;

  // ---- Parts: one box per block shape (or per merged box), sorted bottom-up -----------------------------------
  const data = d.blocks ?? d.boxes ?? [];
  const isBlocks = !!d.blocks;
  const stride = isBlocks ? 5 : 8;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, low = Infinity, top = -Infinity;
  for (let i = 0; i < data.length; i += stride) {
    const x0 = data[i], y0 = data[i + 1], z0 = data[i + 2];
    const x1 = isBlocks ? x0 : data[i + 3], y1 = isBlocks ? y0 : data[i + 4], z1 = isBlocks ? z0 : data[i + 5];
    if (x0 < minX) minX = x0; if (x1 > maxX) maxX = x1;
    if (z0 < minZ) minZ = z0; if (z1 > maxZ) maxZ = z1;
    if (y0 < low) low = y0; if (y1 > top) top = y1;
  }
  if (!Number.isFinite(low)) { minX = maxX = minZ = maxZ = 0; low = top = 1; }

  // Occupancy grid over the build's bounds (+1 margin): palette index + 1, 0 for air.
  const gx0 = minX - 1, gy0 = Math.min(low, 1) - 1, gz0 = minZ - 1;
  const nx = maxX - minX + 3, ny = top - gy0 + 2, nz = maxZ - minZ + 3;
  const opaque = pal.map((p) => p.kind === "full" && p.alpha >= 1);
  const samePane = pal.map((p) => p.kind === "full" && p.alpha < 1); // glass/water/leaves hide faces between twins
  const grid = isBlocks ? new Int16Array(nx * ny * nz) : null;
  const gi = (x, y, z) => ((x - gx0) * ny + (y - gy0)) * nz + (z - gz0);
  const inside = (x, y, z) => x >= gx0 && x < gx0 + nx && y >= gy0 && y < gy0 + ny && z >= gz0 && z < gz0 + nz;
  const at = (x, y, z) => (inside(x, y, z) ? grid[gi(x, y, z)] - 1 : -1);
  if (grid) for (let i = 0; i < data.length; i += 5) grid[gi(data[i], data[i + 1], data[i + 2])] = data[i + 3] + 1;
  // For occlusion the ground counts as solid.
  const occ = (x, y, z) => { if (y <= 0) return 1; const k = grid ? at(x, y, z) : -1; return k >= 0 && opaque[k] ? 1 : 0; };

  // ---- Faces ----------------------------------------------------------------------------------------------------
  const builders = new Map(); // key k*2+variant -> Builder
  const builder = (map, key) => { let b = map.get(key); if (!b) { b = new Builder(); map.set(key, b); } return b; };
  const layers = new Map(); // y -> { key: index count after this layer }, for the cutaway draw ranges
  const capFaces = new Map(); // y -> top faces hidden by the layer above (shown when cutting at y)
  const lights = []; // [x, y, z] of glowing blocks, bottom-up
  const lo = [0, 0, 0], hi = [0, 0, 0], ao = [1, 1, 1, 1], ONE = [1, 1, 1, 1];
  const cell = [0, 0, 0];

  // Which texture variant a face gets, and whether its texture turns (bark along the log's axis).
  const faceStyle = (p, s, f) => {
    if (p.pattern === "log") {
      const axis = [1, 0, 2][(s >> 6) & 3]; // state axis 0 y, 1 x, 2 z -> world axis
      if (f.a === axis) return { variant: 1, swap: false };
      return { variant: 0, swap: f.u === axis };
    }
    if (p.pattern === "books" && f.a === 1) return { variant: 1, swap: false };
    return { variant: 0, swap: false };
  };

  if (isBlocks) {
    // Sort block indices by layer.
    const order = [];
    for (let i = 0; i < data.length; i += 5) order.push(i);
    order.sort((a, b) => data[a + 1] - data[b + 1]);
    let curY = null;
    const snapshot = (y) => { const s = {}; for (const [key, b] of builders) s[key] = b.idx.length; layers.set(y, s); };
    for (const i of order) {
      const x = data[i], y = data[i + 1], z = data[i + 2], k = data[i + 3], s = data[i + 4];
      if (curY !== null && y !== curY) snapshot(curY);
      curY = y;
      const p = pal[k];
      if (!p) continue;
      if (p.glow) lights.push(x, y, z);
      const near = (dx, dz) => at(x + dx, y, z + dz) >= 0;
      for (const part of shapeOf(p, s, near)) {
        lo[0] = x - 0.5 + part[0]; hi[0] = x - 0.5 + part[1];
        lo[1] = y - 0.5 + part[2]; hi[1] = y - 0.5 + part[3];
        lo[2] = z - 0.5 + part[4]; hi[2] = z - 0.5 + part[5];
        const lc = [part[0], part[2], part[4]], hc = [part[1], part[3], part[5]];
        for (const f of FACES) {
          const onEdge = f.s > 0 ? hc[f.a] === 1 : lc[f.a] === 0;
          const { variant, swap } = faceStyle(p, s, f);
          const key = k * 2 + variant;
          if (onEdge) {
            cell[0] = x; cell[1] = y; cell[2] = z; cell[f.a] += f.s;
            const nk = at(cell[0], cell[1], cell[2]);
            if (nk >= 0 && (opaque[nk] || (nk === k && samePane[k]))) {
              if (f.a === 1 && f.s > 0) {
                let list = capFaces.get(y); if (!list) capFaces.set(y, (list = []));
                list.push(key, lo[0], hi[0], lo[2], hi[2], hi[1], swap ? 1 : 0);
              }
              continue;
            }
            // Vertex occlusion from the layer of cells just outside this face.
            for (let c = 0; c < 4; c++) {
              const du = (c === 1 || c === 2 ? 1 : -1) * f.us, dv = (c >= 2 ? 1 : -1) * f.vs;
              const ux = f.u === 0 ? du : 0, uy = f.u === 1 ? du : 0, uz = f.u === 2 ? du : 0;
              const vx = f.v === 0 ? dv : 0, vy = f.v === 1 ? dv : 0, vz = f.v === 2 ? dv : 0;
              const s1 = occ(cell[0] + ux, cell[1] + uy, cell[2] + uz), s2 = occ(cell[0] + vx, cell[1] + vy, cell[2] + vz);
              const cn = occ(cell[0] + ux + vx, cell[1] + uy + vy, cell[2] + uz + vz);
              ao[c] = AO_LEVEL[s1 && s2 ? 0 : 3 - s1 - s2 - cn];
            }
            builder(builders, key).quad(lo, hi, f, ao, swap);
          } else builder(builders, key).quad(lo, hi, f, ONE, swap);
        }
      }
    }
    if (curY !== null) snapshot(curY);
  } else {
    // Merged boxes: every face drawn, texture repeated per block. Sorted by top layer; boxes crossing the cut are
    // clamped and redrawn in the cap.
    const order = [];
    for (let i = 0; i < data.length; i += 8) order.push(i);
    order.sort((a, b) => data[a + 4] - data[b + 4]);
    let curY = null;
    const snapshot = (y) => { const s = {}; for (const [key, b] of builders) s[key] = b.idx.length; layers.set(y, s); };
    for (const i of order) {
      const k = data[i + 6], s = data[i + 7], p = pal[k];
      if (curY !== null && data[i + 4] !== curY) snapshot(curY);
      curY = data[i + 4];
      if (!p) continue;
      lo[0] = data[i] - 0.5; lo[1] = data[i + 1] - 0.5; lo[2] = data[i + 2] - 0.5;
      hi[0] = data[i + 3] + 0.5; hi[1] = data[i + 4] + 0.5; hi[2] = data[i + 5] + 0.5;
      for (const f of FACES) { const { variant, swap } = faceStyle(p, s, f); builder(builders, k * 2 + variant).quad(lo, hi, f, ONE, swap); }
    }
    if (curY !== null) snapshot(curY);
  }

  const meshes = [];
  for (const [key, b] of builders) {
    const p = pal[key >> 1];
    const m = new THREE.Mesh(b.geometry(), material(p, key & 1));
    m.castShadow = p.alpha >= 0.9; m.receiveShadow = true;
    m.userData.key = key;
    group.add(m); meshes.push(m);
  }

  // Halos around lights, bottom-up so the cutaway can hide the ones above the cut.
  let glowPts = null;
  if (lights.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(lights, 3));
    glowPts = new THREE.Points(g, new THREE.PointsMaterial({ map: halo(), size: 3.2, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffd9a0 }));
    glowPts.renderOrder = 2;
    glowPts.material.userData.own = true;
    group.add(glowPts);
  }

  // ---- Ground: a grass pad around the footprint, following the terrain, with a dirt edge ---------------------------
  const M = Math.max(maxX - minX, maxZ - minZ) > 40 ? 4 : 3;
  const px0 = minX - 0.5 - M, px1 = maxX + 0.5 + M, pz0 = minZ - 0.5 - M, pz1 = maxZ + 0.5 + M;
  const terrain = (x, z) => {
    const t = d.terrain; if (!t) return { h: 0, w: false };
    const idx = (ps, v) => { let i = 0; while (i < ps.length - 2 && v > ps[i + 1]) i++; const f = Math.max(0, Math.min(1, (v - ps[i]) / ((ps[i + 1] - ps[i]) || 1))); return [i, f]; };
    const [xi, fx] = idx(t.xs, x), [zi, fz] = idx(t.zs, z);
    const v = (a, b) => { const h = t.h[a]?.[b]; return Number.isFinite(h) ? h : 0; };
    const h0 = v(zi, xi) * (1 - fx) + v(zi, xi + 1) * fx, h1 = v(zi + 1, xi) * (1 - fx) + v(zi + 1, xi + 1) * fx;
    const ci = Math.round(fz) ? zi + 1 : zi, cj = Math.round(fx) ? xi + 1 : xi;
    return { h: h0 * (1 - fz) + h1 * fz, w: !!t.water[ci]?.[cj] };
  };
  // What stands on the ground (layer 1), for contact shadows.
  const fw = px1 - px0, fd = pz1 - pz0;
  const foot = new Uint8Array(fw * fd);
  const mark = (x, z) => { const i = (x - px0 - 0.5) * fd + (z - pz0 - 0.5); if (i >= 0 && i < foot.length) foot[i] = 1; };
  if (isBlocks) { for (let i = 0; i < data.length; i += 5) if (data[i + 1] === 1 && opaque[data[i + 3]]) mark(data[i], data[i + 2]); }
  else for (let i = 0; i < data.length; i += 8) if (data[i + 1] <= 1 && data[i + 4] >= 1) for (let x = data[i]; x <= data[i + 3]; x++) for (let z = data[i + 2]; z <= data[i + 5]; z++) mark(x, z);
  const footAt = (x, z) => { const i = (x - px0 - 0.5) * fd + (z - pz0 - 0.5); return x > px0 && x < px1 && z > pz0 && z < pz1 ? foot[i] : 0; };
  const step = Math.max(1, Math.ceil(Math.max(fw, fd) / 200));
  const xs = [], zs = [];
  for (let x = px0; x < px1; x += step) xs.push(x); xs.push(px1);
  for (let z = pz0; z < pz1; z += step) zs.push(z); zs.push(pz1);
  const gb = new Builder();
  const GRASS = [0.37, 0.6, 0.24], WATER = [0.27, 0.45, 0.9];
  const H = [];
  for (const z of zs) for (const x of xs) {
    const g = terrain(x, z), h = g.h + 0.5;
    H.push(h);
    let n = 0;
    if (step === 1) n = footAt(x - 0.5, z - 0.5) + footAt(x + 0.5, z - 0.5) + footAt(x - 0.5, z + 0.5) + footAt(x + 0.5, z + 0.5);
    const a = [1, 0.74, 0.62, 0.56, 0.56][n];
    const c = g.w ? WATER : GRASS;
    gb.pos.push(x, h, z); gb.nor.push(0, 1, 0); gb.uv.push(x + 0.5, -z + 0.5); gb.col.push(c[0] * a, c[1] * a, c[2] * a);
  }
  const W = xs.length;
  for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < W - 1; i++) {
    const a = j * W + i, b = (j + 1) * W + i, c = a + 1, e = b + 1;
    gb.idx.push(a, b, c, c, b, e);
  }
  gb.verts = xs.length * zs.length;
  const groundGeo = gb.geometry();
  groundGeo.computeVertexNormals();
  const ground = new THREE.Mesh(groundGeo, new THREE.MeshLambertMaterial({ map: texture("grass", "#ffffff"), vertexColors: true }));
  ground.receiveShadow = true;
  group.add(ground);
  ground.material.userData.own = true;
  // The pad's sides: a grass lip, then dirt, down below the lowest point, so it reads as a cut-out tile.
  let hMin = Infinity;
  for (const h of H) hMin = Math.min(hMin, h);
  const floor = hMin - 2.5;
  const sb = new Builder(), lip = new Builder();
  const edge = (pts, nrm) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az, ah] = pts[i], [bx, bz, bh] = pts[i + 1];
      const quad = (B, ya, yb, yc, yd, c) => {
        const base = B.verts;
        B.pos.push(ax, ya, az, bx, yb, bz, bx, yc, bz, ax, yd, az);
        const along = (x, z) => (nrm[0] ? z : x);
        for (const [x, y, z] of [[ax, ya, az], [bx, yb, bz], [bx, yc, bz], [ax, yd, az]]) { B.nor.push(nrm[0], 0, nrm[1]); B.uv.push(along(x, z) + 0.5, y + 0.5); B.col.push(c, c, c); }
        // Wind each quad so it faces outward: (A, B, B-top) faces along (B - A) x up.
        const ccw = nrm[1] > 0 ? ax < bx : nrm[1] < 0 ? ax > bx : nrm[0] > 0 ? az > bz : az < bz;
        if (ccw) B.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        else B.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
        B.verts += 4;
      };
      quad(lip, ah - 0.25, bh - 0.25, bh, ah, 1);
      quad(sb, floor, floor, bh - 0.25, ah - 0.25, 0.9);
    }
  };
  const row = (j) => xs.map((x, i) => [x, zs[j], H[j * W + i]]);
  const col = (i) => zs.map((z, j) => [xs[i], z, H[j * W + i]]);
  edge(row(zs.length - 1), [0, 1]); edge(row(0), [0, -1]); edge(col(W - 1), [1, 0]); edge(col(0), [-1, 0]);
  const dirtMat = new THREE.MeshLambertMaterial({ map: texture("dirt", "#86603f"), vertexColors: true });
  const lipMat = new THREE.MeshLambertMaterial({ map: texture("grass", "#5f9a3d"), vertexColors: true });
  dirtMat.userData.own = lipMat.userData.own = true;
  group.add(new THREE.Mesh(sb.geometry(), dirtMat), new THREE.Mesh(lip.geometry(), lipMat));

  // Where the player is: the front edge (the in-game approval page only).
  const span = Math.max(px1 - px0, pz1 - pz0);
  if (ui.front) {
    // Lying on the grass margin in front of the build, pointing at it.
    const len = Math.min(M - 0.6, Math.max(2, span / 14)), rad = Math.min(len / 2.2, Math.max(0.8, span / 36));
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(rad, len, 16), new THREE.MeshBasicMaterial({ color: 0xf2b84b }));
    arrow.rotation.x = -Math.PI / 2;
    arrow.material.userData.own = true;
    const ax = (minX + maxX) / 2, az = pz1 - 0.3 - len / 2;
    arrow.position.set(ax, terrain(ax, az).h + 0.5 + rad * 0.8, az);
    group.add(arrow);
  }

  // ---- Cutaway ----------------------------------------------------------------------------------------------------
  let cap = null;
  const cutTo = (c) => {
    if (cap) { group.remove(cap); cap.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); cap = null; }
    const whole = c >= top;
    let snap = null;
    if (!whole) for (let y = c; y >= low && !snap; y--) snap = layers.get(y);
    for (const m of meshes) m.geometry.setDrawRange(0, whole ? Infinity : snap?.[m.userData.key] ?? 0);
    if (glowPts) {
      let n = 0; while (!whole && n < lights.length / 3 && lights[n * 3 + 1] <= c) n++;
      glowPts.geometry.setDrawRange(0, whole ? Infinity : n);
    }
    if (view && !moved) { view.box.max.y = Math.min(top, c) + 0.5; frame(true); }
    if (whole) return;
    // The cut layer's tops, which the layer above hid (blocks), or boxes crossing the cut, clamped to it.
    const caps = new Map();
    if (isBlocks) {
      const list = capFaces.get(c) ?? [];
      const up = FACES[2];
      for (let i = 0; i < list.length; i += 7) {
        lo[0] = list[i + 1]; hi[0] = list[i + 2]; lo[2] = list[i + 3]; hi[2] = list[i + 4]; lo[1] = hi[1] = list[i + 5];
        builder(caps, list[i]).quad(lo, hi, up, ONE, !!list[i + 6]);
      }
    } else {
      for (let i = 0; i < data.length; i += 8) {
        if (!(data[i + 1] <= c && data[i + 4] > c)) continue;
        const k = data[i + 6], s = data[i + 7], p = pal[k];
        if (!p) continue;
        lo[0] = data[i] - 0.5; lo[1] = data[i + 1] - 0.5; lo[2] = data[i + 2] - 0.5;
        hi[0] = data[i + 3] + 0.5; hi[1] = c + 0.5; hi[2] = data[i + 5] + 0.5;
        for (const f of FACES) { const { variant, swap } = faceStyle(p, s, f); builder(caps, k * 2 + variant).quad(lo, hi, f, ONE, swap); }
      }
    }
    cap = new THREE.Group();
    for (const [key, b] of caps) {
      const p = pal[key >> 1];
      const m = new THREE.Mesh(b.geometry(), material(p, key & 1));
      m.castShadow = p.alpha >= 0.9; m.receiveShadow = true;
      cap.add(m);
    }
    group.add(cap);
  };
  const slider = $("cut");
  slider.min = String(low); slider.max = String(top); slider.value = String(top);
  let pending = false;
  slider.oninput = () => {
    $("cutLabel").textContent = Number(slider.value) >= top ? "Whole build" : "Cut at layer " + slider.value;
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; cutTo(Number(slider.value)); });
  };
  $("cutLabel").textContent = "Whole build";

  // ---- Light and camera -------------------------------------------------------------------------------------------
  const box = new THREE.Box3(new THREE.Vector3(minX - 0.5, Math.min(low, 1) - 0.5, minZ - 0.5), new THREE.Vector3(maxX + 0.5, top + 0.5, maxZ + 0.5));
  const center = box.getCenter(new THREE.Vector3());
  const R = Math.max(span / 2, top - low + 1) * 1.15;
  sun.target.position.copy(center);
  sun.position.copy(center).add(new THREE.Vector3(0.75, 1.3, 0.35).normalize().multiplyScalar(R * 3));
  Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: R * 0.5, far: R * 6 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = Math.max(0.02, R / 600);

  view = { box, pad: [[px0, pz0], [px0, pz1], [px1, pz0], [px1, pz1]].map(([x, z]) => new THREE.Vector3(x, floor, z)) };
  frame();
  $("loading").style.display = "none";
  performance.measure?.("viewer:show", { start: t0 });
  // Including GPU upload and shader compiles: the frame after the first one that draws this build.
  requestAnimationFrame(() => requestAnimationFrame(() => performance.measure?.("viewer:first-frame", { start: t0 })));
  return { ms: performance.now() - t0, faces: meshes.reduce((n, m) => n + m.geometry.index.count / 6, 0) };
}

/**
 * Point the camera at the build from the front-right, high, so it fills about 70% of the view. With keepDist
 * (the cutaway), only re-center on what's left, so the scale stays put while scrubbing through layers.
 */
function frame(keepDist = false) {
  if (!view) return;
  const { box } = view;
  const az = THREE.MathUtils.degToRad(38), el = THREE.MathUtils.degToRad(26), FILL = 0.7, PAD_FILL = 0.94;
  const dir = keepDist ? camera.position.clone().sub(controls.target).normalize() : new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right).normalize();
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), tanH = tanV * camera.aspect;
  const corners = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
  const target = box.getCenter(new THREE.Vector3());
  let dist = keepDist ? camera.position.distanceTo(controls.target) : 10;
  for (let pass = 0; pass < 3; pass++) {
    if (!keepDist) dist = 0;
    if (!keepDist) for (const c of corners) {
      const p = c.clone().sub(target), pf = p.dot(dir);
      dist = Math.max(dist, pf + Math.abs(p.dot(right)) / (tanH * FILL), pf + Math.abs(p.dot(up)) / (tanV * FILL));
    }
    // The grass pad may come closer to the edges, but stays in view.
    if (!keepDist) for (const c of view.pad) {
      const p = c.clone().sub(target), pf = p.dot(dir);
      dist = Math.max(dist, pf + Math.abs(p.dot(right)) / (tanH * PAD_FILL), pf + Math.abs(p.dot(up)) / (tanV * PAD_FILL));
    }
    // Re-center on the projected bounds (perspective makes the near side look bigger).
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of corners) {
      const p = c.clone().sub(target), depth = dist - p.dot(dir);
      const sx = p.dot(right) / depth, sy = p.dot(up) / depth;
      x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
    }
    target.addScaledVector(right, ((x0 + x1) / 2) * dist).addScaledVector(up, ((y0 + y1) / 2) * dist);
  }
  controls.target.copy(target);
  camera.position.copy(target).addScaledVector(dir, dist);
  if (keepDist) return;
  camera.near = Math.max(0.05, dist / 200); camera.far = dist * 20;
  camera.updateProjectionMatrix();
  controls.minDistance = 2; controls.maxDistance = dist * 4;
  controls.update();
}

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  if (!moved) frame();
}
addEventListener("resize", resize);
new ResizeObserver(resize).observe(stage);
resize();
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
return { show: (d) => { moved = false; return show(d); } };
}
