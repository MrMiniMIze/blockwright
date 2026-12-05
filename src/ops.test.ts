import { test } from "node:test";
import assert from "node:assert/strict";
import { expandOps, runOps, type Block } from "./blueprint.js";
import { decodeState } from "./blocks.js";

const at = (bs: Block[], x: number, y: number, z: number) => bs.find((b) => b.x === x && b.y === y && b.z === z);

test("repeat: copies its ops along a step", () => {
  const ops = expandOps([{ op: "repeat", count: 3, step: [2, 0, 0], ops: [{ op: "block", at: [0, 1, 0], block: "stone" }] }]);
  assert.deepEqual(ops.map((o) => o.at), [[0, 1, 0], [2, 1, 0], [4, 1, 0]]);
});

test("mirror: reflects positions and flips facings, nested inside repeat", () => {
  const r = runOps([{ op: "repeat", count: 2, step: [0, 0, 3], ops: [
    { op: "mirror", axis: "x", ops: [{ op: "block", at: [4, 1, 0], block: "oak_stairs", facing: "right" }] },
  ] }]);
  for (const z of [0, 3]) {
    assert.equal(decodeState(at(r.blocks, 4, 1, z)!.s ?? 0).facing, 3);
    assert.equal(decodeState(at(r.blocks, -4, 1, z)!.s ?? 0).facing, 1);
  }
});

test("mirror: a layer reverses its rows", () => {
  const r = runOps([{ op: "mirror", axis: "x", at: 0, ops: [{ op: "layer", y: 1, origin: [1, 0], rows: ["ab"], key: { a: "stone", b: "brick" } }] }]);
  assert.equal(at(r.blocks, -1, 1, 0)?.t, "stone");
  assert.equal(at(r.blocks, -2, 1, 0)?.t, "brick");
});

test("roof: a gable climbs from both eaves with an overhang and fills its ends", () => {
  const r = runOps([{ op: "roof", from: [-3, 5, -2], to: [3, 5, 2], block: "dark_oak_stairs", fill: "white", axis: "x" }]);
  // Footprint 7x5 plus overhang 1 -> z from -3 to 3: eave rows at y5, ridge slab at y8 (z=0).
  assert.equal(at(r.blocks, -4, 5, -3)?.t, "dark_oak_stairs");
  assert.equal(decodeState(at(r.blocks, 0, 5, -3)!.s ?? 0).facing, 0);
  assert.equal(decodeState(at(r.blocks, 0, 5, 3)!.s ?? 0).facing, 2);
  assert.equal(at(r.blocks, 0, 8, 0)?.t, "dark_oak_slab");
  assert.equal(at(r.blocks, -3, 6, 0)?.t, "white");
  assert.equal(at(r.blocks, 4, 6, -2)?.t, "dark_oak_stairs"); // the overhang past the gable end
});

test("roof: hip closes to a ridge; pitch 2 puts solid under each stair", () => {
  const r = runOps([{ op: "roof", from: [-2, 3, -2], to: [2, 3, 2], block: "stone_stairs", style: "hip", pitch: 2, overhang: 0 }]);
  assert.equal(at(r.blocks, 0, 4, -2)?.t, "stone_stairs");
  assert.equal(at(r.blocks, 0, 3, -2)?.t, "stone_stairs");
  assert.equal(at(r.blocks, 0, 8, 0)?.t, "stone_slab");
});

test("windows: evenly spaced panes with frame, sill and shutters outside the wall", () => {
  const r = runOps([
    { op: "box", from: [-6, 1, 4], to: [6, 5, 4], block: "white" },
    { op: "windows", from: [-6, 2, 4], to: [6, 2, 4], facing: "front", width: 1, height: 2, gap: 3, frame: "log", sill: "oak_stairs", shutters: "oak_trapdoor" },
  ]);
  const panes = r.blocks.filter((b) => b.t === "glass_pane");
  assert.equal(panes.length, 8); // 4 windows of 1x2 in 13 blocks with gaps of 3
  const p = panes[0];
  assert.equal(at(r.blocks, p.x, 1, 5)?.t, "oak_stairs");
  assert.equal(decodeState(at(r.blocks, p.x, 1, 5)!.s ?? 0).half, 1);
  const shutter = at(r.blocks, p.x - 1, 2, 5)!;
  assert.equal(shutter.t, "oak_trapdoor");
  assert.equal(decodeState(shutter.s ?? 0).open, true);
  assert.equal(at(r.blocks, p.x, 4, 4)?.t, "log");
  assert.equal(decodeState(at(r.blocks, p.x, 4, 4)!.s ?? 0).axis, 1);
});
