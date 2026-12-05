MINECRAFT ARCHITECT
Showcase project #01
================================================================

ONE-LINER
Type one sentence in Minecraft chat. An AI architect designs the
structure and builds it, block by block, on a real server while
players watch.

TWEET HOOK
"Typed one sentence in chat. Claude built the whole lighthouse,
block by block, on my server."

MOCKUP
mockup.html in this folder (published: https://claude.ai/artifact/StGQF2CxSaTA7XaMY8wcp1)
It shows the target experience: chat command -> blueprint ghost ->
materials list -> layer-by-layer build -> chat announcement.
The four structures in the mockup are pre-scripted; the real thing
lets Claude design any structure from a prompt.


----------------------------------------------------------------
1. WHAT WE ARE TRYING TO ACCOMPLISH
----------------------------------------------------------------
Goal: a bot that lives on one of my exaroton servers, listens for
"/build <anything>" in chat, and builds it in the world.

What "done" looks like for the video:
  - I type "/build a lighthouse on the cliff" in chat.
  - Blockwright answers in chat within a few seconds.
  - A recognizable structure (not a blob) rises from the ground,
    layer by layer, in under ~2 minutes of real time.
  - Another player reacts in chat.
  - I can record it cleanly as a timelapse from a nice camera angle.

Why this one first: it uses servers I already run, the result reads
without sound, and it turns into a series (castle next week, a
player-voted village after that).


REQUIREMENT: ANY PROMPT, NOT PRESETS
There are no pre-made structures in the real build. Claude designs
every build from the words in chat ("a treehouse with a rope bridge",
"a ramen shop", "my dog but 30 blocks tall"). The only fixed rules
are guardrails: size cap, allowed blocks, build zone.
It can also run other console commands, not just place blocks:
/fill, /clone, /time, /weather, /summon, /tp. That allows edits
("make the roof taller"), terraforming, lighting and staging the scene.


----------------------------------------------------------------
2. THE VIDEO (shot list, ~30 seconds)
----------------------------------------------------------------
  0:00  Empty cliff, server chat visible. I type the /build command.
  0:03  Blockwright replies "On it." Caption: "one sentence."
  0:05  Cut to wide orbit shot. Structure rises (timelapse, 8-16x).
  0:22  Finished build, slow orbit. Glowstone lit at dusk.
  0:26  Chat: "<friend> ok that's actually sick"
  0:28  End card: "Built by Claude + exaroton. Next: a castle?"

Recording tips:
  - Use a spectator-mode account or a camera mod for a smooth orbit.
  - Record the build at 1x and speed it up in edit.
  - Build at golden hour or dusk (/time set 12500) for the lighting.


----------------------------------------------------------------
3. HOW IT WORKS
----------------------------------------------------------------
  [Server chat]
       |  exaroton websocket, "console" stream
       v
  [Listener]  spots lines like "<Chris> !build ..."
              (later: a real /build, see "COMMANDS" below)
       |
       v
  [Claude]  tool call -> returns a BLUEPRINT (JSON)
       |      { size, palette, layers: [ [row strings...], ... ] }
       v
  [Validator]  checks size limits, block ids, keeps it inside
       |       the build zone, counts materials
       v
  [Placer]  sends commands through the exaroton API
       |    (POST /servers/{id}/command) layer by layer
       v
  [Chat]  "say" / "tellraw" messages for progress + done

How Claude designs anything (two output modes, Claude picks per build):
  1) LAYERS  - character grids, one string per row, plus a palette
     mapping characters to block ids. Best for small, detailed builds
     (a shop front, a statue). Easy to validate.
  2) PROGRAM - Claude writes a short JavaScript function that emits
     blocks with loops and math (circles, domes, spirals, bridges).
     Best for big, round or repetitive builds. Run it in a sandbox
     with a timeout and a block limit. The mockup's scripted
     lighthouse/castle are exactly this kind of function, so this
     is the path that scales to "anything".
  Both modes produce the same block list, which then goes through
  the validator and placer.

Quality loop (what makes "anything" actually look good):
  - Plan first: Claude writes a short design brief (footprint,
    height, materials, 3 signature details) before any blocks.
  - Preview: render the block list to an image (Three.js offscreen,
    like the mockup) and send it back to Claude vision.
  - Fix: Claude critiques the render and revises, max 2 rounds.
  - Only then place it on the server.
  Weak spots to expect: organic shapes (animals, faces) at small
  sizes. Fix by allowing bigger builds for those.

  {
    "name": "lighthouse",
    "palette": { "c": "cobblestone", "r": "red_concrete",
                 "w": "white_concrete", "g": "glass", ".": "air" },
    "layers": [ ["..ccc..", ".ccccc.", ...], ... ]
  }

