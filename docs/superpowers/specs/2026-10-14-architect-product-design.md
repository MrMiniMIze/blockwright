# Minecraft Architect as a product: design

Date: 2026-10-14. Status: approved in conversation (pieces 1-2 in detail; the rest decided under Christopher's
"do everything for the overarching goal" go-ahead). Not committed: the project isn't a git repository yet.

## Goal

Sell AI building help to Minecraft builders. Builders prompt on a website, keep a conversation going to refine a
design, and download a schematic to paste into their own worlds. Credits pay for it: a few free, then packs. The
revenue covers API and hosting with margin. Our exaroton server is the free trial: each player gets a plot and the
bot builds there in front of them. Pitch: the AI does the heavy lifting so builders can work faster and lazier;
the builder stays the customer and the decision maker.

Success: designs with real detail and furnished interiors that a builder would keep; a builder can go from prompt
to downloaded schematic in a few minutes without help; every paid action is metered in credits.

## Pieces, in build order

1. Better designs: detail blocks, furniture kits, interiors, quality tiers.
2. Schematic export: WorldEdit `.schem` (Sponge v3) and vanilla structure `.nbt`.
3. Web studio: accounts, prompt conversation with 3D viewer, credits, payments, downloads.
4. Trial server: plots per player, account linking, trial credits.

## 1. Better designs

### Detail blocks

About 40 new short ids next to the existing 48 full blocks, each with a kind that decides its states:

| Kind | Ids | States |
|---|---|---|
| stairs | oak/spruce/dark_oak/stone/cobble/sand/deepslate/quartz `_stairs` | facing, half |
| slab | same materials `_slab` | half (bottom/top/double) |
| door | oak_door, spruce_door, iron_door | facing, open (two blocks: lower/upper) |
| trapdoor | oak_trapdoor, spruce_trapdoor | facing, half, open |
| fence / wall / pane | oak_fence, spruce_fence, cobble_wall, stone_wall, glass_pane, iron_bars | none (they connect on their own) |
| lantern | lantern (+ hanging) | hanging |
| facing blocks | chest, barrel, furnace, smoker, anvil | facing |
| plain details | torch, candle, flower_pot, bookshelf, crafting_table, cauldron, chain, carpet colors | none |
| log axis | log, sprucelog | axis (y default, x, z) |

States in ops: `facing` = front/back/left/right relative to the build (front faces the player); for stairs it is
the direction the stair climbs toward. `half` = top/bottom, `open` = true/false, `hanging` = true/false,
`axis` = x/y/z. Invalid states are ignored with a warning count. The bot converts relative facings to
north/south/east/west after turning the build toward the player.

Grid: a second Uint8Array holds each cell's state (2 bits facing, 2 bits half, 1 bit open, 1 bit hanging,
2 bits axis). Detail blocks are see-through for culling, don't hold water, and only merge into fills with cells of
the same block and state.

### Furniture kits

`{"op":"furniture","item":"bed","at":[x,y,z],"facing":"left","wood":"spruce","color":"red","size":[w,d]}` with
`at` on the floor (the floor block is at y-1). Kits: table, chair, bench, sofa, rug, fireplace, bed, wardrobe,
nightstand, bookshelf, desk, kitchen, storage, chandelier, plant, staircase. Unknown items are skipped and counted;
later ops win on overlap; a kit that would be clipped by the area edge is dropped whole.

### Prompt and tiers

The style guide gets interior rules: every enterable building has floors, rooms with a purpose, lighting, a way
between floors, and furniture from kits; facades use stairs/slabs/trapdoors/panes for depth. Examples are updated
to use detail blocks and kits.

Tiers (the player or site picks; default fast):
- fast: one design pass (today's flow).
- detailed: design pass, then a furnishing pass that gets the shell plus a room list and returns furniture/decor
  ops that are appended.
- masterpiece: detailed, then one render-and-review pass.

The visible-block cap rises from 3500 to 8000 for normal-size builds (placement is merged fills now).

Renders and the 3D preview gain a cutaway (hide everything above a chosen layer) so interiors can be judged.

## 2. Schematic export

`src/schematic.ts`: blueprint grid → Sponge schematic v3 (`.schem`, gzip NBT, palette of block-state strings,
varint data, DataVersion read from the server's level.dat and cached) and vanilla structure `.nbt` (palette +
block list). Exported in the build's own orientation: front faces south (+z). Air cells are omitted (structure)
or written as air (schem). The .nbt format is verified in game with `/place template`.

## 3. Web studio

One Node/TypeScript server (no framework), SQLite via `node:sqlite`, static pages with three.js from a CDN.

- Accounts: email + password (scrypt), session cookie. New accounts get starter credits (5).
- Projects: a prompt plus options (size, tier); each message in the conversation produces a new version
  (design or revise with the note); versions are listed and each can be viewed, downloaded, or sent to a plot.
- Viewer: the approval page renderer, plus a cutaway slider.
- Credits: a ledger table (grants, purchases, charges, refunds). Charges by tier: fast 1, detailed 3, masterpiece
  8; refunded automatically if the design fails. Balance can't go below zero.
- Payments: Stripe Checkout (REST, secret key from env) for credit packs (e.g. 50 for $5, 120 for $10, 400 for
  $25); a webhook with signature verification grants credits once per session id. Without a Stripe key the store
  runs in dev mode and grants packs directly, clearly labelled.
- Downloads: .schem and .nbt for any version the account owns, free.
- Model per tier from config (fast: gpt-6-luna, detailed/masterpiece: gpt-6-sol by default).

Out of scope for now: public gallery, teams, email verification, password reset by email (needs an email
provider), deployment. Deploying publicly and creating real Stripe products are outward-facing and wait for
Christopher.

## 4. Trial server with plots

- The flat world gets a grid of plots (64x64 with 6-block paths), claimed in order by `!plot`.
  The bot teleports the player there and outlines the plot.
- On the trial server, builds go to the player's own plot (area clamped to the plot); building elsewhere is refused.
- Trial credits: players without a linked account get 3 free builds; `!link <code>` (code shown on the site)
  links a Minecraft name to an account, after which in-game builds spend that account's credits.
- Vanilla has no plot protection; a Paper plot plugin is the later fix and is noted, not built.

## Testing

Unit tests for block states and rotation, kits (expansion, rotation, clipping), the state layer through fills,
schematic encoding (decode round trip), credits ledger rules, Stripe webhook signature check, plot allocation,
and the studio API (auth, charge/refund, ownership). Live checks on BY14: doors/beds/stairs place correctly in all
four orientations, a structure .nbt pastes with `/place template`, a furnished build end to end.
