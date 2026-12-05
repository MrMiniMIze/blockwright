// Try the designer without a server: npm run design -- "a ramen shop"
import { design, costUSD } from "../src/designer.js";
import { runOps, bounds, materials } from "../src/blueprint.js";
import { mkdirSync, writeFileSync } from "node:fs";

const want = process.argv.slice(2).join(" ") || "a lighthouse on the cliff";
const d = await design(want);
const r = runOps(d.blueprint.ops);
const b = bounds(r.blocks);
console.log(`${d.model}: "${d.blueprint.name}" in ${(d.ms / 1000).toFixed(1)}s, ${d.usage.input}+${d.usage.output} tokens, $${costUSD(d.model, d.usage).toFixed(4)}`);
console.log(`  brief: ${d.blueprint.brief}`);
console.log(`  ${d.blueprint.ops.length} ops -> ${r.blocks.length} blocks, ${b.width}x${b.depth}x${b.top}; unknown ${r.unknown}, out of bounds ${r.skipped}, clipped ${r.clipped}`);
console.log(`  materials: ${materials(r.blocks).map(([t, n]) => `${t} ${n}`).join(", ")}`);
mkdirSync("data/designs", { recursive: true });
const file = `data/designs/${want.replace(/\W+/g, "-").slice(0, 40)}.json`;
writeFileSync(file, JSON.stringify({ want, ...d }, null, 2));
console.log(`  saved ${file}`);
