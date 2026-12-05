// Is the zone empty (just the grass pad)? Checks a grid of points with `execute if block`.
import { Console } from "../src/console.js";
import { loadZone, loadZoneChunks } from "../src/world.js";
const zone = loadZone()!;
const c = await Console.open({ start: true });
await loadZoneChunks(c, zone);
const o = zone.origin;
let notAir = 0, notGrass = 0, n = 0;
for (let dx = -15; dx <= 15; dx += 5) for (let dz = -15; dz <= 15; dz += 5) {
  for (const dy of [1, 2, 4, 8]) {
    const m = await c.ask(`execute if block ${o.x + dx} ${o.y + dy} ${o.z + dz} minecraft:air`, /Test (passed|failed)/);
    if (m?.[1] !== "passed") notAir++;
    n++;
  }
  const g = await c.ask(`execute if block ${o.x + dx} ${o.y} ${o.z + dz} minecraft:grass_block`, /Test (passed|failed)/);
  if (g?.[1] !== "passed") notGrass++;
}
console.log(`checked ${n} points above ground: ${notAir} not air; ground points not grass: ${notGrass}`);
c.close(); process.exit(0);
