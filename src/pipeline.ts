// Request -> finished block list: design, retry once if unusable, then optional render-and-review rounds.
import { FLAT, interiorFloors, LIMITS, runOps, type Blueprint, type Ground, type Limits, type OpsResult } from "./blueprint.js";
import { gridBoxes } from "./commands.js";
import { config } from "./config.js";
import { Budget } from "./budget.js";
import { costUSD, design, DesignError, furnish, improve, improveDetailed, review, type Design } from "./designer.js";
import { budgetUSD } from "./pricing.js";
import { renderPNG } from "./render.js";

export interface Result {
  blueprint: Blueprint;
  ops: OpsResult;
  steps: { kind: "design" | "retry" | "furnish" | "review"; model: string; ms: number; cost: number; input: number; output: number; note?: string }[];
}

/** Why a blueprint can't be used as-is, phrased as feedback for the designer. Null if it's fine. */
const MAX_FILLS = 15000;

export function problem(r: OpsResult): string | null {
  if (r.blocks.length < 20) return `It only produced ${r.blocks.length} blocks; make it substantial.`;
  if (r.clipped > 0) return `It produced ${r.blocks.length + r.clipped} visible blocks; the limit is ${r.blocks.length}. Hollow out big volumes and simplify so it fits.`;
  if (r.skipped > 50) return `${r.skipped} blocks fell outside the build area; keep everything inside the bounds.`;
  // Big builds have no block cap, but each /fill is a command: keep the count sane (~10 minutes at most).
  if (r.grid.r > LIMITS.xz) {
    const n = gridBoxes(r.grid).length;
    if (n > MAX_FILLS) return `It needs ${n} separate fills; the limit is ${MAX_FILLS}. Use bigger, simpler shapes and fewer scattered single blocks.`;
  }
  return null;
}

/**
 * How much work goes into a design. fast: one pass. detailed: plus a furnishing pass. masterpiece: plus a
 * render-and-review pass after that. Every pass runs on the design's model, within its budget.
 */
export type Tier = "fast" | "detailed" | "masterpiece";
export const TIERS: Tier[] = ["fast", "detailed", "masterpiece"];

export interface DesignOptions {
  tier?: Tier;
  review?: number;
  onStep?: (s: string) => void;
  limits?: Limits;
  terrain?: string; // the height map, as describeTerrain() writes it
  ground?: Ground;
  model?: string; // every pass runs on it; the studio's default if absent
  budget?: Budget; // what the design may spend; by default the budget its model and tier are priced for
}

/** The model every pass runs on, and the budget they all spend from. */
function callFor(opts: DesignOptions, tier: Tier) {
  const model = opts.model ?? config.studio.defaultModel;
  return { model, budget: opts.budget ?? new Budget(budgetUSD(model, tier)) };
}

