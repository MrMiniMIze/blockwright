// Live check: place every block id (with states) far from spawn, read each back, and test that two-block
// pieces (doors, beds) survive whichever half lands first. Cleans up after itself.
//   EXAROTON_SERVER_ID=<id> npx tsx scripts/check-blocks.ts
import { Console } from "../src/console.js";
import { BLOCK_IDS, blockString, encodeState, kindOf, mcId } from "../src/blocks.js";

const X = 3000, Y = 65, Z = 3000; // flat world: grass at y=64
const c = await Console.open({ start: true });
c.holdOpen();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
await c.ask(`forceload add ${X - 8} ${Z - 8} ${X + 2 * BLOCK_IDS.length + 8} ${Z + 24}`, /force loaded|forceloaded|No chunks/);
await sleep(3000);

// Every block on a grass base so plants, pots, carpets and torches have support.
const base = (x: number, z: number) => `setblock ${x} ${Y - 1} ${z} minecraft:grass_block`;
const placed: { id: string; x: number; z: number; cmd: string }[] = [];
for (const [i, id] of BLOCK_IDS.entries()) {
  if (kindOf(id) === "door" || kindOf(id) === "bed") continue; // tested below as pairs
  const x = X + i * 2;
  const s = encodeState({ facing: 3, half: kindOf(id) === "slab" ? 0 : 0, hanging: false });
  const cmd = `setblock ${x} ${Y} ${Z} ${blockString(id, s, 0)}`;
  placed.push({ id, x, z: Z, cmd });
}
for (const p of placed) { await c.send(base(p.x, p.z)); await c.send(p.cmd); await sleep(70); }
await sleep(2000);

let bad = 0;
for (const p of placed) {
  const plain = mcId(p.id as never).replace(/\[.*$/, "");
  const m = await c.ask(`execute if block ${p.x} ${Y} ${p.z} ${plain}`, /Test (passed|failed)|not loaded|Unknown block|Incorrect/, 4000);
  if (m?.[1] !== "passed") { bad++; console.log(`  FAIL ${p.id}: ${m?.[0] ?? "no answer"}  (${p.cmd})`); }
}
console.log(`single blocks: ${placed.length - bad}/${placed.length} placed`);

// Two-block pieces in both orders: [first, second] halves.
const pairs: { name: string; cells: [string, number, number, number][] }[] = [];
for (const id of BLOCK_IDS.filter((b) => kindOf(b) === "door" || kindOf(b) === "bed")) {
  for (const order of ["lower-first", "upper-first"]) {
    const z = Z + 6 + pairs.length * 3;
    const door = kindOf(id) === "door";
    const a: [string, number, number, number] = [blockString(id, encodeState({ facing: 0, half: 0 }), 0), X, Y, z];
    const b: [string, number, number, number] = door
      ? [blockString(id, encodeState({ facing: 0, half: 1 }), 0), X, Y + 1, z]
      : [blockString(id, encodeState({ facing: 0, half: 1 }), 0), X, Y, z + 1];
    pairs.push({ name: `${id} ${order}`, cells: order === "lower-first" ? [a, b] : [b, a] });
  }
}
for (const p of pairs) {
  for (const [, x, , z] of p.cells) await c.send(base(x, z));
  for (const [blk, x, y, z] of p.cells) await c.send(`setblock ${x} ${y} ${z} ${blk}`);
  await sleep(150);
}
await sleep(2000);
let pairBad = 0;
for (const p of pairs) {
  const results = [];
  for (const [blk, x, y, z] of p.cells) {
    const m = await c.ask(`execute if block ${x} ${y} ${z} ${blk.replace(/\[.*$/, "")}`, /Test (passed|failed)/, 4000);
    results.push(m?.[1]);
  }
  if (results.some((r) => r !== "passed")) { pairBad++; console.log(`  FAIL ${p.name}: ${results.join(",")}`); }
}
console.log(`two-block pieces: ${pairs.length - pairBad}/${pairs.length} survived`);

// Clean up.
await c.send(`fill ${X - 2} ${Y - 1} ${Z - 2} ${X + 2 * BLOCK_IDS.length + 2} ${Y + 3} ${Z + 6 + pairs.length * 3 + 2} minecraft:air`);
await c.send(`forceload remove ${X - 8} ${Z - 8} ${X + 2 * BLOCK_IDS.length + 8} ${Z + 24}`);
await sleep(1000);
c.close();
process.exit(bad + pairBad ? 1 : 0);
