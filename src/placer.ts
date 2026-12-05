// Places a build on a site: snapshot for undo, carve rooms out of the terrain, supports, then the build, paced.
// Terrain the build doesn't touch is left alone.
import type { Console } from "./console.js";
import { ERROR_LINE } from "./console.js";
import { AIR, placementOrder, type Block, type Grid } from "./blueprint.js";
import { boxCommand, gridBoxes, gridLayers, toWorld, type Box } from "./commands.js";
import { mcId } from "./blocks.js";
import { config } from "./config.js";
import { forceload, snapshot, type Site } from "./site.js";
import { runAsFunctions, volume } from "./datapack.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * blocks: one /setblock per visible block, bottom-up (slowest; the classic timelapse).
 * layers: each layer as /fill rectangles, bottom-up (~10x fewer commands, still rises layer by layer).
 * boxes:  3D /fill boxes, so a whole wall is one command (fast).
 * datapack: the same boxes, uploaded as datapack functions and run a few million blocks at a time (huge builds).
 */
export type Mode = "blocks" | "layers" | "boxes" | "datapack";

export interface PlaceOptions {
  mode?: Mode;
  seconds?: number; // target duration; 0 = as fast as the server takes commands
  onProgress?: (fraction: number, step: number, steps: number) => void;
  onPhase?: (phase: "snapshot" | "placing") => void;
  cancelled?: () => boolean;
}

export interface PlaceResult {
  commands: number;
  errors: string[];
  seconds: number;
  snapshot: boolean;
  check: { passed: number; checked: number };
  cancelled: boolean;
  aborted?: string; // set when nothing was placed because it wasn't safe to start
}

export interface Build { blocks: Block[]; grid: Grid; supports?: Box[] }

const solid = (c: number) => c !== AIR;

/**
 * Commands grouped into steps, in placement order: carving (top down, so nothing falls into the gap),
 * supports, then the build bottom-up in the chosen mode. The groups never overlap, so it doesn't matter that
 * exaroton may run commands slightly out of order.
 */
export function plan(build: Build, site: Site, mode: Mode): string[][] {
  const at = { origin: site.origin, rot: site.rot };
  const carve = gridBoxes(build.grid, (c) => c === AIR).reverse().map((b) => boxCommand(b, at));
  const supports = (build.supports ?? []).map((b) => boxCommand(b, at));
  const prep = [carve, supports].filter((step) => step.length);
  const one = (b: Block): Box => ({ x1: b.x, y1: b.y, z1: b.z, x2: b.x, y2: b.y, z2: b.z, t: b.t, s: b.s });
  if (mode === "blocks") {
    const byY = Map.groupBy(placementOrder(build.blocks), (b) => b.y);
    return [...prep, ...[...byY.values()].map((layer) => layer.map((b) => boxCommand(one(b), at)))];
  }
  if (mode === "layers") return [...prep, ...gridLayers(build.grid, solid).map((layer) => layer.map((r) => boxCommand(r, at)))];
  // boxes and datapack
  return [...prep, ...[...Map.groupBy(gridBoxes(build.grid, solid), (b) => b.y1).values()].map((step) => step.map((b) => boxCommand(b, at)))];
}

export async function place(c: Console, site: Site, build: Build, opts: PlaceOptions = {}): Promise<PlaceResult> {
  const mode = opts.mode ?? config.placing.mode;
  const steps = plan(build, site, mode);
  const total = steps.reduce((s, l) => s + l.length, 0);
  // Spend ~80% of the time on commands and ~20% pausing between layers, so each layer lands as a beat.
  const target = (opts.seconds ?? config.placing.seconds) * 1000;
  const perCmd = Math.max(config.placing.minDelayMs, Math.min(400, (target * 0.8) / Math.max(1, total)));
  const perStep = Math.min(1500, (target * 0.2) / Math.max(1, steps.length));

  const errors: string[] = [];
  const onLine = (line: string) => { if (ERROR_LINE.test(line) && errors.length < 50) errors.push(line); };
  const start = Date.now();
  const none = { passed: 0, checked: 0 };

  await forceload(c, site.box, true);
  // Without a snapshot there's no undo, so never clear the site.
  opts.onPhase?.("snapshot");
  const saved = (await snapshot(c, site)) || (await snapshot(c, site));
  if (!saved) {
    return { commands: 0, errors, seconds: 0, snapshot: false, check: none, cancelled: false, aborted: "the undo snapshot failed, so I left the site untouched." };
  }
  opts.onPhase?.("placing");
  let sent = 0, cancelled = false;
  if (mode === "datapack") {
    sent = await runAsFunctions(c, steps.flat(), { onProgress: (f) => opts.onProgress?.(f, 1, 1), cancelled: opts.cancelled });
    cancelled = sent < total;
    await sleep(6000); // the reload's output used up the console budget; let it recover for the checks
    const check = cancelled ? none : await verify(c, site, build.blocks);
    await forceload(c, site.box, false);
    return { commands: sent, errors, seconds: (Date.now() - start) / 1000, snapshot: saved, check, cancelled };
  }
  c.onAnyLine(onLine);
  try {
    for (let i = 0; i < steps.length && !cancelled; i++) {
      for (const cmd of steps[i]) {
        if (opts.cancelled?.()) { cancelled = true; break; }
        await c.send(cmd);
        sent++;
        // exaroton doesn't throttle commands, but the server fills at a finite speed: give big fills
        // ~1.5 microseconds per block so a fast build doesn't lag the server.
        await sleep(Math.max(perCmd, volume(cmd) * 0.0015));
      }
      opts.onProgress?.(sent / total, i + 1, steps.length);
      await sleep(perStep);
    }
    await sleep(1500); // let the last replies arrive
  } finally {
    c.offAnyLine(onLine);
  }

  // A fast build spends the console's output budget (~25 lines/s); let it recover so the checks are heard.
  const rate = sent / Math.max(1, (Date.now() - start) / 1000);
  if (!cancelled && rate > 20) await sleep(6000);
  const check = cancelled ? none : await verify(c, site, build.blocks);
  await forceload(c, site.box, false);
  return { commands: sent, errors, seconds: (Date.now() - start) / 1000, snapshot: saved, check, cancelled };
}

/** Spot-check up to `n` placed blocks with `execute if block`. Unanswered checks (dropped lines) don't count. */
export async function verify(c: Console, site: Site, blocks: Block[], n = 10) {
  const sample = [...blocks].sort(() => Math.random() - 0.5).slice(0, n);
  let passed = 0, checked = 0;
  for (const b of sample) {
    const id = mcId(b.t).replace(/\[.*$/, ""); // block states don't matter for the check
    const [x, y, z] = toWorld(site, b.x, b.y, b.z);
    const m = await c.ask(`execute if block ${x} ${y} ${z} ${id}`, /Test (passed|failed)|not loaded/, 3000);
    if (m) checked++;
    if (m?.[1] === "passed") passed++;
  }
  return { passed, checked };
}
