// Pick and prepare the build zone.
//   npm run zone                 scan around spawn, pick the flattest spot, flatten it, save data/zone.json
//   npm run zone -- 120 -40      use this x z as the center instead
//   npm run zone -- --scan-only  just print the candidates
import { Console } from "../src/console.js";
import { spawnPos, groundY, makeZone, saveZone, loadZoneChunks, prepareZone } from "../src/world.js";

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const scanOnly = process.argv.includes("--scan-only");
const c = await Console.open({ start: true });
c.holdOpen();

async function survey(cx: number, cz: number) {
  const ys: number[] = [];
  for (const dx of [-12, 0, 12]) for (const dz of [-12, 0, 12]) {
    const y = await groundY(c, cx + dx, cz + dz);
    if (y !== null) ys.push(y);
  }
  if (!ys.length) throw new Error(`Couldn't read the ground around ${cx} ${cz}`);
  const median = [...ys].sort((a, b) => a - b)[ys.length >> 1];
  return { cx, cz, ys, median, spread: Math.max(...ys) - Math.min(...ys) };
}

let center: { cx: number; cz: number; median: number };
if (args.length === 2) {
  center = await survey(+args[0], +args[1]);
} else {
  const spawn = await spawnPos(c);
  if (!spawn) throw new Error("Could not read world spawn");
  console.log("spawn", spawn);
  const cands = [];
  // Ring around spawn, far enough that builds don't land on players arriving at spawn.
  for (const [dx, dz] of [[48, 0], [-48, 0], [0, 48], [0, -48], [40, 40], [-40, 40], [40, -40], [-40, -40]]) {
    const s = await survey(spawn.x + dx, spawn.z + dz).catch(() => null);
    if (!s) continue;
    console.log(`  (${s.cx}, ${s.cz})  ground ${s.ys.join(",")}  spread ${s.spread}`);
    cands.push(s);
  }
  // Flat and not underwater-low (sea level is 63).
  cands.sort((a, b) => a.spread - b.spread || Math.abs(a.median - 70) - Math.abs(b.median - 70));
  center = cands.find((s) => s.median >= 63) ?? cands[0];
}

await c.send("forceload remove all");
const zone = makeZone({ x: center.cx, y: center.median, z: center.cz });
console.log("zone", zone);
if (!scanOnly) {
  await loadZoneChunks(c, zone);
  await prepareZone(c, zone);
  saveZone(zone);
  console.log("prepared + saved data/zone.json");
}
c.close();
process.exit(0);
