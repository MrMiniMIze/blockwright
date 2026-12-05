# Minecraft Architect

Product name: **Blockwright** (renamed from "Architect" on 2026-10-14). User-facing text says Blockwright; internal identifiers, `ARCHITECT_*` env vars, the ArchitectBridge plugin, folders and the session cookie keep the old name on purpose.

Showcase project #01 of a 10-part series of AI demo builds that Christopher posts as short videos on Twitter/X.

**What we're building:** a bot on an exaroton Minecraft server. A player types `/build <anything>` in chat, Claude designs the structure, and the bot places it block by block while players watch. `/improve` has Claude critique a screenshot and revise the build.

## Read first
- `README.txt` is the full plan: goal, video shot list, architecture, MVP checklist, cost, 5-day timeline, risks. Treat it as the spec.
- `mockup.html` is the working front-end prototype (published: https://claude.ai/artifact/StGQF2CxSaTA7XaMY8wcp1). Reuse its logic instead of reinventing it:
  - `OPS_SPEC` + `designPrompt()` / `improvePrompt()`: the blueprint format and prompts Claude already answers well
  - `runOps()`: turns blueprint ops into a validated block list (bounds, block limit, unknown ids → stone)
  - `placementOrder()`: bottom-up snake order that makes the timelapse read well
  - `BLOCKS`: the allowed block ids (short names; map them to `minecraft:` ids in the real bot)

## Decisions already made
- **Models:** `claude-haiku-5-5` designs every `/build`; `claude-sonnet-5-5` handles `/improve`. Keep model ids in config. Opus is an option, not the default. Keep costs low.
- **Blueprint format:** JSON ops (box, cylinder, cone, sphere, line, block, layer), not raw coordinates and not executable code. Validate before placing.
- **Placing:** start with per-block/per-run commands through the exaroton API (`POST /servers/{id}/command`), grouped per layer. Switch to datapack `.mcfunction` files only if rate limits bite.
- **Trigger:** players type `!build` / `!improve` / `!undo` in plain chat for now (vanilla never logs unknown `/` commands). A real `/build` via a Paper plugin is planned after the MVP; see README "COMMANDS".
- **Test server:** MrMiniMize-BY14 (id kept out of the repo; set `EXAROTON_SERVER_ID`), chosen by Christopher on 2026-10-13. Switched by him to **PaperMC 26.3** on 2026-10-14 (was Vanilla 1.21.11); all 107 block ids and door/bed placement re-verified on 26.3 (`scripts/check-blocks.ts`), world DataVersion 5023. The plugin needs Java 25 bytecode (built with JDK 26, `options.release = 25`). Still ask before world-changing commands on any other server.
- **Demo world:** BY14 runs a flat world (`level-name=flat`, grass at y=64 over 3 dirt + stone down to bedrock, so the undo vault fits underground), creative, peaceful. Switched 2026-10-13 at Christopher's request. The original world is untouched in the `world` folder; switch back by setting `level-name=world` (and `level-type=minecraft:normal`).
- **Guardrails:** fixed build zone, size cap, `/undo` snapshot. Test on a throwaway world first.

## Credentials & servers
- exaroton API key: `~/.claude/exaroton-api-key.txt`. Never print it, never commit it, never put it in code.
- Server ids are in Christopher's global CLAUDE.md. **Ask which server to use before sending any command that changes a world.**

## Status (2026-10-14): a product for builders
- Goal (Christopher): sell Architect to Minecraft builders. Website where builders prompt and keep refining in a conversation, credits (5 free, then packs) covering API + hosting with margin, schematic downloads, and the exaroton server as a free trial with plots. Spec: `docs/superpowers/specs/2026-10-14-architect-product-design.md`.
- Built and tested 2026-10-14 (74 unit tests; live checks on BY14):
  - Designs: 243 block ids with states (`src/blocks.ts`; 250 is the Uint8Array cap, 255 = AIR; all verified live on Paper 26.3 on 2026-10-14), 16 furniture kits (`src/kits.ts`), interior rules in the prompt, tiers fast/detailed/masterpiece (`src/pipeline.ts`), cutaway renders. Live: every block id places; doors/beds survive either half first; rotated states match.
  - Schematics (`src/schematic.ts`, `src/nbt.ts`): .schem (Sponge v3) and vanilla .nbt; the .nbt pasted with `/place template` and matched 12/12 states. On 1.21.11 vanilla loaded templates from `<world>/generated/minecraft/structures/`; 26.x renames it to `structure/` on startup and crashes if both exist. Downloads are stamped DataVersion 4671 (1.21.11) on purpose: tools upgrade older schematics, not newer.
  - Web studio (`src/studio/`, `web/studio/`): `npm run studio`. Real design + revision verified end to end. Stripe test mode verified end to end on the "Blockwright" sandbox account (purchase, refund clawback, duplicate events); key in ~/.claude/stripe-test-key.txt.
  - Trial mode (`ARCHITECT_TRIAL=on`, `src/trial.ts`, `src/plots.ts`): plot, paid build and undo verified live with a test player.
- Security review done 2026-10-14 and its fixes applied (see README "Security"): fail-closed store, refund/dispute clawback, abuse and spend caps, CSP/HSTS, expiring 16-hex link codes, async scrypt, email_key (one account per mailbox; `openDB` migrates older databases). BY14 has online-mode=true.
- Running: `npm run studio` (localhost:8780, dev store; PGlite in data/pglite unless DATABASE_URL is set) and the bot with `ARCHITECT_TRIAL=on` (plots; shares accounts with the site only through Postgres, i.e. DATABASE_URL = the Neon URL).
- Plot protection: `plugin/` ArchitectBridge 0.2.0 (`PlotGuard.java`, same grid as `src/plots.ts`; owners from `plugins/ArchitectBridge/plots.txt`, which the bot uploads via `syncPlotOwners`) is built and uploaded to BY14 `plugins/`. Active on BY14 since the Paper 26.3 switch ("Enabling ArchitectBridge v0.2.0" in the log). Not yet tested with a real player (needs someone to try breaking another plot).
- Live site: https://blockwright-nine.vercel.app (Vercel project `blockwright`; the name blockwright.vercel.app belongs to someone else). Neon DB `blockwright-db` (free_v3, iad1). Deploy: `vercel deploy --prod` (build = vercel-build.mjs, Build Output API: one function serves every route). Stripe test webhook we_1UQizLPPvSSXBfCNFbk3XItu -> /api/stripe/webhook, secret in ~/.claude/stripe-site-whsec.txt. Live purchase + refund clawback verified 2026-10-15.
- Needs Christopher: live Stripe keys when going live, the site name (Stripe account is "Blockwright"; site still says Architect), hosting (decided 2026-10-15: Vercel + a new Neon Postgres, the stack Currity uses; the Fly app `blockwright` created earlier is to be deleted), Anthropic key (optional).

## Status (2026-10-13, after the overnight run)
- Days 1-3 of the README timeline are done and tested live on BY14: chat parsing, design, validation, layer-by-layer placing, progress, `!undo`, `!improve`, `!stage`. See README "RUNNING" for commands.
- **Design model is OpenAI `gpt-6-luna` for now** (switched 2026-10-13 from `gpt-5.4-mini` after `data/bench/v8-gpt6-luna.png` vs `v8-gpt54-mini.png`: better castles, pagodas, creatures at ~0.1 cents vs ~0.8 cents a design, but 13-25 s instead of 7-11 s; improve with an image works too). Before that it was `gpt-5.4-mini` (no Anthropic key yet; Christopher supplied an OpenAI key and asked for the cheap one). The Claude path (`callAnthropic` in `src/designer.ts`) uses the official `@anthropic-ai/sdk` (streamed, effort `low` for Haiku designs / `medium` for Sonnet reviews, server-side refusal fallback on Sonnet). Verified up to auth (401 with a fake key is handled); a real run needs a key: put it in `~/.claude/anthropic-api-key.txt` and set `ARCHITECT_PROVIDER=anthropic`.
- Prompt is v4 (2026-10-14): architecture ops `roof` (gable/hip/shed/flat, pitch, overhang, gable fill), `windows` (rows with frame/sill/shutters/awning), `repeat`, `mirror` (expanded by `expandOps` before placing; tests in `src/ops.test.ts`); style guide adds concept, massing, texture mixing, setting; prompt examples are `EXAMPLE_HOUSE` and `EXAMPLE_SPIRE` (`EXAMPLE`/`EXAMPLE_TOWER` stay for tests and the demo). v3 notes: Low reasoning effort: ~0.8 cents and 5-9 s per design. Medium effort looks better but is 10x the cost and ~95 s. A render-and-review round didn't clearly help. Benchmarks: `data/bench/*.png`; `BENCH_SET=landmarks|castles|creatures npm run bench -- <tag>`.
- Castles were the weak headline build (flat walled yards). The style guide now gives castle proportions (about 21 wide, 1-thick walls 8+ tall, round corner towers with cone roofs, tallest keep) and a rule that full-area builds must rise to 2/3 of their width. `data/bench/v6-castles.png`: 6/6 read as castles, none over the block budget. Still a bit squat.
- Also added overnight: `ellipsoid` op (creatures), hidden-block culling, water containment (spills become packed ice), hourly design cap (`ARCHITECT_MAX_PER_HOUR`, 40), state in `data/state.json` so `!undo`/`!improve` survive a restart. The bot survives a server stop/start (stream resumes on its own).
- A "Striped Cliff Lighthouse" was left standing in the zone (56 89 -88) as a showcase.
- Not yet tested: a real player typing in chat (only simulated), the Claude provider with a real key, the Paper `/build` plugin (source in `plugin/`, not compiled; plan in README "COMMANDS").
- `mockup.html` (local file only; the published artifact is unchanged) now has the `ellipsoid` op and case-insensitive block ids. Its prompt is still the original v1, not the bot's v3 style guide.
- Tests: `src/core.test.ts` (parsing, blueprint, commands) and `src/world.test.ts` (Console/world/placer against a fake server: echo handling, slab sizes, abort when the snapshot fails, build order).

## Code map
- `src/bot.ts` the Architect (command router, chat replies). `src/pipeline.ts` design -> retry -> review.
- `src/designer.ts` prompts + OpenAI/Anthropic calls. `src/blueprint.ts` ops -> blocks (ported from the mockup), culling, limits.
- `src/commands.ts` blocks -> `/fill` rectangles + `/setblock`. `src/placer.ts` paced placing + error count + spot checks.
- `src/site.ts` builds go where the player looks: raycast, `planArea` (shore logic, turn to face the player, 9x9 height-map survey) before design, forceload, undo snapshot cloned straight down above bedrock (`vaultDy`).
- `src/terrain.ts` builds sit on the real terrain (Christopher: no flattening, it looked stamped in): the designer gets the height map (`describeTerrain`), cells the design doesn't touch keep their terrain, `fitToTerrain` carves the space between each column's lowest and highest block (rooms dug into hills, trees inside) and adds air-only supports under gaps of up to 5 blocks; bigger drops stay as overhangs. Grid cell `AIR` (255) = carve. `src/world.ts` is the old fixed zone (scripts only). `src/console.ts` console stream with send/ask/probe/batch.
- Approval: every build (and every !improve) is previewed first. `src/preview.ts` serves a private page per design (unguessable token, link tellraw'd only to the requester) at http://localhost:8765 (`ARCHITECT_PREVIEW_URL`/`_HOST`/`_PORT`, `ARCHITECT_APPROVAL=off` to skip). The requester decides on the page or with !approve / !reject / !improve <changes>; others are refused. Page markup in `src/preview-page.ts` (three.js from jsdelivr). Remote players need a tunnel URL; nothing is installed for that yet.
- Huge builds (area > 49 wide): `src/datapack.ts` uploads the fills as .mcfunction files (`src/files.ts`, exaroton files API with retries; directories must be created first), `/reload`s once, and runs ~3M blocks per `function` call (measured: under 1 s each).
- Sizes: `parseRequest` in `src/chat.ts` ("500 by 500", "huge", "at x y z", ship/pier = on water). `limitsFor(r, h)` in blueprint.ts; runOps fills a dense `Grid` (Uint8Array). Speeds: `speedPlan` in bot.ts; `!speed slow|normal|fast` = blocks / layers (`gridLayers`) / 3D boxes (`gridBoxes`).
- `src/render.ts` isometric PNG previews with real block shapes, procedural per-material textures (picked from the id), contact shading, outlines, light glow, and an optional cutaway panel (no browser). `src/presets.ts` the mockup's four scripted builds.
- `src/blocks.ts` block catalog with kinds and a state byte (facing relative to the build, half, open, hanging, axis); `blockString` turns states with the build. `src/kits.ts` furniture kits. Grid has a parallel `states` array; fills only merge identical block+state.
- `web/viewer.js` the one 3D viewer (shapes, cutaway slider), used by the approval page and the studio.
- Example builds: `data/showcase/<slug>.json` (designed in-session by Claude following the real design prompt, 3-4 review rounds each), served publicly by `src/studio/examples.ts` at `/examples` (3D viewer, free .schem/.nbt at `/examples/<slug>.schem`); renders in `web/studio/img/`. Customers' designs still run on the configured OpenAI models, so the examples are labelled as example output.
- `src/studio/` website: `server.ts` (routes, CSRF via JSON-only + Origin, login throttle), `auth.ts`, `credits.ts` (append-only ledger, unique (kind, ref)), `payments.ts` (Stripe REST + signed webhook), `designs.ts` (metered designs, versions, downloads, send-to-plot queue), `db.ts` (async DB interface over Postgres: `pg` for postgres:// URLs (Neon), PGlite in-process otherwise (tests use ":memory:"); schema created by `migrate()` under an advisory lock; rate limits (`rate_hits`) and one-design-per-user locks (`design_locks`, stale after 15 min) live here so many serverless instances agree). `vercel.ts` + `vercel-build.mjs` + `vercel.json`: the whole site as one Vercel function (`api/index.mjs`), static files read from `fromRoot()` (`src/root.ts`).
- `src/trial.ts` trial payments (free builds per name, or linked account credits, refunds), `src/plots.ts` plot grid (63x63, 7-block paths, from x=200 z=200).

## Gotchas learned
- Postgres, not SQLite (2026-10-15): $1 placeholders; unquoted aliases are lowercased, so camelCase aliases need quotes (`AS "versionId"`); BIGINT/NUMERIC are parsed to numbers (type parsers in db.ts); case-insensitive Minecraft names use `lower(...)` unique indexes (`trial_uses.mc_key` stores lowercase). Inside `db.tx(fn)` use the handle `fn` gets, never the outer db (PGlite would deadlock).
- PGlite is single-process: the studio and the bot can't share a PGlite folder. Share through Postgres (DATABASE_URL).
- Vercel: set NODEJS_HELPERS=0 so the Stripe webhook gets the raw body stream; `npm run build:vercel` before `vercel deploy` so api/index.mjs is in the upload.
- The key file `~/.claude/exaroton-api-key.txt` holds notes; `loadApiKey()` regexes the token out.
- exaroton client: the console stream's "started" event isn't forwarded to the server object; `streamConsole()` listens on the stream.
- 1.21.11: spawn chunks aren't always loaded (forceload first), and gamerules are snake_case (`max_block_modifications` = 32768, `advance_time`, `advance_weather`).
- Console commands run at world spawn, so `~` means spawn. Positions are read by summoning a marker and `data get`-ing its Pos.
- Vanilla doesn't log unknown `/commands`, so the trigger is `!build` in plain chat.
- exaroton does NOT throttle commands (1000 sent at once all ran), but the console stream only carries ~25 lines/s (~250 per 10 s); extra lines are silently dropped. Anything that reads replies (probes, snapshot/clear counts, spot checks) must stay under that: see `Console.probe`/`batch`. Fast builds exceed it, so chat lines (e.g. `!stop`) can be missed mid-build.
- Replies (and exaroton's echo of each command) arrive out of order, even after a query sent later. `ask()` no longer correlates by echo; callers use reply regexes specific to their command (CLONED/FILLED), and batch probes make each reply self-identifying (the probe marker teleports to the probed coordinates).
- Changing `server.properties`: use the exaroton config API (`server.getFile("server.properties").getConfig()`, `getOptions` / `setValue` / `save`) while the server is online, then restart. Raw file PUTs returned 500 or didn't stick, and the config API 404s while offline.
- An empty 1.21 server pauses (`pause-when-empty-seconds`): `execute if loaded` never passes, though fill/clone still work. Don't wait on it for long.
- Probing ground height forceloads chunks; `scripts/forceload-reset.ts` drops all and keeps only zone + vault.
