// The mockup's four scripted structures. Used for testing the placer without spending on a model,
// and as a fallback when the designer is unavailable.
import type { BlockId } from "./blocks.js";
import type { Block } from "./blueprint.js";

function makeSet() {
  const m = new Map<string, Block>();
  return {
    add(x: number, y: number, z: number, t: BlockId) { m.set(`${x},${y},${z}`, { x, y, z, t }); },
    del(x: number, y: number, z: number) { m.delete(`${x},${y},${z}`); },
    list() { return [...m.values()]; },
  };
}

const disc = (r: number, hollow = false) => {
  const out: [number, number][] = [];
  const R = Math.ceil(r) + 1;
  for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) {
    const d = Math.hypot(x, z);
    if (d <= r + 0.35 && (!hollow || d > r - 0.65)) out.push([x, z]);
  }
  return out;
};

function lighthouse() {
  const s = makeSet();
  disc(4.5).forEach(([x, z]) => s.add(x, 1, z, "cobble"));
  disc(3.5).forEach(([x, z]) => s.add(x, 2, z, "stone"));
  for (let y = 3; y <= 16; y++) disc(2.4, true).forEach(([x, z]) => s.add(x, y, z, Math.floor((y - 3) / 2) % 2 ? "white" : "red"));
  s.del(0, 3, 3); s.del(0, 4, 3); s.del(0, 3, 2); s.del(0, 4, 2);
  [8, 12].forEach((y) => { s.add(3, y, 0, "glass"); s.add(-3, y, 0, "glass"); s.add(2, y, 0, "glass"); s.add(-2, y, 0, "glass"); });
  disc(3.6).forEach(([x, z]) => s.add(x, 17, z, "stone"));
  disc(3.6, true).forEach(([x, z]) => s.add(x, 18, z, "dark"));
  for (let y = 18; y <= 19; y++) { disc(1.5, true).forEach(([x, z]) => s.add(x, y, z, "glass")); s.add(0, y, 0, "glow"); }
  disc(2).forEach(([x, z]) => s.add(x, 20, z, "dark"));
  disc(1).forEach(([x, z]) => s.add(x, 21, z, "dark"));
  s.add(0, 22, 0, "gold");
  return s.list();
}

function castle() {
  const s = makeSet(), H = 7;
  for (let x = -H; x <= H; x++) for (let z = -H; z <= H; z++) {
    if (Math.max(Math.abs(x), Math.abs(z)) !== H) continue;
    for (let y = 1; y <= 5; y++) { if (z === H && Math.abs(x) <= 1 && y <= 3) continue; s.add(x, y, z, "cobble"); }
    if ((x + z) % 2 === 0) s.add(x, 6, z, "stone");
  }
  ([[-H, -H], [H, -H], [-H, H], [H, H]] as const).forEach(([cx, cz]) => {
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      for (let y = 1; y <= 8; y++) s.add(cx + dx, y, cz + dz, "stone");
      if (Math.max(Math.abs(dx), Math.abs(dz)) === 1 && (dx + dz) % 2 === 0) s.add(cx + dx, 9, cz + dz, "stone");
    }
    for (let y = 9; y <= 11; y++) s.add(cx, y, cz, "dark");
    s.add(cx + 1, 11, cz, "red"); s.add(cx + 1, 10, cz, "red");
  });
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) {
    const edge = Math.max(Math.abs(x), Math.abs(z)) === 2;
    for (let y = 1; y <= 10; y++) if (edge) {
      const win = (y === 5 || y === 8) && (x === 0 || z === 0);
      if (z === 2 && x === 0 && y <= 2) continue;
      s.add(x, y, z, win ? "glass" : "stone");
    }
    s.add(x, 11, z, "dark");
  }
  for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) s.add(x, 12, z, "dark");
  s.add(0, 13, 0, "gold");
  for (let z = 3; z <= 6; z++) s.add(0, 1, z, "plank");
  return s.list();
}

function cottage() {
  const s = makeSet();
  for (let x = -5; x <= 5; x++) for (let z = -4; z <= 4; z++) {
    s.add(x, 1, z, "cobble");
    const ex = Math.abs(x) === 5, ez = Math.abs(z) === 4;
    if (!(ex || ez)) continue;
    for (let y = 2; y <= 5; y++) {
      if (z === 4 && x === 0 && y <= 3) continue;
      const win = (y === 3 || y === 4) && ((ez && Math.abs(x) === 3) || (ex && z === 0));
      s.add(x, y, z, ex && ez ? "log" : win ? "glass" : "plank");
    }
  }
  for (let k = 0; k <= 4; k++) {
    const y = 6 + k, w = 5 - k;
    for (let x = -6; x <= 6; x++) { s.add(x, y, w, "brick"); s.add(x, y, -w, "brick"); }
    for (let z = -w + 1; z <= w - 1; z++) { s.add(-5, y, z, "plank"); s.add(5, y, z, "plank"); }
  }
  for (let x = -6; x <= 6; x++) s.add(x, 10, 0, "brick");
  for (let y = 2; y <= 12; y++) s.add(3, y, -2, "cobble");
  for (let z = 5; z <= 7; z++) s.add(0, 1, z, "cobble");
  return s.list();
}

function pyramid() {
  const s = makeSet();
  for (let k = 0; k <= 7; k++) {
    const h = 7 - k, y = 1 + k;
    for (let x = -h; x <= h; x++) for (let z = -h; z <= h; z++) {
      if (k > 0 && Math.max(Math.abs(x), Math.abs(z)) !== h) continue;
      if (z === h && x === 0 && k >= 1 && k <= 2) continue;
      s.add(x, y, z, k === 7 ? "gold" : k % 3 === 2 ? "sandDark" : "sand");
    }
  }
  return s.list();
}

export const PRESETS = [
  { re: /light ?house|beacon/, name: "lighthouse", gen: lighthouse },
  { re: /castle|fort|keep|citadel/, name: "castle", gen: castle },
  { re: /house|cottage|cabin|home|hut/, name: "cottage", gen: cottage },
  { re: /pyramid|tomb|temple/, name: "pyramid", gen: pyramid },
];

export function findPreset(want: string) {
  return PRESETS.find((p) => p.re.test(want.toLowerCase())) ?? null;
}
