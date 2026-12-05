# Blockwright

Type one sentence in Minecraft chat (`!build a lighthouse on the cliff`), an AI model designs the structure, and a bot builds it layer by layer on a real server while players watch.

![A castle designed by Blockwright, rendered by its isometric renderer](web/studio/img/castle.png)

## What it does

- **In-game bot.** Players type `!build <anything>`, `!improve <changes>`, `!undo`, `!speed slow|normal|fast` in chat. Every design is previewed on a private 3D page first; the player approves it there or with `!approve` / `!reject`.
- **Sits on real terrain.** The designer gets a height map of the spot the player is looking at; builds carve into hills and bridge small gaps instead of flattening the land.
- **Undo.** Before placing, the area is cloned into an underground vault, so `!undo` restores it exactly.
- **Web studio.** Builders prompt and refine in a conversation, view the result in 3D (with a cutaway slider), and download `.schem` (Sponge v3) or vanilla `.nbt` schematics. Credits and Stripe checkout cover model costs.
- **Trial server mode.** Each player gets a 63×63 plot; a small Paper plugin (`plugin/`) stops players breaking other people's plots.

## How it works

The model never writes coordinates or code. It answers with a JSON blueprint of shape ops (`box`, `cylinder`, `cone`, `sphere`, `ellipsoid`, `roof`, `windows`, `repeat`, `mirror`, furniture kits, …), which the bot validates and expands into a dense block grid:

```
chat  ->  parseRequest  ->  site survey (raycast, height map)
      ->  designer (OpenAI or Anthropic)  ->  JSON ops
      ->  runOps: validate, clamp to bounds and block budget, cull hidden blocks
      ->  fitToTerrain  ->  preview page  ->  approval
      ->  /fill rectangles + /setblock, bottom-up, paced per layer
```

A few choices worth knowing:

- **Ops, not raw blocks.** A few dozen ops describe thousands of blocks, so designs are cheap (about 0.1 to 1 cent each) and every block id and state is checked before anything is placed. Unknown ids fall back to stone.
- **Commands through the exaroton API.** Blocks are placed with console commands, merged into `/fill` rectangles. Builds over 49 wide are uploaded as a datapack of `.mcfunction` files and run with one `/function` call per ~3M blocks.
- **The console stream is the bottleneck.** exaroton runs every command sent but only streams ~25 console lines a second, so anything that reads replies (probes, snapshot counts, spot checks) is batched to stay under that.
- **Rendering without a browser.** `src/render.ts` draws isometric PNG previews with block shapes, procedural textures and contact shading, used for benchmarks and the studio gallery.

## Running it

Requires Node 22+ (developed on Node 26). The bot needs an [exaroton](https://exaroton.com) server (Paper or vanilla) and an API key.

```bash
npm install
cp .env.example .env     # fill in the keys you use
npm test                 # unit tests: no server, no API calls

npm run studio           # web studio at http://localhost:8780 (local PGlite DB, free dev store)
npm run design -- "a barn with a hayloft"   # design only; prints cost and stats
npm run bot              # the in-game bot; listens to chat on EXAROTON_SERVER_ID
ARCHITECT_TRIAL=on npm run bot              # trial mode: plots and credits
```

The studio deploys to Vercel as a single function: `npm run build:vercel`, then `vercel deploy` (set `DATABASE_URL`, the Stripe keys and `NODEJS_HELPERS=0` so the Stripe webhook gets the raw body).

`npm run bench -- <tag>` designs a fixed prompt set and writes a contact sheet to `data/bench/<tag>.png` for comparing models and prompt versions.

The plot plugin is a Gradle project in `plugin/` (Java 25 bytecode, Paper 26.x). Build it with `gradle build` and copy the jar into the server's `plugins/` folder.

### Configuration

All settings come from environment variables; see [`.env.example`](.env.example) for the full list. The essentials:

| Variable | Used by | |
| --- | --- | --- |
| `EXAROTON_API_KEY`, `EXAROTON_SERVER_ID` | bot | the server to build on (never defaulted) |
| `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` + `ARCHITECT_PROVIDER=anthropic` | bot, studio | the design model |
| `DATABASE_URL` | studio, trial bot | Postgres; unset uses a local PGlite folder |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | studio | payments; without them the store only works locally |

## Project layout

```
src/            bot, design pipeline, blueprint engine, placer, renderer, schematics
src/studio/     web studio: server, auth, credits ledger, Stripe, designs
web/            3D viewer (three.js) and studio pages
data/showcase/  example builds shown on the studio's /examples page
plugin/         ArchitectBridge Paper plugin (plot protection)
scripts/        one-off tools: zone setup, benchmarks, block checks
docs/           design specs and plans
mockup.html     the original single-file prototype
README.txt      the original project plan and running notes
```

Internal names (`ARCHITECT_*` variables, the `ArchitectBridge` plugin, `minecraft-architect` package) predate the Blockwright name and are kept on purpose.

## Network dependencies

The bot calls the exaroton API and the configured model provider (OpenAI or Anthropic). The studio additionally uses Stripe and, when deployed, a Postgres database. The 3D viewer loads three.js from jsDelivr.

## Notes

Blockwright is an independent project and is not affiliated with or endorsed by Mojang or Microsoft. Minecraft is a trademark of Mojang Synergies AB.

## License

[MIT](LICENSE)
