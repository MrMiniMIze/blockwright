// Detail blocks: states, turning, two-block pieces, furniture kits, and state-aware fills.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BLOCK_IDS, blockString, encodeState, kindOf, parseState, turnState } from "./blocks.js";
import { runOps, LIMITS } from "./blueprint.js";
import { boxCommand, gridBoxes, gridLayers } from "./commands.js";
import { KIT_NAMES, expandKit } from "./kits.js";

const at = (r: ReturnType<typeof runOps>, x: number, y: number, z: number) => r.blocks.find((b) => b.x === x && b.y === y && b.z === z);

test("blockString writes the right states and turns facings with the build", () => {
  const right = encodeState({ facing: 3, half: 1 }); // right (+x), upside down
  assert.equal(blockString("oak_stairs", right, 0), "minecraft:oak_stairs[facing=east,half=top]");
  assert.equal(blockString("oak_stairs", right, 1), "minecraft:oak_stairs[facing=south,half=top]", "a quarter turn moves +x to +z");
  assert.equal(blockString("oak_stairs", encodeState({ facing: 0 }), 2), "minecraft:oak_stairs[facing=north,half=bottom]");
  assert.equal(blockString("oak_slab", encodeState({ half: 2 })), "minecraft:oak_slab[type=double]");
  assert.equal(blockString("log", encodeState({ axis: 1 }), 1), "minecraft:oak_log[axis=z]", "x and z axes swap on a quarter turn");
  assert.equal(blockString("log", encodeState({ axis: 0 }), 1), "minecraft:oak_log[axis=y]");
  assert.equal(blockString("lamp", encodeState({ hanging: true })), "minecraft:lantern[hanging=true]");
  assert.equal(blockString("oak_door", encodeState({ facing: 0, half: 1, open: true })), "minecraft:oak_door[facing=south,half=upper,open=true,hinge=left]");
  assert.equal(blockString("red_bed", encodeState({ facing: 2, half: 1 })), "minecraft:red_bed[facing=north,part=head]");
  assert.equal(blockString("leaves"), "minecraft:oak_leaves[persistent=true]");
  assert.equal(blockString("stone"), "minecraft:stone_bricks");
});

test("every block id maps to a valid Minecraft block string in every turn", () => {
  for (const id of BLOCK_IDS) for (let rot = 0; rot < 4; rot++) {
    assert.match(blockString(id, encodeState({ facing: rot, half: 1 }), rot), /^minecraft:[a-z_]+(\[[a-z_=,]+\])?$/, id);
  }
});

test("parseState keeps valid fields and counts the rest", () => {
  assert.deepEqual(parseState("oak_stairs", { facing: "left", half: "top" }), { state: encodeState({ facing: 1, half: 1 }), invalid: 0 });
  assert.equal(parseState("stone", { facing: "left" }).invalid, 1, "full blocks have no facing");
  assert.equal(parseState("oak_stairs", { facing: "up" }).invalid, 1);
  assert.equal(parseState("oak_slab", { half: "double" }).state, encodeState({ half: 2 }));
  assert.equal(turnState(encodeState({ facing: 3 }), 1), encodeState({ facing: 0 }));
});

test("doors and beds get their other half", () => {
  const r = runOps([
    { op: "block", at: [0, 1, 0], block: "oak_door", facing: "front" },
    { op: "block", at: [4, 1, 0], block: "blue_bed", facing: "back" },
  ]);
  assert.equal(at(r, 0, 2, 0)?.t, "oak_door");
  assert.match(blockString("oak_door", at(r, 0, 2, 0)!.s), /half=upper/);
  assert.equal(at(r, 4, 1, -1)?.t, "blue_bed", "head one step toward the back");
  assert.match(blockString("blue_bed", at(r, 4, 1, -1)!.s), /part=head/);
});

test("furniture kits expand, turn, and are dropped whole when they don't fit", () => {
  assert.ok(KIT_NAMES.length >= 16);
  for (const item of KIT_NAMES) for (const facing of ["front", "left", "back", "right"]) {
    const cells = expandKit({ item, at: [0, 1, 0], facing, size: [3, 3], height: 4 });
    assert.ok(cells && cells.length > 0, `${item} ${facing}`);
  }
  // A chair facing left: the seat climbs toward the right (its backrest is behind the sitter).
  const chair = runOps([{ op: "furniture", item: "chair", at: [0, 1, 0], facing: "left" }]);
  assert.equal(blockString(at(chair, 0, 1, 0)!.t, at(chair, 0, 1, 0)!.s), "minecraft:oak_stairs[facing=east,half=bottom]");
  // A double bed against the back wall: two beds, heads at z=-1.
  const bed = runOps([{ op: "furniture", item: "bed", at: [0, 1, 0], size: [2], color: "blue" }]);
  assert.equal(bed.blocks.filter((b) => b.t === "blue_bed").length, 4);
  assert.match(blockString("blue_bed", at(bed, 1, 1, -1)!.s), /part=head/);
  const edge = runOps([{ op: "furniture", item: "bed", at: [0, 1, -LIMITS.xz], facing: "front" }]);
  assert.equal(edge.blocks.length, 0, "a bed whose head would stick out of the area isn't placed at all");
  const unknown = runOps([{ op: "furniture", item: "jacuzzi", at: [0, 1, 0] }]);
  assert.equal(unknown.unknown, 1);
});

test("fills only merge cells with the same block and state", () => {
  const r = runOps([
    { op: "line", from: [-3, 1, 0], to: [0, 1, 0], block: "spruce_stairs", facing: "back" },
    { op: "line", from: [1, 1, 0], to: [3, 1, 0], block: "spruce_stairs", facing: "front" },
  ]);
  const rects = gridLayers(r.grid).flat();
  assert.equal(rects.length, 2);
  const cmds = gridBoxes(r.grid).map((b) => boxCommand(b, { origin: { x: 0, y: 64, z: 0 }, rot: 0 }));
  assert.deepEqual(cmds.sort(), [
    "fill -3 65 0 0 65 0 minecraft:spruce_stairs[facing=north,half=bottom]",
    "fill 1 65 0 3 65 0 minecraft:spruce_stairs[facing=south,half=bottom]",
  ]);
});

test("detail blocks don't hide what's behind them", () => {
  const r = runOps([
    { op: "box", from: [-2, 1, -2], to: [2, 3, 2], block: "stone" },
    { op: "box", from: [-1, 1, -2], to: [1, 3, -2], block: "glass_pane" },
  ]);
  assert.ok(at(r, 0, 2, -1), "the block behind a pane wall stays visible");
  assert.equal(kindOf("glass_pane"), "thin");
});
