// Furniture kits: the designer writes {"op":"furniture","item":"bed","at":[x,y,z],"facing":"left"} and the bot
// expands it into correctly oriented blocks. Kits are drawn facing front (+z): the side a person uses faces +z.
// `at` is the first air cell above the floor (sized kits are centered on it). The chandelier hangs from `at`,
// which should be the cell right under the ceiling.
import { encodeState, FACINGS, turnState, type BlockId, type Facing } from "./blocks.js";
import { turn, type Rot } from "./commands.js";

export interface KitCell { x: number; y: number; z: number; t: BlockId | "air"; s: number }

type Wood = "oak" | "spruce" | "dark_oak" | "birch" | "cherry" | "mangrove";
interface KitArgs { wood: Wood; color: string; w: number; d: number; h: number }

const F = 0, L = 1, B = 2, R = 3; // facings: front, left, back, right
const st = (facing: number, extra: { half?: number; open?: boolean; hanging?: boolean } = {}) => encodeState({ facing, ...extra });

const wood = (w: Wood) => ({
  stairs: `${w}_stairs` as BlockId,
  slab: `${w}_slab` as BlockId,
  fence: `${w}_fence` as BlockId,
  trapdoor: `${w}_trapdoor` as BlockId,
  planks: ({ oak: "plank", spruce: "spruce", dark_oak: "dark", birch: "birch", cherry: "cherry", mangrove: "mangrove" } as const)[w] as BlockId,
});
const BED_COLORS = ["red", "white", "blue", "green", "yellow", "purple"];
const CARPET_COLORS = ["red", "white", "blue", "green", "yellow", "brown", "black", "purple", "gray", "orange", "light_blue", "cyan", "light_gray", "lime"];
const bed = (c: string) => `${BED_COLORS.includes(c) ? c : "red"}_bed` as BlockId;
const carpet = (c: string) => `${CARPET_COLORS.includes(c) ? c : "red"}_carpet` as BlockId;

/** Offsets -floor((n-1)/2) .. so a sized kit is centered on `at`. */
const span = (n: number) => Array.from({ length: n }, (_, i) => i - Math.floor((n - 1) / 2));

