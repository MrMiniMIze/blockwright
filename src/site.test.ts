// Build requests, fills, turning, and picking a site in a fake world.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRequest } from "./chat.js";
import { AIR, Grid, runOps, limitsFor, type Block } from "./blueprint.js";
import { BLOCK_IDS } from "./blocks.js";
import { gridBoxes, gridLayers, turn, MAX_FILL, type Box } from "./commands.js";
import { makeSite, pieces, planArea, raycast, rotFor, type Footprint } from "./site.js";
import { describeTerrain, fitToTerrain, groundOf } from "./terrain.js";
import { PRESETS } from "./presets.js";
import { fakeConsole, fakeWorld } from "./testing.js";

test("parseRequest: sizes", () => {
  assert.deepEqual([parseRequest("a castle").r, parseRequest("a castle").h], [15, 45]);
  const arena = parseRequest("a 500 by 500 area for gladiators");
  assert.equal(arena.r, 250);
  assert.equal(arena.h, 120, "big areas get more headroom");
  assert.deepEqual([parseRequest("a 64x64x30 castle").r, parseRequest("a 64x64x30 castle").h], [32, 30]);
  assert.equal(parseRequest("a huge dragon").r, 48);
  assert.equal(parseRequest("a small hut").r, 8);
  assert.equal(parseRequest("a tower 80 blocks tall").h, 80);
  assert.equal(parseRequest("a 9000 by 9000 city").r, 256, "capped");
  assert.equal(parseRequest("a tall tower").r, 15, "tall doesn't widen it");
});

test("parseRequest: quality tiers", () => {
  assert.equal(parseRequest("a castle").tier, "fast");
  assert.deepEqual([parseRequest("detailed a cozy tavern").tier, parseRequest("detailed a cozy tavern").want], ["detailed", "a cozy tavern"]);
  assert.equal(parseRequest("masterpiece: a 64x64 castle").tier, "masterpiece");
  assert.equal(parseRequest("masterpiece: a 64x64 castle").r, 32);
  assert.equal(parseRequest("hero a dragon").tier, "masterpiece");
});

test("parseRequest: coordinates and water", () => {
  const r = parseRequest("a tower at 100 70 -200");
  assert.deepEqual(r.at, { x: 100, y: 70, z: -200 });
  assert.equal(r.want, "a tower");
  assert.deepEqual(parseRequest("a hut at -5 12").at, { x: -5, z: 12 });
  assert.equal(parseRequest("a pirate ship").onWater, true);
  assert.equal(parseRequest("a house next to the water").onWater, false);
  assert.equal(parseRequest("a hut on the lake").onWater, true);
});

/** Expand boxes back into cells; fails on overlap or oversize. */
function cover(boxes: Box[]) {
  const out = new Map<string, string>();
  for (const b of boxes) {
    assert.ok((b.x2 - b.x1 + 1) * (b.y2 - b.y1 + 1) * (b.z2 - b.z1 + 1) <= MAX_FILL, "box too big for /fill");
    for (let x = b.x1; x <= b.x2; x++) for (let y = b.y1; y <= b.y2; y++) for (let z = b.z1; z <= b.z2; z++) {
      const k = `${x},${y},${z}`;
      assert.ok(!out.has(k), `overlap at ${k}`);
      out.set(k, b.t);
    }
  }
  return out;
}

function cells(g: Grid) {
  const out = new Map<string, string>();
  for (let y = 1; y <= g.h; y++) for (let z = -g.r; z <= g.r; z++) for (let x = -g.r; x <= g.r; x++) {
    const c = g.get(x, y, z);
    if (c) out.set(`${x},${y},${z}`, BLOCK_IDS[c - 1]);
  }
  return out;
}

