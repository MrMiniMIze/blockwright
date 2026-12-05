// Build the site for Vercel with the Build Output API (https://vercel.com/docs/build-output-api):
// one Node function that answers every route, with web/ and the example builds copied next to it.
//   .vercel/output/config.json                 routes: everything -> /index
//   .vercel/output/functions/index.func/       index.mjs (src/studio/vercel.ts bundled), web/, data/showcase/
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";

const OUT = ".vercel/output";
const FN = `${OUT}/functions/index.func`;
rmSync(OUT, { recursive: true, force: true });
mkdirSync(FN, { recursive: true });

await build({
  entryPoints: ["src/studio/vercel.ts"],
  outfile: `${FN}/index.mjs`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  // pg reaches for its optional native binding; PGlite is only for local runs and tests.
  external: ["pg-native", "@electric-sql/pglite"],
  // CommonJS dependencies (pg) call require(): give the ES module one.
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  logLevel: "info",
});
cpSync("web", `${FN}/web`, { recursive: true });
cpSync("data/showcase", `${FN}/data/showcase`, { recursive: true });
writeFileSync(`${FN}/package.json`, JSON.stringify({ type: "module" }));
// shouldAddHelpers false: the Stripe webhook needs the raw body. maxDuration: Masterpiece designs make several model calls.
writeFileSync(`${FN}/.vc-config.json`, JSON.stringify({ runtime: "nodejs24.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 800 }, null, 2));
writeFileSync(`${OUT}/config.json`, JSON.stringify({ version: 3, routes: [{ src: "/(.*)", dest: "/index" }] }, null, 2));