export async function designBuild(want: string, opts: DesignOptions = {}): Promise<Result> {
  const lim = opts.limits ?? LIMITS, terrain = opts.terrain ?? "", ground = opts.ground ?? FLAT;
  const steps: Result["steps"] = [];
  const track = (kind: Result["steps"][number]["kind"], d: Design, note?: string) =>
    steps.push({ kind, model: d.model, ms: d.ms, cost: costUSD(d.model, d.usage), input: d.usage.input, output: d.usage.output, note });

  const tier = opts.tier ?? "fast";
  const call = callFor(opts, tier);
  let d = await design(want, "", lim, terrain, call);
  let r = runOps(d.blueprint.ops, lim, ground);
  track("design", d);

  const p = problem(r);
  if (p) {
    opts.onStep?.("retry");
    try {
      const d2 = await design(want, p, lim, terrain, call);
      const r2 = runOps(d2.blueprint.ops, lim, ground);
      track("retry", d2, p);
      if (!problem(r2) || r2.blocks.length > r.blocks.length) { d = d2; r = r2; }
    } catch (e) { if (!(e instanceof DesignError && e.code === "budget")) throw e; } // out of budget: keep the first
  }

  // Furnishing pass: the shell plus where its floors are; the reply's ops are appended to the shell's.
  if (tier !== "fast") {
    opts.onStep?.("furnish");
    try {
      const f = await furnish(want, d.blueprint, interiorFloors(r.grid), renderPNG(r.blocks, 600, { cutaway: true }), lim, call);
      const merged: Blueprint = { ...d.blueprint, ops: [...d.blueprint.ops, ...f.blueprint.ops], details: [...((d.blueprint as any).details ?? []), ...((f.blueprint as any).details ?? [])] } as Blueprint;
      const r2 = runOps(merged.ops, lim, ground);
      track("furnish", f);
      if (!problem(r2)) { d = { ...d, blueprint: merged }; r = r2; }
    } catch { /* a failed furnishing pass never blocks the build */ }
  }
  if (tier === "masterpiece") {
    opts.onStep?.("review");
    try {
      const d2 = await review(want, d.blueprint, renderPNG(r.blocks, 600, { cutaway: true }), lim, terrain, call);
      const r2 = runOps(d2.blueprint.ops, lim, ground);
      track("review", d2, d2.blueprint.critique);
      if (!problem(r2)) { d = d2; r = r2; }
    } catch {}
  }

  // Look at a render of the design and fix the biggest problems before anything is placed.
  for (let i = 0; i < (opts.review ?? config.reviewRounds); i++) {
    opts.onStep?.("review");
    try {
      const d2 = await improve(want, d.blueprint, "", renderPNG(r.blocks, 600, { cutaway: true }), lim, terrain, call);
      const r2 = runOps(d2.blueprint.ops, lim, ground);
      track("review", d2, d2.blueprint.critique);
      if (problem(r2)) break; // keep the version that works
      d = d2; r = r2;
    } catch { break; } // a failed review never blocks the build
  }
  return { blueprint: d.blueprint, ops: r, steps };
}

/**
 * A revision of an existing design following a note, through the same tiers: fast revises on the improve model;
 * detailed revises on the detailed model and re-furnishes; masterpiece adds the review pass.
 */
export async function reviseBuild(want: string, prev: Blueprint, note: string, opts: DesignOptions = {}): Promise<Result> {
  const lim = opts.limits ?? LIMITS, terrain = opts.terrain ?? "", ground = opts.ground ?? FLAT, tier = opts.tier ?? "fast";
  const steps: Result["steps"] = [];
  const track = (kind: Result["steps"][number]["kind"], d: Design, n?: string) =>
    steps.push({ kind, model: d.model, ms: d.ms, cost: costUSD(d.model, d.usage), input: d.usage.input, output: d.usage.output, note: n });
  const before = runOps(prev.ops, lim, ground);
  const image = before.blocks.length < 300_000 ? renderPNG(before.blocks, 600, { cutaway: true }) : undefined;
  const ask = tier === "fast" ? improve : improveDetailed;
  const call = callFor(opts, tier);
  let d = await ask(want, prev, note, image, lim, terrain, call);
  let r = runOps(d.blueprint.ops, lim, ground);
  track("review", d, note);
  const p = problem(r);
  if (p) {
    try {
      const d2 = await ask(want, prev, `${note} ${p}`.trim(), image, lim, terrain, call);
      const r2 = runOps(d2.blueprint.ops, lim, ground);
      track("retry", d2, p);
      if (!problem(r2) || r2.blocks.length > r.blocks.length) { d = d2; r = r2; }
    } catch (e) { if (!(e instanceof DesignError && e.code === "budget")) throw e; }
  }
  if (tier !== "fast") {
    opts.onStep?.("furnish");
    try {
      const f = await furnish(want, d.blueprint, interiorFloors(r.grid), renderPNG(r.blocks, 600, { cutaway: true }), lim, call);
      const merged = { ...d.blueprint, ops: [...d.blueprint.ops, ...f.blueprint.ops] } as Blueprint;
      const r2 = runOps(merged.ops, lim, ground);
      track("furnish", f);
      if (!problem(r2)) { d = { ...d, blueprint: merged }; r = r2; }
    } catch {}
  }
  if (tier === "masterpiece") {
    opts.onStep?.("review");
    try {
      const d2 = await review(want, d.blueprint, renderPNG(r.blocks, 600, { cutaway: true }), lim, terrain, call);
      const r2 = runOps(d2.blueprint.ops, lim, ground);
      track("review", d2, d2.blueprint.critique);
      if (!problem(r2)) { d = d2; r = r2; }
    } catch {}
  }
  return { blueprint: d.blueprint, ops: r, steps };
}
