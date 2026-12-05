// Drop every forceloaded chunk, then forceload only the build zone and its undo vault.
import { Console } from "../src/console.js";
import { loadZone, loadZoneChunks } from "../src/world.js";
const zone = loadZone()!;
const c = await Console.open({ start: true });
await c.ask("forceload remove all", /Unmarked|No force loaded|removed/i);
await loadZoneChunks(c, zone);
const m = await c.ask("forceload query", /force loaded chunks|No force loaded/);
console.log(m?.input?.replace(/^.*INFO\]: /, "").slice(0, 200));
c.close(); process.exit(0);
