// The existing ground under a build site, in the build's own (local, turned) coordinates.
// Builds sit on the terrain instead of flattening it: the designer sees a height map, cells the build
// doesn't touch keep their terrain, rooms are carved out of hills, and short gaps under a build get supports.
import { AIR, code, Grid, idOf, type Ground } from "./blueprint.js";
import type { BlockId } from "./blocks.js";
import { gridBoxes, type Box } from "./commands.js";

export interface Terrain {
  xs: number[]; // local sample positions along x, ascending
  zs: number[]; // and along z
  h: number[][]; // h[zi][xi]: the ground's top block, relative to the site's y=0 (NaN = unknown)
  water: boolean[][]; // that top block is water
}

/** Sample positions from -r to r, `n` of them (ends included). */
export function samplePoints(r: number, n: number) {
  return Array.from({ length: n }, (_, i) => Math.round(-r + (2 * r * i) / (n - 1)));
}

/** Ground height anywhere in the area, interpolated between samples. Unknown samples count as 0. */
export function groundOf(t?: Terrain | null): Ground {
  if (!t) return () => 0;
  const at = (zi: number, xi: number) => { const v = t.h[zi]?.[xi]; return Number.isFinite(v) ? v : 0; };
  const locate = (ps: number[], v: number): [number, number] => {
    if (v <= ps[0]) return [0, 0];
    for (let i = 0; i < ps.length - 1; i++) if (v <= ps[i + 1]) return [i, (v - ps[i]) / (ps[i + 1] - ps[i] || 1)];
    return [ps.length - 1, 0];
  };
  return (x, z) => {
    const [xi, fx] = locate(t.xs, x), [zi, fz] = locate(t.zs, z);
    const xj = Math.min(xi + 1, t.xs.length - 1), zj = Math.min(zi + 1, t.zs.length - 1);
    const top = at(zi, xi) * (1 - fx) + at(zi, xj) * fx, bottom = at(zj, xi) * (1 - fx) + at(zj, xj) * fx;
    return Math.round(top * (1 - fz) + bottom * fz);
  };
}

export function heights(t?: Terrain | null) {
  const all = (t?.h.flat() ?? []).filter(Number.isFinite);
  return { min: all.length ? Math.min(...all) : 0, max: all.length ? Math.max(...all) : 0 };
}

/** The height map as the designer sees it. */
export function describeTerrain(t: Terrain): string {
  const { min, max } = heights(t);
  const cell = (zi: number, xi: number) => {
    const v = t.h[zi][xi];
    const s = Number.isFinite(v) ? String(v) : "?";
    return (t.water[zi][xi] ? "~" + s : s).padStart(5);
  };
  const step = t.xs.length > 1 ? t.xs[1] - t.xs[0] : 0;
  const rows = t.zs.map((z, zi) => `z=${String(z).padStart(4)}` + t.xs.map((_, xi) => cell(zi, xi)).join(""));
  const flat = max - min <= 1 && !t.water.flat().some(Boolean);
  return `Existing terrain: the build sits on real land, which stays as it is unless you build over it or carve it with air.
Below: the height of the ground's top block at sample points every ${step} blocks, relative to y=0 (the ground at the center). "~" = water (the number is the water surface). Rows run from the back (z=${t.zs[0]}) to the front (z=${t.zs.at(-1)}, toward the player); columns from x=${t.xs[0]} to x=${t.xs.at(-1)}.
    x=${t.xs.map((x) => String(x).padStart(5)).join("")}
${rows.join("\n")}
${flat ? "It's practically flat here." : `Heights range from ${min} to ${max}. Use them: sit floors on the ground, let walls and foundations reach down a slope to the ground under them, build out over drops and edges on purpose, keep to land beside water unless the build belongs on it, and carve into hills with air where a room or path should go. You may use y from ${Math.min(1, min - 2)} upward where the ground is lower than 0. Blocks at y=0 are the ground level at the center.`}`;
}

const LOOSE = new Set<BlockId | "air">(["glass", "leaves", "water", "ice", "glow", "lantern", "air"]);

/**
 * Fit a design onto the terrain. Mutates the grid: in every column, empty cells between the build's lowest
 * and highest block are carved to air, so rooms, doorways and the space under roofs are open even where a
 * hill or a tree was. Returns supports: under a build's lowest block, a gap of up to `maxGap` blocks down to
 * the ground is filled (air only) with that block's material; bigger gaps stay open as overhangs.
 */
export function fitToTerrain(g: Grid, ground: Ground, maxGap = 5): { supports: Box[]; carved: number } {
  const sup = new Grid(g.r, g.h, g.y0 - maxGap - 3);
  let carved = 0, supported = false;
  for (let z = -g.r; z <= g.r; z++) for (let x = -g.r; x <= g.r; x++) {
    let lo = NaN, hi = NaN;
    for (let y = g.y0; y <= g.h; y++) {
      const c = g.cells[g.index(x, y, z)];
      if (c && c !== AIR) { if (Number.isNaN(lo)) lo = y; hi = y; }
    }
    if (Number.isNaN(lo)) continue;
    for (let y = lo + 1; y < hi; y++) {
      const i = g.index(x, y, z);
      if (!g.cells[i]) { g.cells[i] = AIR; carved++; }
    }
    const gnd = ground(x, z);
    const gap = lo - 1 - gnd;
    if (gap >= 1 && gap <= maxGap) {
      const t = idOf(g.cells[g.index(x, lo, z)]);
      const material = LOOSE.has(t) ? code("cobble") : g.cells[g.index(x, lo, z)];
      // Start a little below the estimated ground: the height map is coarse, and filling air only is harmless.
      for (let y = Math.max(sup.y0, gnd - 2); y < lo; y++) sup.set(x, y, z, material);
      supported = true;
    }
  }
  return { supports: supported ? gridBoxes(sup).map((b) => ({ ...b, onlyAir: true })) : [], carved };
}
