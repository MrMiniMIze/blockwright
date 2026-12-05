// Live test: build one of the mockup presets in the saved zone, verify it, optionally undo.
//   npm run preset -- lighthouse [--undo] [--seconds 20] [--mode blocks|layers|boxes]
import { Console } from "../src/console.js";
import { findPreset } from "../src/presets.js";
import { place } from "../src/placer.js";
import { loadZone, loadZoneChunks } from "../src/world.js";
import { makeSite, restore } from "../src/site.js";
import { bounds, finish, Grid } from "../src/blueprint.js";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const preset = findPreset(process.argv[2] ?? "lighthouse");
if (!preset) throw new Error("Unknown preset");
const zone = loadZone();
if (!zone) throw new Error("No zone yet. Run `npm run zone` first.");

const c = await Console.open({ start: true });
c.holdOpen();
await loadZoneChunks(c, zone);

const blocks = preset.gen();
console.log(`${preset.name}: ${blocks.length} blocks`);
const site = makeSite(zone.origin, 0, bounds(blocks));
const r = await place(c, site, finish(Grid.fromBlocks(blocks)), {
  seconds: Number(arg("seconds") ?? 20),
  mode: arg("mode") as "blocks" | "layers" | "boxes" | undefined,
  onProgress: (f, l, n) => process.stdout.write(`\r  layer ${l}/${n}  ${(f * 100).toFixed(0)}%   `),
});
console.log(`\n  ${r.commands} commands in ${r.seconds.toFixed(1)}s, snapshot ${r.snapshot ? "ok" : "FAILED"}, spot check ${r.check.passed}/${r.check.checked}`);
if (r.errors.length) console.log("  errors:\n   " + r.errors.slice(0, 8).join("\n   "));

if (process.argv.includes("--undo")) {
  const ok = await restore(c, site);
  const o = zone.origin;
  const gone = await c.ask(`execute if block ${o.x} ${o.y + 2} ${o.z} minecraft:air`, /Test (passed|failed)/);
  const ground = await c.ask(`execute if block ${o.x + 9} ${o.y} ${o.z + 9} minecraft:grass_block`, /Test (passed|failed)/);
  console.log(`  undo ${ok ? "ok" : "FAILED"}; zone empty again: ${gone?.[1]}; grass pad intact: ${ground?.[1]}`);
}
c.close();
process.exit(0);