const KITS: Record<string, (a: KitArgs) => KitCell[]> = {
  // A stair seat with its backrest at the back.
  chair: (a) => [{ x: 0, y: 0, z: 0, t: wood(a.wood).stairs, s: st(B) }],
  // 1x1: fence leg + pressure plate top. Bigger: a slab tabletop (upper half) on fence legs at the corners.
  table: (a) => {
    if (a.w <= 1 && a.d <= 1) return [{ x: 0, y: 0, z: 0, t: wood(a.wood).fence, s: 0 }, { x: 0, y: 1, z: 0, t: "plate", s: 0 }];
    const xs = span(a.w), zs = span(a.d), out: KitCell[] = [];
    for (const x of xs) for (const z of zs) {
      const corner = (x === xs[0] || x === xs.at(-1)) && (z === zs[0] || z === zs.at(-1));
      out.push(corner ? { x, y: 0, z, t: wood(a.wood).fence, s: 0 } : { x, y: 0, z, t: wood(a.wood).slab, s: st(F, { half: 1 }) });
    }
    return out;
  },
  bench: (a) => span(Math.max(2, a.w)).map((x) => ({ x, y: 0, z: 0, t: wood(a.wood).stairs, s: st(B) })),
  // A row of seats with trapdoor armrests standing upright at both ends.
  sofa: (a) => {
    const xs = span(Math.max(2, a.w));
    return [
      ...xs.map((x) => ({ x, y: 0, z: 0, t: wood(a.wood).stairs, s: st(B) })),
      { x: xs[0] - 1, y: 0, z: 0, t: wood(a.wood).trapdoor, s: st(L, { open: true }) },
      { x: xs.at(-1)! + 1, y: 0, z: 0, t: wood(a.wood).trapdoor, s: st(R, { open: true }) },
    ];
  },
  // Carpet with a one-block border in a second color.
  rug: (a) => {
    const xs = span(Math.max(2, a.w)), zs = span(Math.max(2, a.d)), out: KitCell[] = [];
    const inner = carpet(a.color), border = carpet(a.color === "white" ? "gray" : "white");
    for (const x of xs) for (const z of zs) {
      const edge = x === xs[0] || x === xs.at(-1) || z === zs[0] || z === zs.at(-1);
      out.push({ x, y: 0, z, t: edge && xs.length > 2 && zs.length > 2 ? border : inner, s: 0 });
    }
    return out;
  },
  // Single bed: foot at `at`, head toward the back wall. Double: two beds side by side.
  bed: (a) => {
    const xs = a.w >= 2 ? [0, 1] : [0];
    return xs.flatMap((x) => [
      { x, y: 0, z: 0, t: bed(a.color), s: st(B, { half: 0 }) },
      { x, y: 0, z: -1, t: bed(a.color), s: st(B, { half: 1 }) },
    ]);
  },
  nightstand: () => [{ x: 0, y: 0, z: 0, t: "barrel", s: st(F) }, { x: 0, y: 1, z: 0, t: "lamp", s: 0 }],
  // A 2x2 cabinet of barrels with a slab cornice.
  wardrobe: (a) => [0, 1].flatMap((x) => [
    { x, y: 0, z: 0, t: "barrel" as BlockId, s: st(F) }, { x, y: 1, z: 0, t: "barrel" as BlockId, s: st(F) },
    { x, y: 2, z: 0, t: wood(a.wood).slab, s: st(F, { half: 0 }) },
  ]),
  bookshelf: (a) => {
    const out: KitCell[] = [];
    for (const x of span(Math.max(1, a.w))) for (let y = 0; y < Math.max(1, a.h || 3); y++) out.push({ x, y, z: 0, t: "bookshelf", s: 0 });
    return out;
  },
  // Desk (slab top) with a lantern, and a chair in front of it facing the desk.
  desk: (a) => [
    { x: 0, y: 0, z: 0, t: wood(a.wood).slab, s: st(F, { half: 1 }) },
    { x: 1, y: 0, z: 0, t: wood(a.wood).slab, s: st(F, { half: 1 }) },
    { x: 1, y: 1, z: 0, t: "lamp", s: 0 },
    { x: 0, y: 0, z: 1, t: wood(a.wood).stairs, s: st(F) },
  ],
  // A counter run: smoker, barrels, a cauldron sink and a furnace.
  kitchen: (a) => {
    const order: BlockId[] = ["smoker", "barrel", "cauldron", "furnace", "barrel", "crafting_table"];
    return span(Math.max(2, a.w)).map((x, i) => {
      const t = order[i % order.length];
      return { x, y: 0, z: 0, t, s: t === "cauldron" || t === "crafting_table" ? 0 : st(F) };
    });
  },
  storage: (a) => span(Math.max(1, a.w)).map((x, i) => ({ x, y: 0, z: 0, t: (i % 3 === 2 ? "barrel" : "chest") as BlockId, s: st(F) })),
  // Brick hearth against the back: a lit campfire under an open mantle, with a chimney a few blocks up.
  fireplace: (a) => {
    const out: KitCell[] = [];
    const h = Math.max(3, a.h || 4);
    for (const x of [-1, 0, 1]) for (let y = 0; y < h; y++) out.push({ x, y, z: -1, t: "brick", s: 0 });
    out.push({ x: -1, y: 0, z: 0, t: "brick", s: 0 }, { x: 1, y: 0, z: 0, t: "brick", s: 0 });
    out.push({ x: -1, y: 1, z: 0, t: "brick", s: 0 }, { x: 1, y: 1, z: 0, t: "brick", s: 0 });
    out.push({ x: 0, y: 0, z: 0, t: "campfire", s: st(F) }, { x: 0, y: 1, z: 0, t: "air", s: 0 });
    for (const x of [-1, 0, 1]) out.push({ x, y: 2, z: 0, t: "brick_stairs", s: st(B, { half: 1 }) });
    return out;
  },
  // Hangs from the ceiling: a chain, a cross of fence arms, and four lanterns under the arms.
  chandelier: (a) => {
    const fence = wood(a.wood).fence;
    const arms: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    return [
      { x: 0, y: 0, z: 0, t: "chain", s: 0 },
      { x: 0, y: -1, z: 0, t: fence, s: 0 },
      ...arms.map(([x, z]) => ({ x, y: -1, z, t: fence, s: 0 })),
      ...arms.map(([x, z]) => ({ x, y: -2, z, t: "lamp" as BlockId, s: st(F, { hanging: true }) })),
    ];
  },
  plant: (a) => [{ x: 0, y: 0, z: 0, t: (["potted_fern", "potted_rose", "potted_tulip", "potted_bush"] as BlockId[])[Math.abs(a.w * 7 + a.d * 3 + a.color.length) % 4], s: 0 }],
  // Climbs toward the front, h steps high and w wide. Leave the ceiling open above it.
  staircase: (a) => {
    const out: KitCell[] = [];
    const h = Math.max(2, a.h || 4);
    for (const x of span(Math.max(1, a.w))) for (let i = 0; i < h; i++) {
      out.push({ x, y: i, z: i, t: wood(a.wood).stairs, s: st(F) });
      for (let y = i + 1; y < i + 3; y++) out.push({ x, y, z: i, t: "air", s: 0 }); // headroom
    }
    return out;
  },
};

export const KIT_NAMES = Object.keys(KITS);

/**
 * Expand a furniture op into cells in build coordinates. Returns null for an unknown item.
 * The kit is turned so its front faces `facing`, then moved to `at`.
 */
export function expandKit(o: Record<string, unknown>): KitCell[] | null {
  const make = KITS[String(o.item ?? "").toLowerCase()];
  if (!make || !Array.isArray(o.at) || o.at.length < 3) return null;
  const n = (v: unknown, d: number) => { const x = Number(v); return Number.isFinite(x) ? Math.round(x) : d; };
  const size = Array.isArray(o.size) ? o.size : [];
  const w0 = String(o.wood ?? "oak").toLowerCase().replace(" ", "_");
  const args: KitArgs = {
    wood: (["oak", "spruce", "dark_oak", "birch", "cherry", "mangrove"].includes(w0) ? w0 : "oak") as Wood,
    color: String(o.color ?? "red").toLowerCase(),
    w: Math.min(16, Math.max(1, n(size[0], 1))), d: Math.min(16, Math.max(1, n(size[1], 1))), h: Math.min(24, Math.max(0, n(o.height ?? size[2], 0))),
  };
  const q = Math.max(0, FACINGS.indexOf(String(o.facing ?? "front").toLowerCase() as Facing)) as Rot;
  const [ax, ay, az] = [n(o.at[0], 0), n(o.at[1], 1), n(o.at[2], 0)];
  return make(args).map((c) => {
    const [dx, dz] = turn(c.x, c.z, q);
    return { x: ax + dx, y: ay + c.y, z: az + dz, t: c.t, s: c.t === "air" ? 0 : turnState(c.s, q) };
  });
}
