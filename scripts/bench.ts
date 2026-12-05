// Design a fixed set of prompts and tile the results into one image to compare prompt/model changes.
//   npm run bench -- <tag>      writes data/bench/<tag>.png and data/bench/<tag>.json
//   BENCH_MODEL=gpt-6-sol       the model every pass runs on (default: the studio's default model)
//   BENCH_TIER=fast|detailed|masterpiece, BENCH_SET=<name below>
//   BENCH_REVISE=1              also revise each design once, to measure revision cost
// Runs without a budget, so costs are what the calls really take (they set the prices: src/pricing.ts).
import { mkdirSync, writeFileSync } from "node:fs";
import { limitsFor } from "../src/blueprint.js";
import { Budget } from "../src/budget.js";
import { parseRequest } from "../src/chat.js";
import { designBuild, reviseBuild, type Result } from "../src/pipeline.js";
import { renderSheet } from "../src/render.js";
import { config } from "../src/config.js";

const DEFAULT = ["a lighthouse on the cliff", "a cozy ramen shop", "a medieval castle", "a treehouse with a rope bridge", "my dog but 30 blocks tall", "a japanese pagoda"];
const SETS: Record<string, string[]> = {
  // README Day 4: the three headline builds must look right. Castle twice since it varies the most.
  landmarks: ["a medieval castle", "a castle on the hill", "a lighthouse on the cliff", "a cozy cottage", "a cozy ramen shop", "a japanese pagoda"],
  // Interiors: buildings people walk into, so the cutaway sheet shows how well they're furnished.
  interiors: ["a cozy tavern", "a medieval castle", "a two-story family house", "a wizard tower", "a cozy ramen shop", "a library"],
  castles: ["a medieval castle", "a castle on the hill", "a fairytale castle", "a stone fortress", "a medieval castle", "a castle on the hill"],
  creatures: ["my dog but 30 blocks tall", "a giant rubber duck", "a sitting cat statue", "a dragon guarding a tower", "a cow", "a snowman"],
  // Pricing: the default six plus one large build, to find each model's worst call.
  pricing: [...DEFAULT, "a 100 by 100 castle with interiors"],
};
const PROMPTS = SETS[process.env.BENCH_SET ?? ""] ?? DEFAULT;
const model = process.env.BENCH_MODEL ?? config.studio.defaultModel;
const tier = (process.env.BENCH_TIER ?? "fast") as "fast" | "detailed" | "masterpiece";
const tag = process.argv[2] ?? "run";
// Sized like the studio does it, so "a 100 by 100 castle" gets a 100-wide area.
const opts = (want: string) => { const req = parseRequest(want); return { model, tier, budget: Budget.unlimited(), limits: limitsFor(req.r, req.h) }; };

const results = await Promise.all(PROMPTS.map(async (want) => {
  try {
    const t0 = Date.now();
    const res = await designBuild(parseRequest(want).want, opts(want));
    const steps: Result["steps"] = [...res.steps];
    if (process.env.BENCH_REVISE === "1") {
      const rev = await reviseBuild(parseRequest(want).want, res.blueprint, "make it taller and add more detail", opts(want));
      steps.push(...rev.steps.map((s) => ({ ...s, note: `revision: ${s.note ?? ""}` })));
    }
    const d = { model, blueprint: res.blueprint, ms: Date.now() - t0, cost: steps.reduce((s, x) => s + x.cost, 0), steps };
    return { want, d, r: res.ops };
  } catch (e) { return { want, error: String(e) }; }
}));
mkdirSync("data/bench", { recursive: true });
writeFileSync(`data/bench/${tag}.png`, renderSheet(results.map((x) => ("r" in x && x.r ? x.r.blocks : []))));
writeFileSync(`data/bench/${tag}-cut.png`, renderSheet(results.map((x) => ("r" in x && x.r ? x.r.blocks : [])), 360, 3, { cutaway: true }));
writeFileSync(`data/bench/${tag}.json`, JSON.stringify(results.map((x) => ("d" in x ? { want: x.want, ...x.d } : x)), null, 1));
let total = 0, worst = 0;
for (const x of results) {
  if (!("d" in x) || !x.d) { console.log(`${x.want.padEnd(32)} ERROR ${"error" in x ? x.error : ""}`); continue; }
  const c = x.d.cost; total += c;
  console.log(`${x.want.padEnd(32)} ${String(x.r.blocks.length).padStart(5)} blocks  ${String(x.d.blueprint.ops.length).padStart(3)} ops  ${(x.d.ms / 1000).toFixed(0).padStart(3)}s  $${c.toFixed(4)}  clipped ${x.r.clipped}  "${x.d.blueprint.name}"`);
  for (const s of x.d.steps) {
    worst = Math.max(worst, s.cost);
    console.log(`    ${s.kind.padEnd(8)} ${String(s.input).padStart(6)} in ${String(s.output).padStart(6)} out  $${s.cost.toFixed(4)}  ${(s.ms / 1000).toFixed(0)}s${s.note?.startsWith("revision") ? "  (revision)" : ""}`);
  }
}
console.log(`tier=${tier} model=${model} effort=${config.reasoningEffort} review=${config.reviewRounds}  total $${total.toFixed(3)}`);
console.log(`worst call $${worst.toFixed(4)}`);
