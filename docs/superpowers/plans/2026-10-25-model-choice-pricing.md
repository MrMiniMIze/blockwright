# Model Choice and Per-Model Pricing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Studio builders pick a model next to the tier, each model shows a fixed credit price, and every design is held to at least 3x its API cost by a per-design spending budget.

**Architecture:** A new pure module `src/pricing.ts` derives every price from three inputs in config: each model's worst measured per-call cost, the tier's worst-case call count, and the least we keep per credit after Stripe fees. A `Budget` object travels through `designBuild` / `reviseBuild` into each model call, which caps that call's output tokens to what is left; optional passes are skipped when it runs dry. The studio API and UI read the derived price table; the in-game bot uses the default model's row.

**Tech Stack:** TypeScript (ESM, tsx), `node:test` + `node:assert/strict`, Postgres/PGlite via `src/studio/db.ts`, plain JS front end in `web/studio/`.

**Spec:** `docs/superpowers/specs/2026-10-23-model-choice-pricing-design.md`

## Global Constraints

- Offered models: `gpt-6-luna` (default), `gpt-6-sol`, `gpt-6-astra`. No Claude models in the list.
- Price per (model, tier) = `max(1, ceil(3 × worstCallUSD × 1.5 × CALLS[tier] ÷ creditFloorUSD))`.
- `CALLS = { fast: 2, detailed: 3, masterpiece: 4 }`.
- `creditFloorUSD` = min over packs of `(cents × (1 − 0.044) − 30) ÷ credits ÷ 100` = 0.059 with today's packs (Studio pack).
- Budget per design = `basePrice × creditFloorUSD ÷ 3` (base price, before the size multiplier).
- Size multiplier stays: ×1 for r ≤ 15, ×2 for r ≤ 32, ×4 above. Studio only; in game has none.
- The picked model runs every pass (design, retry, furnish, review). Unknown model ids are refused, never defaulted.
- In-game builds use the default model for every pass and are charged its row (1 / 1 / 2 with today's numbers).
- Starter credits stay 5. Per-call output cap never exceeds the existing 24000.
- Seed `worstCallUSD` (until Task 4 measures it): luna 0.0033, sol 0.057, astra 0.201.
- This folder is not a git repository: where a step would commit, run `npm test && npm run typecheck` instead. Don't commit.

## Review Focus

1. **Floating-point ceilings.** A price whose exact value is an integer (e.g. 3 × budget ÷ floor = 2.0000000001) must not round up a credit. Expected: prices match the Global Constraints table exactly. Test in Task 1.
2. **Budget too small for the first pass.** A huge prompt (a revision with a big blueprint and an image) on the cheapest budget. Expected: the first pass still runs with whatever cap is affordable, or the design fails cleanly and is refunded; spend never exceeds the budget by more than one call's input-estimate error. Test in Task 2.
3. **A stale or hand-edited request.** The browser sends `model: "gpt-6-astra "` or a model removed from config, or omits `model`. Expected: unknown → 400 with a clear message and no charge; omitted → default model. Test in Task 3.
4. **Old versions without a model.** Projects created before this change have `versions.model = NULL`. Expected: they still load, view and download; the UI shows no model for them. Test in Task 3.
5. **Balance below every non-default price.** A new account with 5 credits on a 4× size project. Expected: send button and picker show the multiplied price, unaffordable options are disabled, and the server refuses with 402 even if the UI is bypassed. Server test in Task 3; UI checked in Task 6.

---

### Task 1: Pricing module

**Files:**
- Create: `src/pricing.ts`
- Modify: `src/config.ts` (studio section)
- Test: `src/pricing.test.ts` (add it to the `test` script glob, which already matches `src/*.test.ts`)

**Interfaces:**
- Produces:
  - `config.studio.models: { id: string; label: string; worstCallUSD: number }[]` with labels `"GPT-6 Luna"`, `"GPT-6 Sol"`, `"GPT-6 Astra"`; `config.studio.defaultModel = "gpt-6-luna"`; `config.studio.stripeFee = { pct: 0.044, cents: 30 }`. Remove `config.studio.price`.
  - `CALLS: Record<Tier, number>`
  - `creditFloorUSD(): number`
  - `basePrice(model: string, tier: Tier): number` (throws on unknown model)
  - `sizeMultiplier(r: number): 1 | 2 | 4`
  - `budgetUSD(model: string, tier: Tier): number`
  - `priceTable(): Record<string, Record<Tier, number>>`
  - `isStudioModel(id: string): boolean`

- [ ] **Step 1: Write the failing tests** in `src/pricing.test.ts`:
  - `creditFloorUSD()` ≈ 0.059 (`Math.abs(x - 0.059) < 1e-9`).
  - `priceTable()` deep-equals `{ "gpt-6-luna": { fast: 1, detailed: 1, masterpiece: 2 }, "gpt-6-sol": { fast: 9, detailed: 14, masterpiece: 18 }, "gpt-6-astra": { fast: 31, detailed: 46, masterpiece: 62 } }`.
  - For every model and tier: `basePrice × creditFloorUSD() ≥ 3 × worstCallUSD × 1.5 × CALLS[tier] - 1e-12` (the margin rule).
  - `budgetUSD(m, t) * 3 <= basePrice(m, t) * creditFloorUSD() + 1e-12`.
  - `[sizeMultiplier(15), sizeMultiplier(16), sizeMultiplier(32), sizeMultiplier(33)]` deep-equals `[1, 2, 2, 4]`.
  - `assert.throws(() => basePrice("gpt-9", "fast"))`.
  - Ceiling guard: with a model whose exact price is an integer (temporarily push `{ id: "t", label: "T", worstCallUSD: 0.059 * 2 / 9 }` onto `config.studio.models`, i.e. fast = exactly 2), `basePrice("t", "fast") === 2`; remove it after.

- [ ] **Step 2: Run to verify they fail**
  Run: `node --import tsx --test src/pricing.test.ts`
  Expected: FAIL, cannot find module `./pricing.js`.

- [ ] **Step 3: Implement `src/pricing.ts` and the config fields.** Ceil with a tolerance: `Math.ceil(x - 1e-9)`. `Tier` comes from `./pipeline.js` (type-only import, so no cycle at runtime).

- [ ] **Step 4: Run to verify they pass**
  Run: `node --import tsx --test src/pricing.test.ts`
  Expected: PASS. Then `npm run typecheck`: it will fail where `config.studio.price` was used (`designs.ts`, `server.ts`, `trial.ts`); Tasks 3 and 5 fix those. Leave them failing only if you are continuing straight into Task 2; otherwise point those three call sites at `priceTable()[config.studio.defaultModel]` as a stopgap.

---

### Task 2: Budget and per-call model and cap in the designer

**Files:**
- Create: `src/budget.ts`
- Modify: `src/designer.ts` (`DesignError` codes, `costUSD` rates, `callOpenAI`, `callAnthropic`, `ask`, `design`, `improve`, `improveDetailed`, `furnish`, `review`)
- Test: `src/budget.test.ts`

**Interfaces:**
- Consumes: `budgetUSD` from Task 1.
- Produces:
  - `class Budget { constructor(usd: number); static unlimited(): Budget; readonly usd: number; spent: number; left(): number; spend(usd: number): void; capFor(model: string, inputTokens: number): number }`. `capFor` returns the output-token cap this call can afford: `min(24000, floor((left − inputTokens × inRate) ÷ outRate))`, or `0` when that is below `MIN_USEFUL_OUTPUT = 3000`. `unlimited()` always returns 24000.
  - `rates(model: string): [inPerM: number, outPerM: number]` exported from `designer.ts` (the table now inside `costUSD`; `costUSD` uses it).
  - `estimateInputTokens(prompt: string, hasImage: boolean): number` = `ceil(prompt.length / 3) + (hasImage ? 1600 : 0)` (deliberately high: ~4 chars per token in practice).
  - `interface CallOpts { model?: string; budget?: Budget }` and `DesignError` code `"budget"` with the friendly message `"That design ran out of its budget."`.
  - Every designer entry point takes `call?: CallOpts` as its last parameter: `design(want, feedback?, lim?, terrain?, call?)`, `improve(want, prev, note?, image?, lim?, terrain?, call?)`, `improveDetailed(...same, call?)`, `furnish(want, shell, floors, image?, lim?, call?)`, `review(want, prev, image?, lim?, terrain?, call?)`.
  - `ask(kind, prompt, image, call)`: model = `call?.model ?? config.models[config.provider][kind]`; provider from the model id (`claude-` prefix → anthropic, else openai); cap = `call?.budget ? budget.capFor(model, estimateInputTokens(prompt, !!image)) : 24000`; cap 0 → throw `DesignError("budget", ...)` without calling the API; after the call, `budget.spend(costUSD(model, usage))` (also when the reply then fails to parse, since we paid for it). `callOpenAI` / `callAnthropic` take `maxTokens` and send it as `max_completion_tokens` / `max_tokens`.

- [ ] **Step 1: Write the failing tests** in `src/budget.test.ts` (pure, no API calls):
  - `new Budget(0.01).capFor("gpt-6-luna", 8000)` = `24000` (plenty left).
  - `new Budget(0.177).capFor("gpt-6-sol", 8000)` is within 1 of `16100` (`(0.177 − 8000 × 2e-6) ÷ 10e-6`, floored; float division may land on 16099).
  - After `b.spend(0.17)` on `new Budget(0.177)`, `b.capFor("gpt-6-sol", 8000)` = `0` (below 3000).
  - `Budget.unlimited().capFor("gpt-6-astra", 1e6)` = `24000`.
  - `estimateInputTokens("x".repeat(3000), true)` = `2600`.
  - `rates("gpt-6-sol")` deep-equals `[2, 10]`; `costUSD("gpt-6-sol", { input: 1e6, output: 0 })` = `2`.
  - Review Focus 2: `new Budget(budgetUSD("gpt-6-luna", "fast")).capFor("gpt-6-luna", estimateInputTokens("x".repeat(180000), true))` is > 0 (the first pass of the cheapest design still runs with a 60k-token prompt).

- [ ] **Step 2: Run to verify they fail**
  Run: `node --import tsx --test src/budget.test.ts`
  Expected: FAIL, cannot find module `./budget.js`.

- [ ] **Step 3: Implement `src/budget.ts` and the designer changes** listed in Interfaces. `budget.ts` imports `rates` from `designer.ts`; keep `designer.ts` from importing `budget.ts` at runtime (type-only import) to avoid a cycle.

- [ ] **Step 4: Run to verify they pass**
  Run: `node --import tsx --test src/budget.test.ts && npm test`
  Expected: PASS, and the existing suite still passes (`studio.test.ts`'s invalid key still fails with a refund).

---

### Task 3: Pipeline takes model and budget; studio prices by model

**Files:**
- Modify: `src/pipeline.ts` (`DesignOptions`, `Result.steps`, `designBuild`, `reviseBuild`)
- Modify: `src/studio/designs.ts` (`priceFor`, `metered`, `startProject`, `continueProject`, `saveVersion`, `projectView`, `VersionRow`)
- Modify: `src/studio/db.ts` (versions schema)
- Modify: `src/studio/server.ts` (`me`, the two project POST routes)
- Test: `src/studio/studio.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces:
  - `DesignOptions` gains `model?: string; budget?: Budget`. Inside both pipelines: `model = opts.model ?? config.studio.defaultModel`, `budget = opts.budget ?? new Budget(budgetUSD(model, tier))`, and every designer call gets `{ model, budget }`. `reviseBuild` uses `improve` for fast and `improveDetailed` for the others as today; both now run on `model`.
  - Retry pass: wrapped so a `DesignError` with code `"budget"` keeps the first design. Furnish, review and extra review rounds already swallow errors; leave that.
  - `Result.steps[]` entries gain `input: number; output: number` (token counts), for the bench.
  - `priceFor(model: string, tier: Tier, r: number): number` = `basePrice(model, tier) × sizeMultiplier(r)`.
  - `modelOf(m: unknown): string`: `undefined`/`null`/`""` → `config.studio.defaultModel`; a string that passes `isStudioModel` → itself; anything else → `StudioError(400, "That model isn't available. Reload the page and pick another.")`.
  - `startProject(db, user, prompt, tier0, model0)` and `continueProject(db, user, projectId, note, tier0, model0)`; `metered(db, user, model, tier, r, note, fn)`; the ledger note reads `` `${tier} design (${model}): ...` ``.
  - `versions.model TEXT` (nullable): add it to the `CREATE TABLE` and add `ALTER TABLE versions ADD COLUMN IF NOT EXISTS model TEXT;` to `SCHEMA` after the table, so existing databases (Neon) migrate on start. `saveVersion` writes it; `projectView` selects it.
  - `/api/me` returns `prices: priceTable()`, `models: config.studio.models.map(({ id, label }) => ({ id, label }))`, `defaultModel`. `POST /api/projects` and `POST /api/projects/:id/messages` pass `body.model`.

- [ ] **Step 1: Update and add tests** in `src/studio/studio.test.ts`:
  - Replace the `priceFor` assertion with `[priceFor("gpt-6-luna", "fast", 15), priceFor("gpt-6-luna", "fast", 32), priceFor("gpt-6-sol", "detailed", 64)]` deep-equals `[1, 2, 56]`.
  - In the refund test: the masterpiece request now sends `model: "gpt-6-sol"` and expects 402 ("sol masterpiece costs 18, the account has 5"); the detailed request (luna) still fails with 502 and refunds to 5.
  - New test "models: unknown is refused, omitted is the default, prices come from the table": `/api/me` body has `defaultModel === "gpt-6-luna"`, `models.length === 3`, `prices["gpt-6-astra"].masterpiece === 62`; `POST /api/projects` with `model: "gpt-6-astra "` → 400 and the balance is still 5; with `model: "gpt-6-sol", tier: "fast"` and a 4× size prompt (`"a 100 by 100 castle"`) → 402.
  - Review Focus 4: insert a version row without `model` (as `trial.test.ts` does), then `GET /api/projects/:id` → 200 and that version's `model` is `null`.

- [ ] **Step 2: Run to verify they fail**
  Run: `node --import tsx --test src/studio/studio.test.ts`
  Expected: FAIL on the new assertions (wrong `priceFor` arity, no `models` in `/api/me`).

- [ ] **Step 3: Implement** the Interfaces above.

- [ ] **Step 4: Run to verify they pass**
  Run: `npm test && npm run typecheck`
  Expected: PASS (except `trial.ts` if Task 1's stopgap wasn't applied; Task 5 fixes it).

---

### Task 4: Re-benchmark (ticket 1) and set the measured prices

**Files:**
- Modify: `scripts/bench.ts`
- Modify: `src/config.ts` (`worstCallUSD` values, after the run)
- Modify: `src/pricing.test.ts` (expected table, after the run)
- Output: `data/bench/v10-<model>-<tier>.png`, `-cut.png`, `.json`

**Interfaces:**
- Consumes: `designBuild` / `reviseBuild` options and `Result.steps[].input/output` from Task 3; `Budget.unlimited()` from Task 2.

- [ ] **Step 1: Extend the bench.** `BENCH_MODEL` env picks the model (default `config.studio.defaultModel`); pass `{ model, tier, budget: Budget.unlimited() }` so the bench measures raw cost. Add `BENCH_SET=pricing`: the six default prompts plus `"a 100 by 100 castle with interiors"` (large build). With `BENCH_REVISE=1`, after each design also run `reviseBuild(want, blueprint, "make it taller and add more detail", { model, tier, budget: Budget.unlimited() })` and record its steps. Print per call: kind, model, input tokens, output tokens, cost, ms. Print the worst single-call cost of the run last, as `worst call $X`. Fix the final summary line to print the bench's model instead of `config.models[...].build`.

- [ ] **Step 2: Check the script without spending.** Run `OPENAI_API_KEY=sk-invalid BENCH_MODEL=gpt-6-sol BENCH_SET=pricing npm run bench -- dry`. Expected: every row prints `ERROR` (auth), no crash. Delete the `data/bench/dry*` files it wrote.

- [ ] **Step 3: Confirm the spend with Christopher, then run.** Estimated cost about $10 in total (astra detailed and masterpiece dominate). For each model in `gpt-6-luna gpt-6-sol gpt-6-astra` and each tier in `fast detailed masterpiece`: `BENCH_MODEL=<m> BENCH_TIER=<t> BENCH_SET=pricing BENCH_REVISE=1 npm run bench -- v10-<m>-<t>`. Record each run's total and `worst call`.

- [ ] **Step 4: Reconcile with OpenAI.** Sum the nine run totals and ask Christopher for that day's spend on OpenAI's usage dashboard. If they differ by more than 10%, correct the luna, sol and astra rates in `rates()` (`src/designer.ts`) by the ratio, and rescale the recorded costs.

- [ ] **Step 5: Set prices.** For each model, `worstCallUSD` = the worst single call across its three tiers' runs (revisions included). Update `config.studio.models` and the expected table in `src/pricing.test.ts`, and keep the per-cell margin test. Run `npm test`. Expected: PASS.

- [ ] **Step 6: Write up ticket 1.** Add a short "Bench v10 (2026-10-xx)" note to README "RUNNING"/bench section: per-model quality from the sheets (does all-luna detailed furnish acceptably vs. sol?), cost, time, and the resulting price table. If all-luna interiors are clearly worse than today's luna + sol, flag that to Christopher (spec: in-game mix option).

---

### Task 5: In-game charges from the default model's row

**Files:**
- Modify: `src/trial.ts` (`pay`)
- Modify: `src/bot.ts` (the `designBuild` call: pass `model: config.studio.defaultModel` explicitly)
- Test: `src/trial.test.ts`

**Interfaces:**
- Consumes: `basePrice` (Task 1), `DesignOptions.model` (Task 3).

- [ ] **Step 1: Update the test.** In "a linked account pays with credits and gets refunds": after `pay(db, "Alex", "detailed")` the balance is `5 - basePrice("gpt-6-luna", "detailed")` (4 with seed values), refund restores 5, and the loop that drains the account runs `5` fast builds then expects the `has 0` error. Add, between the refund and that loop: `pay(db, "Alex", "masterpiece")` leaves `5 - basePrice("gpt-6-luna", "masterpiece")`, then `refundPayment` restores 5. Free trial builds stay fast only (existing assertion).

- [ ] **Step 2: Run to verify it fails**
  Run: `node --import tsx --test src/trial.test.ts`
  Expected: FAIL (balance 2, not 4).

- [ ] **Step 3: Implement.** `pay` uses `basePrice(config.studio.defaultModel, tier)`, no size multiplier. The bot passes the default model; its budget is the pipeline default (Task 3), so unpaid trial builds are capped too.

- [ ] **Step 4: Run to verify it passes**
  Run: `npm test && npm run typecheck`
  Expected: PASS, typecheck clean.

---

### Task 6: Model picker on the site

**Files:**
- Modify: `web/studio/app.html` (compose form, next to `fieldset.tiers`)
- Modify: `web/studio/app.js` (`render me`, `updateSend`, send handler, store pack copy, version meta line)
- Modify: `web/studio/studio.css` (only if the picker needs it)

**Interfaces:**
- Consumes: `/api/me` `{ prices, models, defaultModel, credits }` and `versions[].model` from Task 3.

- [ ] **Step 1: Picker.** A `fieldset.models` of radio inputs `name="model"`, built from `state.me.models`, default checked = `defaultModel`. Each label reads `<b>{label}</b><span>{N} credits</span>`, N = `prices[model][tier] × sizeMultiplier(r)` for the selected tier and the open project's size (1× before a project exists). Tier labels (`pFast` etc.) show the selected model's prices. Re-render both on tier, model or project change.

- [ ] **Step 2: Affordability.** An option whose N exceeds `state.me.credits` is `disabled`, with a small "Buy credits" link that opens the store. If the checked option becomes unaffordable, check the default model if that's affordable; otherwise leave it and let the send button open the store as today.

- [ ] **Step 3: Send and copy.** The send button uses the same N. Send `model` with `tier` in both POSTs. The store's "About N detailed builds" uses `prices[defaultModel].detailed`. Version meta lines show the model label when `v.model` is set. Delete the duplicated size-multiplier expression in `updateSend` in favour of one `sizeMultiplier(r)` helper in `app.js` mirroring `src/pricing.ts`.

- [ ] **Step 4: Check it in the browser.** Run `npm run studio`, sign up a fresh account (5 credits) in dev store mode, and verify: luna shows 1 / 1 / 2 across the tiers; sol and astra are disabled with "Buy credits"; after a dev-store Starter pack (55 credits) sol is enabled at 9 / 14 / 18 and astra at 31 / 46 (masterpiece 62 disabled); a fast luna design completes and its version shows "GPT-6 Luna". Then `npm test`. Expected: PASS.

---

### Task 7: Deploy

- [ ] **Step 1:** Christopher approves deploying (it changes live prices on https://blockwright-nine.vercel.app).
- [ ] **Step 2:** `npm run build:vercel && vercel deploy --prod`. Expected: the deploy succeeds; `/api/me` on the live site returns `models` and the measured `prices`; an existing project from before the change still opens (Review Focus 4, on Neon).
- [ ] **Step 3:** Update the project CLAUDE.md status: models offered, pricing rule, where prices come from (`src/pricing.ts`, `config.studio.models`), and the bench v10 result.