test("gridLayers and gridBoxes place exactly the grid (presets and random grids)", () => {
  const grids = PRESETS.map((p) => Grid.fromBlocks(p.gen()));
  for (let seed = 0; seed < 20; seed++) {
    const blocks: Block[] = [];
    for (let x = -5; x <= 5; x++) for (let y = 1; y <= 6; y++) for (let z = -5; z <= 5; z++)
      if (Math.sin(seed * 999 + x * 31 + y * 7 + z * 17) > -0.2) blocks.push({ x, y, z, t: BLOCK_IDS[(x * z + y + seed) & 1] });
    grids.push(Grid.fromBlocks(blocks));
  }
  for (const g of grids) {
    const want = cells(g);
    assert.deepEqual(cover(gridLayers(g).flat()), want);
    const boxes = gridBoxes(g);
    assert.deepEqual(cover(boxes), want);
    assert.ok(boxes.length <= gridLayers(g).flat().length);
  }
});

test("gridBoxes: a huge solid build is a handful of fills, each under the limit", () => {
  const r = runOps([
    { op: "box", from: [-250, 1, -250], to: [250, 3, 250], block: "stone" },
    { op: "cylinder", center: [0, 4, 0], radius: 200, height: 20, block: "sand", hollow: true },
  ], limitsFor(250, 120));
  const boxes = gridBoxes(r.grid);
  const floor = boxes.filter((b) => b.t === "stone");
  assert.ok(floor.length <= 30, `${floor.length} fills for the floor`);
  assert.equal(floor.reduce((s, b) => s + (b.x2 - b.x1 + 1) * (b.y2 - b.y1 + 1) * (b.z2 - b.z1 + 1), 0), 501 * 501 * 3);
  assert.ok(boxes.length < 15000);
});

test("turning: the build's front faces the player", () => {
  const front = (yaw: number) => turn(0, 1, rotFor(yaw)).map((v) => v + 0); // + 0 turns -0 into 0
  // Looking +z (yaw 0), the player is on the -z side, so local +z (the front) must point to -z.
  assert.deepEqual(front(0), [0, -1]);
  assert.deepEqual(front(180), [0, 1]);
  assert.deepEqual(front(90), [1, 0]); // looking -x: front points +x
  assert.deepEqual(front(-90), [-1, 0]);
  assert.deepEqual(front(-170), [0, 1]);
});

test("pieces: cover the box exactly, each under the /fill limit", () => {
  const box = { x1: -260, y1: 50, z1: -255, x2: 255, y2: 140, z2: 250 };
  const ps = pieces(box);
  let vol = 0;
  for (const p of ps) {
    const v = (p.x2 - p.x1 + 1) * (p.y2 - p.y1 + 1) * (p.z2 - p.z1 + 1);
    assert.ok(v <= MAX_FILL);
    vol += v;
  }
  assert.equal(vol, 516 * 91 * 506);
});

test("makeSite: the undo copy fits underground, or it refuses", () => {
  const f: Footprint = { x0: -5, x1: 5, z0: -5, z1: 5, top: 20 };
  const s = makeSite({ x: 0, y: 70, z: 0 }, 0, f);
  assert.ok(s.box.y2 + s.vaultDy < s.box.y1, "vault is entirely below the site");
  assert.ok(s.box.y1 + s.vaultDy >= -60, "and above the bedrock");
  assert.throws(() => makeSite({ x: 0, y: 0, z: 0 }, 0, { ...f, top: 100 }));
});

// A world with flat land at y=63 and a lake for z >= 30 (water surface y=62).
const ground = (_x: number, z: number) => (z >= 30 ? 62 : 63);
const lake = (_x: number, z: number) => z >= 30;
const player = (pitch: number) => {
  const p = { pos: [0.5, 64, 0.5] as [number, number, number], yaw: 0, pitch };
  return { p, look: { feet: p.pos, eye: [0.5, 65.62, 0.5] as [number, number, number], yaw: 0, pitch } };
};

test("planArea: centered where the player looks, facing them, with the terrain", async () => {
  const { p, look } = player(10);
  const { c } = fakeConsole(fakeWorld(ground, lake, p));
  const a = await planArea(c, "Chris", { look, hit: [0, 63, 20], r: 8, onWater: false });
  assert.equal(a.rot, 2);
  assert.deepEqual(a.origin, { x: 0, y: 63, z: 20 });
  assert.ok(a.terrain!.h.flat().every((h) => h === 0), "flat land reads as 0 everywhere");
});

