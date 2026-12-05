// Example builds: finished designs anyone can open in 3D and download, no account needed.
// Blueprints live in data/showcase/<slug>.json; renders for the landing page are web/studio/img/<slug>.png.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runOps, limitsFor, type OpsResult } from "../blueprint.js";
import { fitToTerrain } from "../terrain.js";
import { viewerGeometry } from "../preview.js";
import { extentOf } from "../site.js";
import { toSchem, toStructure } from "../schematic.js";
import { dataVersion } from "./designs.js";
import { fromRoot } from "../root.js";

/** In the order the examples page lists them. `prompt` is the one line the build was designed from. */
export const EXAMPLES = [
  { slug: "fairytale", prompt: "a fairytale castle" },
  { slug: "lighthouse", prompt: "a lighthouse on the cliff" },
  { slug: "pagoda", prompt: "a japanese pagoda" },
  { slug: "castle", prompt: "a medieval castle" },
  { slug: "tavern", prompt: "a cozy tavern" },
  { slug: "ramen", prompt: "a cozy ramen shop" },
  { slug: "house-v1", prompt: "a two-story family house with a porch and a warm interior" },
  { slug: "house-v2", prompt: "now make it a brick library with a lantern cupola and a columned entrance" },
] as const;

const DIR = fromRoot("data", "showcase");
const LIMITS = limitsFor(15, 45);

interface Built { slug: string; prompt: string; name: string; brief: string; details: string[]; ops: OpsResult; data?: string; files: Map<string, Buffer> }
const built = new Map<string, Built>();

function load(slug: string): Built | null {
  const hit = built.get(slug);
  if (hit) return hit;
  const ex = EXAMPLES.find((e) => e.slug === slug);
  const file = join(DIR, `${slug}.json`);
  if (!ex || !existsSync(file)) return null;
  const bp = JSON.parse(readFileSync(file, "utf8"));
  const b: Built = { slug, prompt: ex.prompt, name: bp.name ?? slug, brief: bp.brief ?? "", details: bp.details ?? [], ops: runOps(bp.ops, LIMITS), files: new Map() };
  built.set(slug, b);
  return b;
}

/** The list for the examples page (no geometry). */
export function exampleList() {
  return EXAMPLES.flatMap((e) => {
    const b = load(e.slug);
    return b ? [{ slug: b.slug, prompt: b.prompt, name: b.name, blocks: b.ops.blocks.length }] : [];
  });
}

/** One example with its 3D geometry, as JSON text (built once). */
export function exampleData(slug: string): string | null {
  const b = load(slug);
  if (!b) return null;
  if (!b.data) {
    const ext = extentOf(b.ops.grid);
    b.data = JSON.stringify({
      slug, prompt: b.prompt, name: b.name, brief: b.brief, details: b.details,
      stats: { width: ext.x1 - ext.x0 + 1, depth: ext.z1 - ext.z0 + 1, height: ext.top, blocks: b.ops.blocks.length },
      ...viewerGeometry(b.ops, { supports: fitToTerrain(b.ops.grid, () => 0).supports, r: LIMITS.xz }),
    });
  }
  return b.data;
}

/** An example as a schematic file. */
export function exampleFile(slug: string, kind: "schem" | "nbt") {
  const b = load(slug);
  if (!b) return null;
  let body = b.files.get(kind);
  if (!body) {
    body = kind === "schem" ? toSchem(b.ops.grid, { name: b.name, author: "Blockwright", dataVersion }) : toStructure(b.ops.grid, { dataVersion });
    b.files.set(kind, body);
  }
  const name = b.name.replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "blockwright-example";
  return { filename: `${name}.${kind}`, body };
}