Placing blocks, two options to decide between:
  A) One /setblock per block, grouped per layer with a small delay.
     Looks best in the video (visible block-by-block growth) but
     sends lots of API calls. Use /fill for long straight runs.
  B) Write each layer as a .mcfunction file in a datapack (exaroton
     files API), /reload, then run one function per layer on a timer.
     Far fewer API calls, still animates layer by layer.
  Start with A for the demo; switch to B if rate limits bite.


----------------------------------------------------------------
4. TECH STACK
----------------------------------------------------------------
  - Node.js / TypeScript service (runs on my machine or a small VM)
  - exaroton REST + websocket API (API key in
    ~/.claude/exaroton-api-key.txt, never committed)
  - Claude API with a single tool: submit_blueprint(blueprint)
    Models: claude-haiku-5-5 for /build, claude-sonnet-5-5 for
    /improve. Keep the model ids in config so they're easy to swap.
  - Optional later: Mineflayer bot for a visible "builder" player


----------------------------------------------------------------
5. SCOPE
----------------------------------------------------------------
MVP (the video):
  [x] Connect to the server console stream (src/exaroton.ts)
  [x] Parse chat lines (src/chat.ts)
  [x] !build command -> model -> blueprint JSON (OpenAI gpt-5.4-mini
      for now; Claude plugs in as soon as there's a key)
  [x] Validate: 31x31x45 zone, 3500 visible blocks, allowed block
      list, hidden-block culling, retry with feedback if unusable
  [x] Place layer by layer with progress (chat + actionbar bar)
  [x] !undo to clear the last build (/clone snapshot to a vault)
  [x] Test on a throwaway world first (MrMiniMize-BY14)
  [ ] Test with a real player in game (chat -> bot, watch a build)
  [ ] Record the video

Stretch (follow-up posts):
  - Real /build, /improve, /undo commands (see COMMANDS below)
  - Players vote on the next build
  - "/build" with a reference image (Claude vision)
  - Edit commands: "/build make the roof taller"
  - Village mode: several buildings + paths in one prompt
  - Interior furnishing pass


COMMANDS: !build NOW, REAL /build LATER
On vanilla, a player typing "/build ..." gets "Unknown command" and
the line never reaches the console log, so the bot can't see it.
  Now:   plain chat with a prefix: !build, !improve, !undo.
         Works on any server, reads fine on camera, no error text.
  Later: real slash commands with tab-complete and no error.
    Status: built 2026-10-14 (plugin/build/libs/architect-bridge-
    0.2.0.jar, also plot protection) and uploaded to BY14 plugins/.
    Steps left:
    1. (done) cd plugin && gradle jar
    2. Switch BY14 to Paper 1.21.11 in the exaroton panel (the
       world carries over) or make a new Paper server.
    3. (done) the jar is in BY14's plugins/ folder.
    4. In game: /build a lighthouse. The plugin logs
         [ArchitectBridge] request Chris build a lighthouse
       and broadcasts "Chris: /build a lighthouse" in gray so the
       camera sees the request. The bot treats it exactly like
       !build. !build keeps working on vanilla servers.
    What the plugin gives: /build /improve /undo /stop /stage with
    Brigadier tab-complete, an "architect.use" permission, a usage
    hint for a bare /build, and no "Unknown command" error.
  Do it after the MVP video works end to end with !build.


----------------------------------------------------------------
6. COST ESTIMATE  (~$5-15 total)
----------------------------------------------------------------
Where the money goes (prices checked Oct 2026):

  Claude API  (~$2-8 for the project)
    MODEL PLAN: Haiku 5.5 designs every build (default).
                Sonnet 5.5 handles /improve (critique + fix).
                Opus 5.5 available as an option, not the default.
    Prices per million tokens (in / out):
      Haiku 5.5   $0.10 / $0.50
      Sonnet 5.5  $2    / $10
      Opus 5.5    $4    / $20
    One build ~= 3k tokens in + 5-15k out (blueprint JSON).
      Haiku design   -> under 1 cent
      Sonnet improve -> ~$0.05-0.15 (also reads a screenshot)
      Opus (option)  -> ~$0.10-0.30
    Tuning the prompts ~= 100 Haiku designs + 30 Sonnet improves
    -> roughly $2-8. Output tokens are most of the cost, so a
    smaller blueprint (fewer, bigger ops) is cheaper.
    Watch for: Haiku builds looking blocky or off-model. If so,
    try Sonnet for big landmark builds only.

  exaroton server time  (~$2-5 for the project)
    1 credit per GB of RAM per hour, 1 credit = EUR 0.01.
    A 4 GB server = 4 credits/hour = about $0.05/hour.
    40 hours of testing and recording ~= $2.
    Storage: 10 credits/month (offset by run time).

  Everything else  $0  (Node, datapacks, OBS for recording)

  The mockup itself costs $0 extra: designing there runs on your
  own Claude plan usage, not the API.

  If left running for players:
    Server 24/7 at 4 GB ~= $30/month; on demand (it stops when
    empty) is usually a few dollars. Plus under 1 cent per Haiku
    build and ~5-15 cents per Sonnet /improve.


----------------------------------------------------------------
7. TIMELINE  (~1 week of evenings)
----------------------------------------------------------------
  Day 1  exaroton console stream + send a test /setblock   DONE
  Day 2  Blueprint schema + model call + validator            DONE
  Day 3  Placer, progress chat, /undo                         DONE
  (Days 1-3 built overnight 2026-10-13; see RUNNING below)
  Day 4  Prompt tuning: lighthouse, castle, cottage look right  DONE
         (2026-10-14: detail blocks, furniture kits, interiors,
          tiers; data/bench/v9-interiors-*.png)
         (castles fixed 2026-10-13, data/bench/v6-castles.png;
          check them in game before recording)
  Day 5  Record, edit, post


----------------------------------------------------------------
8. RISKS
----------------------------------------------------------------
  - API rate limits on commands -> batch with /fill or datapack (B)
  - Ugly builds -> give Claude a style guide + 2-3 example
    blueprints, and cap the size
  - Griefing real builds -> fixed build zone + /undo snapshot
  - Chunk not loaded -> /forceload the build zone first


----------------------------------------------------------------
THE PRODUCT (2026-10-14)
----------------------------------------------------------------
The product is called Blockwright (renamed from "Architect" on
2026-10-14; code, env vars, the plugin and folders keep the old
name). Blockwright is sold to Minecraft builders as a power tool: they
describe a build on a website, refine it in a conversation, and
download a schematic. Credits pay for it. Our exaroton server is
the free trial: each player gets a plot and watches builds go up.
Spec: docs/superpowers/specs/2026-10-14-architect-product-design.md

  Designs     106 block types with real states (stairs, slabs,
              doors, panes, lanterns...), 16 furniture kits, and
              interiors in every enterable building. Quality tiers:
              fast (1 pass), detailed (+ furnishing pass), and
              masterpiece (+ a review pass).
  Studio      web app: accounts, projects, conversation with
              versions, 3D viewer with cutaway, .schem/.nbt
              downloads, credits store (Stripe), Minecraft linking,
              "Build on my plot".
  Trial       ARCHITECT_TRIAL=on: !plot claims a 63x63 plot, builds
              go there, 3 free fast builds per player name, then
              !link CODE to spend account credits.

  Prices (src/config.ts, studio.price / studio.packs):
    fast 1 credit, detailed 3, masterpiece 8. New accounts get 5.
    Packs: 50 for $5, 120 for $10, 400 for $25.
    Model cost per design: fast ~0.15c (gpt-6-luna), detailed
    ~2c (luna + gpt-6-sol furnishing), masterpiece ~5-20c.

  Security (reviewed 2026-10-14, fixes applied and tested):
    - The store fails closed: without Stripe keys it is closed, except
      on localhost (or STUDIO_DEV_STORE=1) where packs are free for
      testing. The studio refuses to start with a key but no webhook
      secret. Refunds and disputes take the credits back.
    - Abuse limits: 3 signups per IP per day, one account per mailbox
      (+tags and Gmail dots folded), login throttles per IP and per
      account, 4 designs at once overall, 500 a day overall, a pause
      after 6 failed designs a day, price x2 / x4 for bigger areas,
      studio sizes up to 129x129.
    - CSP with hashed inline scripts, HSTS on https, request timeouts,
      link codes of 16 hex characters that expire in 15 minutes, and
      5 wrong !link tries per 10 minutes.
    - Behind a reverse proxy set STUDIO_TRUST_PROXY=1 (automatic on
      Vercel, which uses x-real-ip). Rate limits and the one-design-
      per-user lock live in the database, so any number of server
      instances (Vercel functions) can run at once.
    - BY14 has online-mode=true (checked), so names can't be spoofed.

  Not done yet (needs Christopher):
    - Stripe test mode works end to end (2026-10-14, Stripe account
      "Blockwright" in the MiniMize organization, sandbox): a $5
      checkout granted 50 credits, a refund took them back, and
      replayed events changed nothing. Test key is in
      ~/.claude/stripe-test-key.txt. Locally, run `stripe listen
      --forward-to localhost:8780/api/stripe/webhook` and start the
      studio with STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.
      For the live site: set both secrets; point
      a webhook at <site>/api/stripe/webhook for
      checkout.session.completed, checkout.session.async_payment_
      succeeded, charge.refunded and charge.dispute.created.
    - Hosting: one central website on Vercel with a Neon Postgres
      database (builders design and download there; the Minecraft
      server is only the live demo/trial). The whole site is one
      Vercel function (api/index.mjs, bundled from
      src/studio/vercel.ts by `npm run build:vercel`); vercel.json
      sends every route to it and serves nothing else (public/ is
      empty). Deploy:
        add Neon from the Vercel project's Storage tab (it sets
          DATABASE_URL, the pooled connection)
        vercel env add OPENAI_API_KEY / STRIPE_SECRET_KEY /
          STRIPE_WEBHOOK_SECRET / STUDIO_URL (https://<domain>)
          and NODEJS_HELPERS=0 (the webhook reads the raw body)
        npm run build:vercel && vercel deploy --prod
      Then point the Stripe webhook at https://<domain>/api/stripe/
      webhook. The schema creates itself on the first request.
      The bot shares accounts with the site only through the same
      Postgres: run it with DATABASE_URL set to the Neon URL (the
      unpooled one is fine). Without DATABASE_URL it keeps its own
      local PGlite database and says so in its log.
    - Plot protection: built (plugin/ ArchitectBridge 0.2.0, PlotGuard)
      and uploaded to BY14's plugins/ folder. It only runs on Paper:
      switch BY14 to Paper 1.21.11 in the exaroton panel (Software;
      the flat world carries over). Then players can only build on
      their own plot (ops can build anywhere), and /build, /plot,
      /link, /approve work as real slash commands.
    - Email (password reset, receipts) needs an email provider.


----------------------------------------------------------------
RUNNING
----------------------------------------------------------------
  Everything needs EXAROTON_SERVER_ID=<your exaroton server id>.

  npm run bot                  the Architect; listens to chat
  npm run bot -- --start       same, starting the server first
  ARCHITECT_TRIAL=on npm run bot
                               trial server mode (plots, credits)
  npm run studio               the website: http://localhost:8780
                               (database: DATABASE_URL if set, else a
                               local PGlite folder, data/pglite)
  npm run build:vercel         bundle the site for Vercel (api/index.mjs)
  npm test                     unit tests (no server, no API)
  npm run design -- "a barn"   design only, prints cost + stats
  npm run bench -- <tag>       6 fixed prompts -> data/bench/<tag>.png
                               (BENCH_SET=interiors|landmarks|castles|
                               creatures, BENCH_TIER=fast|detailed|
                               masterpiece; also writes <tag>-cut.png)
  npx tsx scripts/check-blocks.ts
                               place every block id in game, read back
  npm run simulate -- "!build a barn" "!undo"
                               drive the bot without a player

  In game:  !build [detailed|masterpiece] <anything>  (sizes like
            "64x64" or "huge", "at x y z")   !improve [note]   !undo
            !stop   !speed slow|normal|fast   !stage golden|...
            !approve / !reject (the preview link)   !plot   !link CODE
            !help (clickable list)

  World: BY14 runs the flat demo world (grass at y=64). Builds go
  where you look (or on your plot in trial mode), sit on the real
  terrain, and are previewed at http://localhost:8765 before
  anything is placed. Undo copies live underground under each site.

  Knobs (env vars): ARCHITECT_MODEL_BUILD / _IMPROVE / _DETAILED,
  ARCHITECT_PROVIDER (openai|anthropic), ARCHITECT_SPEED,
  ARCHITECT_APPROVAL (off), ARCHITECT_TRIAL (on),
  ARCHITECT_FREE_BUILDS (3), STUDIO_PORT, STUDIO_URL, DATABASE_URL
  (Postgres; else STUDIO_DB = a PGlite folder or ":memory:"),
  DATABASE_POOL_MAX (5), BLOCKWRIGHT_ROOT (where web/ and data/ are),
  STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STUDIO_DEV_STORE,
  STUDIO_TRUST_PROXY, STUDIO_MAX_CONCURRENT, STUDIO_MAX_DESIGNS_PER_DAY.


----------------------------------------------------------------
FILES
----------------------------------------------------------------
  README.txt     this plan
  src/           the bot (Node + TypeScript); CLAUDE.md has a code map
  src/studio/    the website's server: accounts, credits, payments
  web/           the shared 3D viewer and the website's pages
  scripts/       zone setup, benchmarks, simulation, presets
  data/          zone.json, builds.jsonl, renders, bench sheets
                 (local only, gitignored)
  mockup.html    interactive demo of the target experience
  CLAUDE.md      briefing Claude Code reads automatically when this
                 folder is opened (decisions, status, next step)
