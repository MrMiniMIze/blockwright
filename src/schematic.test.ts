// Schematic export: both formats decode back to the design, with block states and the right size.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { runOps } from "./blueprint.js";
import { EXAMPLE } from "./example.js";
import { readNBT } from "./nbt.js";
import { readSchem, toSchem, toStructure } from "./schematic.js";

const design = runOps(EXAMPLE.ops);

test(".schem (Sponge v3) round-trips: size, offset, palette with states, every block in place", () => {
  const s = readSchem(toSchem(design.grid, { name: "Oak cottage", dataVersion: 4671 }));
  assert.equal(s.version, 3);
  assert.equal(s.dataVersion, 4671);
  assert.deepEqual([s.w, s.h, s.l], [13, 12, 16]);
  assert.deepEqual(s.offset, [-6, 0, -5], "pastes with the build's base at the paster's feet, centered");
  assert.equal(s.blocks.length, 13 * 12 * 16);
  assert.ok(Object.values(s.palette).includes("minecraft:oak_door[facing=south,half=lower,open=false,hinge=left]"));
  assert.ok(Object.values(s.palette).includes("minecraft:dark_oak_stairs[facing=north,half=bottom]"));
  // The door sits at local (0, 2, 4): schematic coords (6, 1, 9).
  const at = (x: number, y: number, z: number) => s.palette[s.blocks[x + z * s.w + y * s.w * s.l]];
  assert.match(at(6, 1, 9), /oak_door.*half=lower/);
  assert.match(at(6, 2, 9), /oak_door.*half=upper/);
  assert.equal(at(0, 0, 0), "minecraft:cobblestone");
});

test(".nbt structure: vanilla layout, only touched cells, states as Properties", () => {
  const n = readNBT(gunzipSync(toStructure(design.grid, { dataVersion: 4671 }))).value;
  assert.equal(n.DataVersion, 4671);
  assert.deepEqual(n.size, [13, 12, 16]);
  const door = n.palette.findIndex((p: any) => p.Name === "minecraft:oak_door" && p.Properties.half === "lower");
  assert.ok(door >= 0);
  assert.deepEqual(n.palette[door].Properties, { facing: "south", half: "lower", open: "false", hinge: "left" });
  assert.ok(n.blocks.some((b: any) => b.state === door && b.pos.join() === "6,1,9"));
  assert.ok(n.blocks.length < 13 * 12 * 16, "untouched cells are left out");
  assert.deepEqual(n.entities, []);
});
