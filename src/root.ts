// The project root: where web/ and data/ live. BLOCKWRIGHT_ROOT wins; otherwise the working directory when it
// has web/ (npm scripts, the Vercel function), else the folder above this file's own folder.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The bundled Vercel function sits next to its own copy of web/, so its own folder is a candidate too.
export const ROOT = process.env.BLOCKWRIGHT_ROOT
  ?? [process.cwd(), fileURLToPath(new URL(".", import.meta.url)), fileURLToPath(new URL("..", import.meta.url))].find((d) => existsSync(join(d, "web")))
  ?? process.cwd();

export const fromRoot = (...parts: string[]) => join(ROOT, ...parts);
