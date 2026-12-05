// Plots on the trial server: a grid of square plots away from spawn, one per player, claimed in order.
import type { DB } from "./studio/db.js";
import { config } from "./config.js";

export interface Plot { index: number; center: { x: number; z: number }; r: number }

export const MAX_PLOTS = 100; // a 10x10 grid

/** Where plot `index` is: row-major in a grid `columns` wide, each plot `size` across with `path` between. */
export function plotAt(index: number, p = config.trial.plot): Plot {
  const pitch = p.size + p.path;
  const col = index % p.columns, row = Math.floor(index / p.columns);
  return { index, center: { x: p.origin.x + col * pitch, z: p.origin.z + row * pitch }, r: Math.floor((p.size - 1) / 2) };
}

/** Plots live in the studio database (table plots), shared with the website. */
export class Plots {
  constructor(private db: DB) {}

  /** Owners as the plot plugin reads them (plugins/ArchitectBridge/plots.txt): "index name" per line. */
  async ownersFile(): Promise<string> {
    const rows = await this.db.query<{ idx: number; mc_name: string }>("SELECT idx, mc_name FROM plots ORDER BY idx");
    return rows.map((r) => `${r.idx} ${r.mc_name}`).join("\n") + "\n";
  }

  async of(name: string): Promise<Plot | null> {
    const row = await this.db.one<{ idx: number }>("SELECT idx FROM plots WHERE lower(mc_name) = lower($1)", [name]);
    return row ? plotAt(row.idx) : null;
  }

  /** The player's plot, claiming the next free one if they have none. `fresh` is true for a new claim. */
  async claim(name: string): Promise<{ plot: Plot; fresh: boolean }> {
    return this.db.tx(async (t) => {
      await t.query("SELECT pg_advisory_xact_lock(7340213)"); // claims one at a time
      const mine = await t.one<{ idx: number }>("SELECT idx FROM plots WHERE lower(mc_name) = lower($1)", [name]);
      if (mine) return { plot: plotAt(mine.idx), fresh: false };
      const next = Number((await t.one<{ n: number }>("SELECT COALESCE(MAX(idx) + 1, 0) AS n FROM plots"))?.n ?? 0);
      if (next >= MAX_PLOTS) throw new Error("All trial plots are taken.");
      await t.run("INSERT INTO plots (idx, mc_name, claimed_at) VALUES ($1, $2, $3)", [next, name, Date.now()]);
      return { plot: plotAt(next), fresh: true };
    });
  }
}

/** Commands that mark a plot on flat ground (y = ground): a stone-brick border and a lantern on each corner post. */
export function plotBorder(p: Plot, y: number): string[] {
  const { x, z } = p.center, r = p.r + 1;
  const ring = [
    `fill ${x - r} ${y} ${z - r} ${x + r} ${y} ${z - r} minecraft:stone_bricks`,
    `fill ${x - r} ${y} ${z + r} ${x + r} ${y} ${z + r} minecraft:stone_bricks`,
    `fill ${x - r} ${y} ${z - r} ${x - r} ${y} ${z + r} minecraft:stone_bricks`,
    `fill ${x + r} ${y} ${z - r} ${x + r} ${y} ${z + r} minecraft:stone_bricks`,
  ];
  const posts = [[-r, -r], [r, -r], [-r, r], [r, r]].flatMap(([dx, dz]) => [
    `setblock ${x + dx} ${y + 1} ${z + dz} minecraft:stone_brick_wall`,
    `setblock ${x + dx} ${y + 2} ${z + dz} minecraft:lantern`,
  ]);
  return [...ring, ...posts];
}