test("planArea: looking at water centers it on the shore, with the water at the back", async () => {
  const { p, look } = player(2);
  const { c } = fakeConsole(fakeWorld(ground, lake, p));
  const a = await planArea(c, "Chris", { look, hit: [0, 62, 60], r: 8, onWater: false });
  assert.deepEqual([a.origin.x, a.origin.z, a.origin.y], [0, 29, 63]);
  const t = a.terrain!;
  // Turned to face the player (who is at -z), local -z (the back) is world +z: the lake.
  assert.equal(t.water[0].every(Boolean), true, "back row is water");
  assert.equal(t.water.at(-1)!.some(Boolean), false, "front row is land");
  assert.equal(t.h[0][0], -1, "water surface one below the land");
  assert.match(describeTerrain(t), /~-1/);
});

test("planArea: ships stay on the water", async () => {
  const { p, look } = player(2);
  const { c } = fakeConsole(fakeWorld(ground, lake, p));
  const a = await planArea(c, "Chris", { look, hit: [0, 62, 60], r: 8, onWater: true });
  assert.deepEqual([a.origin.x, a.origin.z, a.origin.y], [0, 60, 62]);
});

test("planArea: the player always stands outside the area", async () => {
  const { p, look } = player(80);
  const { c } = fakeConsole(fakeWorld(ground, lake, p));
  const a = await planArea(c, "Chris", { look, hit: [0, 63, 1], r: 8, onWater: false });
  assert.ok(a.origin.z - 8 > 2, `area starts at z=${a.origin.z - 8}, player at z=0`);
});

test("fitToTerrain: rooms are carved out of a hill, short gaps get supports, big drops stay open", () => {
  // A 5x5 hut (floor y=1, walls to y=4, roof y=5) on a slope: the ground rises to +3 at the back (z<0),
  // dips to -2 at the front (z>0), and drops to -20 past x>=6 (a ravine) under a balcony.
  const slope = (x: number, z: number) => (x >= 6 ? -20 : z < 0 ? 3 : z > 0 ? -2 : 0);
  const r = runOps([
    { op: "box", from: [-2, 1, -2], to: [2, 5, 2], block: "plank", hollow: true },
    { op: "box", from: [3, 1, -1], to: [8, 1, 1], block: "spruce" },
  ], limitsFor(15, 45, -22), slope);
  const g = r.grid;
  const { supports, carved } = fitToTerrain(g, slope);
  assert.ok(carved > 0);
  assert.equal(g.get(0, 2, -1), AIR, "inside the hut, the hill is carved out");
  assert.equal(g.get(0, 6, 0), 0, "above the roof nothing changes");
  const covers = (x: number, y: number, z: number) => supports.some((b) => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2 && z >= b.z1 && z <= b.z2);
  assert.ok(covers(0, -1, 2), "front edge over the dip is supported");
  assert.ok(supports.every((b) => b.onlyAir), "supports only fill air");
  assert.ok(!covers(7, -5, 0), "the balcony over the ravine stays an overhang");
  assert.ok(!covers(0, 0, -2), "no supports where the hill is higher than the floor");
});

test("groundOf interpolates between samples", () => {
  const ground = groundOf({ xs: [-10, 0, 10], zs: [-10, 10], h: [[0, 4, 8], [0, 4, 8]], water: [[false, false, false], [false, false, false]] });
  assert.equal(ground(-10, 0), 0);
  assert.equal(ground(5, 0), 6);
  assert.equal(ground(50, 50), 8, "clamped at the edges");
});

test("raycast: first solid block along the line of sight", async () => {
  const player = { pos: [0.5, 64, 0.5] as [number, number, number], yaw: 0, pitch: 10 };
  const { c } = fakeConsole(fakeWorld(ground, lake, player));
  const look = { feet: player.pos, eye: [0.5, 65.62, 0.5] as [number, number, number], yaw: 0, pitch: 10 };
  const hit = await raycast(c, look);
  // The eye is 1.62 above the ground surface (top of y=63), 10 degrees down: lands ~9 blocks out.
  assert.ok(hit && hit[1] === 63 && hit[0] === 0 && hit[2] >= 8 && hit[2] <= 10, `hit ${hit}`);
  assert.equal(await raycast(c, { ...look, pitch: -30 }), null, "looking at the sky");
});
