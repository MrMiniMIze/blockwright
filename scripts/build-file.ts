// Live test: place a saved design (a bench .json entry or builds.jsonl line) with the default pacing.
//   npm run build-file -- data/bench/v3-low.json 2 [--undo]
import { readFileSync } from "node:fs";
import { Console } from "../src/console.js";
import { runOps } from "../src/blueprint.js";
import { place } from "../src/placer.js";
import { loadZone, loadZoneChunks } from "../src/world.js";
import { makeSite, restore } from "../src/site.js";
import { bounds } from "../src/blueprint.js";

const [file, idx = "0"] = process.argv.slice(2);
const raw = readFileSync(file, "utf8").trim();
const items = file.endsWith(".jsonl") ? raw.split("\n").map((l) => JSON.parse(l)) : JSON.parse(raw);
const item = items[+idx];
const ops = runOps(item.blueprint.ops);
const blocks = ops.blocks;
const zone = loadZone()!;
const c = await Console.open({ start: true });
c.holdOpen();
await loadZoneChunks(c, zone);
console.log(`${item.blueprint.name}: ${blocks.length} blocks`);
let last = Date.now();
const site = makeSite(zone.origin, 0, bounds(blocks));
const r = await place(c, site, ops, { onProgress: (f, l, n) => { if (Date.now() - last > 10000) { last = Date.now(); console.log(`  layer ${l}/${n} ${(f * 100).toFixed(0)}%`); } } });
console.log(`  ${r.commands} commands in ${r.seconds.toFixed(1)}s (${(r.commands / r.seconds).toFixed(0)}/s), ${r.errors.length} errors, spot check ${r.check.passed}/${r.check.checked}`);
if (r.errors.length) console.log("  " + r.errors.slice(0, 5).join("\n  "));
if (process.argv.includes("--undo")) console.log("  undo", await restore(c, site) ? "ok" : "FAILED");
c.close();
process.exit(0);
