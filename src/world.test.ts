// Console, world and placer tests against a fake server, so they run without exaroton.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeZone, snapshot, prepareZone } from "./world.js";
import { place } from "./placer.js";
import { makeSite } from "./site.js";
import { AIR, bounds, finish, Grid, type Block } from "./blueprint.js";
import { fakeConsole, healthy } from "./testing.js";

const volume = (cmd: string) => {
  const n = cmd.split(" ").slice(1, 7).map(Number);
  return (Math.abs(n[3] - n[0]) + 1) * (Math.abs(n[4] - n[1]) + 1) * (Math.abs(n[5] - n[2]) + 1);
};

const zone = makeZone({ x: 56, y: 89, z: -88 });

test("ask() takes a reply that arrives before the command's echo", async () => {
  const { c, line } = fakeConsole();
  (c as any).server.executeCommand = async (cmd: string) => {
    // exaroton sometimes delivers the echo after the reply.
    setImmediate(() => { line("[05:00:00] [Server thread/INFO]: Successfully cloned 961 block(s)"); line(cmd); });
  };
  const m = await c.ask("clone 0 0 0 1 1 1 5 5 5", /Successfully cloned|position is not loaded/, 1000);
  assert.equal(m?.[0], "Successfully cloned");
});

test("ask() times out with null", async () => {
  const { c } = fakeConsole();
  assert.equal(await c.ask("say hi", /never/, 100), null);
});

test("snapshot covers the whole zone column in slabs under the 32768-block edit limit", async () => {
  const { c, sent } = fakeConsole(healthy);
  assert.equal(await snapshot(c, zone), true);
  assert.ok(sent.length > 1);
  let nextY = zone.origin.y + 1;
  for (const cmd of sent) {
    assert.ok(volume(cmd) <= 32768, `${cmd} is ${volume(cmd)} blocks`);
    const [, y1, , , y2] = cmd.split(" ").slice(1, 7).map(Number);
    assert.equal(y1, nextY, "slabs are contiguous");
    nextY = y2 + 1;
  }
  assert.equal(nextY, zone.origin.y + zone.height + 1, "reaches the top of the zone");
});

test("prepareZone's wider fills (with margin) also stay under the edit limit", async () => {
  const { c, sent } = fakeConsole(healthy);
  await prepareZone(c, zone);
  for (const cmd of sent) assert.ok(volume(cmd) <= 32768, `${cmd} is ${volume(cmd)} blocks`);
});

test("snapshot reports failure when a slab isn't cloned", async () => {
  const { c } = fakeConsole((cmd) => cmd.includes(` ${zone.origin.y + 1} `) ? "That position is not loaded" : healthy(cmd));
  assert.equal(await snapshot(c, zone), false);
});

const build = (blocks: Block[]) => finish(Grid.fromBlocks(blocks));
const siteFor = (blocks: Block[]) => makeSite(zone.origin, 0, bounds(blocks));

test("place() leaves the site untouched when the snapshot fails", async () => {
  const blocks: Block[] = [{ x: 0, y: 1, z: 0, t: "stone" }];
  const { c, sent } = fakeConsole((cmd) => cmd.startsWith("clone") ? "That position is not loaded" : healthy(cmd));
  const r = await place(c, siteFor(blocks), build(blocks), { seconds: 1 });
  assert.ok(r.aborted);
  assert.equal(r.commands, 0);
  assert.ok(!sent.some((cmd) => /^(fill|setblock)/.test(cmd)), "nothing was cleared or placed");
});

for (const mode of ["blocks", "layers", "boxes"] as const) {
  test(`place() in ${mode} mode: snapshot, carve, supports, build bottom-up, spot-check; nothing else touched`, async () => {
    const { c, sent } = fakeConsole(healthy);
    const blocks: Block[] = [
      { x: 0, y: 2, z: 0, t: "plank" }, { x: 0, y: 1, z: 0, t: "stone" }, { x: 1, y: 1, z: 0, t: "stone" },
    ];
    const b = build(blocks);
    b.grid.set(1, 2, 0, AIR); // a carved cell
    const supports = [{ x1: 0, y1: -1, z1: 0, x2: 1, y2: 0, z2: 0, t: "cobble" as const, onlyAir: true }];
    const r = await place(c, siteFor(blocks), { ...b, supports }, { mode, seconds: 0.1 });
    assert.equal(r.snapshot, true);
    assert.equal(r.commands, (mode === "blocks" ? 3 : 2) + 2);
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.check, { passed: 3, checked: 3 });

    const kind = (cmd: string) =>
      /^execute if block/.test(cmd) ? "check"
      : /^clone/.test(cmd) ? "clone"
      : /replace minecraft:air$/.test(cmd) ? "support"
      : / minecraft:air$/.test(cmd) ? "carve"
      : /^(fill|setblock)/.test(cmd) ? "build" : "other";
    const phases = sent.map(kind).filter((k) => k !== "other");
    assert.deepEqual(phases.filter((k, i, a) => k !== a[i - 1]), ["clone", "carve", "support", "build", "check"]);
    assert.ok(!sent.some((cmd) => /grass_block|minecraft:dirt/.test(cmd)), "no flattening or foundation");
    const ys = sent.filter((cmd) => kind(cmd) === "build").map((cmd) => +cmd.split(" ")[2]);
    assert.deepEqual(ys, [...ys].sort((a, b) => a - b), "bottom layer first");
  });
}
