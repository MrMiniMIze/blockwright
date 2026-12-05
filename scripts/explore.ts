// Scratch: print how the console answers the commands we rely on.
import { Console } from "../src/console.js";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const c = await Console.open({ start: true, log: (l) => console.log("  │", l) });
c.holdOpen();
for (const cmd of process.argv.slice(2)) { console.log(">", cmd); await c.send(cmd); await sleep(1200); }
await sleep(1500);
c.close(); process.exit(0);
