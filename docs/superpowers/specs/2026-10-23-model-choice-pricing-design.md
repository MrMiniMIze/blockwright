# Model choice and per-model pricing (design)

Date: 2026-10-23. Covers two tickets: "Test AI models for Blockwright building quality" and "Evaluate AI model
pricing and per-use costs to see how much we should charge for token usage".

## Intent

Builders on the site should choose which AI model designs their build, alongside the existing tier
(fast / detailed / masterpiece), and pay credits that depend on that choice. Christopher's rule: **we always make at
least a 3x margin, even in the worst case**, and the price the builder sees is the price they pay.

Why now: today every site build runs on gpt-6-luna (plus gpt-6-sol for furnishing), and the tier prices
(1 / 3 / 8 credits) were set when only cheap models existed. Offering stronger models (sol at ~25x luna's cost per
token, astra at ~100x) at fixed tier prices could lose money on every build.

## Goals

1. On the studio site, the builder picks a tier and a model. Each model in the picker shows its name with the credit
   price next to it, for the selected tier and the project's size.
2. The shown price is the final charge (no estimate, no settle-up afterwards).
3. Every design earns at least 3x its API cost, guaranteed by construction, not just on average.
4. Model prices are measured on the current prompt, not estimated.

## Non-goals

- No model choice in game. `!build` keeps using the default model. Revisit once account linking is proven with
  real players (`!link` already exists in trial mode, `src/trial.ts`, but is untested with a real player).
- No Claude models in the picker yet. There is no Anthropic key. The model list is config-driven so adding them
  later is a config change plus a bench run.
- No change to credit packs or their dollar prices.
- No pay-what-it-used / hold-and-settle pricing (option B, rejected by Christopher in favour of fixed prices).

## Anti-goals

- A build that costs us more than a third of what the builder paid.
- A price that changes after the builder clicks send.
- Silently sending a builder's design to a different model than the one they picked.

## Decided

### Models offered (Christopher)
Only models we have a key for: `gpt-6-luna`, `gpt-6-sol`, `gpt-6-astra`. Default: `gpt-6-luna` (my call: it is
what every build uses today).

### Pricing rule: fixed price, capped spend (option A, Christopher)
- **Price per (model, tier)** = `ceil(3 × budget ÷ 5.9¢)`, minimum 1 credit, where
  `budget = worst measured cost of one call on that model × 1.5 × calls in the tier`. 5.9¢ is the least we keep
  per credit: the Studio pack (400 for $25) after Stripe's fee, taken as 4.4% + 30¢ (2.9% standard plus 1.5% for
  international cards) (my call, from "assume the worst"). Keep the fee and the pack list in config and derive the
  floor from the cheapest pack, so a pack change moves the prices.
- **Calls per tier** (worst case, retry included): fast 2 (design + retry), detailed 3 (+ furnish),
  masterpiece 4 (+ review). This matches `designBuild` in `src/pipeline.ts` with `reviewRounds = 0`.
- **Spending budget per design** = `price × 5.9¢ ÷ 3` (the base price, before the size multiplier). Before each model call, the pipeline sets that call's
  output-token cap so the call can't cost more than what is left of the budget (input cost estimated from the
  prompt length, plus the image if any). If too little budget is left for a useful call:
  - optional passes (furnish, review, extra review rounds) are skipped, as they already are when they fail;
  - the retry pass is skipped and the first design is kept if it is usable;
  - the first design pass always runs (its cap is the largest share of the budget).
  Margin can't drop below 3x by construction. Ordinary builds will earn far more (roughly 10–60x); that is the
  accepted cost of a fixed price.
- **Size multiplier** (×1 / ×2 / ×4 by area, `priceFor` in `src/studio/designs.ts`) stays on top, as a value
  charge. Measured cost barely depends on size (a 500×500 build cost 0.4¢), so the budget is computed from the
  base price, not the multiplied one (my call: the extra is pure margin).
- **Revisions** (follow-up messages in a project) are priced the same way as new designs, with the same table and
  budget logic in `reviseBuild`. The model is picked per message, like the tier is today in `continueProject`; the
  picker stays live inside an open project and each version stores the model it used (my call).
- **Failed designs** are still refunded (existing behaviour in `metered`). We absorb their cost, which the budget caps.
  The existing per-user failure limit (`maxFailuresPerDay`) and daily design cap stay.

### Which model runs which pass (my call)
The picked model runs every pass of that design: design, retry, furnish and review. Today's detailed tier mixes
luna (design) with sol (furnish); after this change, "detailed · luna" is all-luna and "detailed · sol" is all-sol.
This keeps the label honest (anti-goal 3) and the budget simple. The bench (below) shows whether all-luna
furnishing is good enough; if not, that is a finding to bring back to Christopher, not something to patch silently.

### In-game builds (Christopher)
Stay on the default model, for every pass: in-game detailed and masterpiece become all-luna (today they furnish
and review on sol). They are charged from the default model's row of the price table, 1 / 1 / 2 (today 1 / 3 / 8);
in game there is no size multiplier today, keep it that way. Free trial builds stay fast only. Unpaid builds (free
trial builds, the non-trial bot) get the same budget as a paid build of that model and tier, so their cost is
capped too. (Christopher delegated the choice; all-luna picked over keeping the luna + sol mix at 1 / 5 / 10. If the
bench shows all-luna interiors are clearly worse, bring the mix back to him as an option.)

The `detailed` entry in `config.models` no longer picks a model for any pass; remove it or leave it unused.

### Free credits (my call, delegated by Christopher)
New accounts keep 5 free credits, spendable on any model they can afford. At 1-2 credits per luna design, that's
at least two luna masterpieces plus a fast or detailed one, worst case ~10¢ of API cost per signup. Models that cost more than the
balance stay visible in the picker but disabled, with a "buy credits" hint.

## Prerequisite: re-benchmark (ticket 1)

The final price table must come from measurements on the current prompt (v4, with block states and kits), not
from `data/bench/v8-*` (prompt v3, Oct 13). Run the six-prompt bench for each offered model and each tier
(`npm run bench`, `BENCH_SET` / `BENCH_TIER`), plus at least one large build (area > 32) and one revision per model,
and record per call: model, kind, input tokens, output tokens, cost, ms. The worst per-call cost per model feeds
the price formula. Estimated spend: a few dollars (astra masterpiece is the expensive cell). The renders double as
the quality comparison for ticket 1: save them as `data/bench/v10-<model>-<tier>.png`.

The per-token rates in `costUSD` (`src/designer.ts`) come from third-party listings. Both the bench costs and the
runtime budget are token counts times those rates, so before the price table is fixed, check the bench run's total
against OpenAI's usage dashboard for that day and correct the rates if they differ.

### Expected prices (from old measurements, to be replaced by the bench)

Worst measured per call: luna 0.33¢, sol 5.7¢, astra 20.1¢.

| Model | Fast | Detailed | Masterpiece |
|---|---|---|---|
| gpt-6-luna | 1 | 1 | 2 |
| gpt-6-sol | 9 | 14 | 18 |
| gpt-6-astra | 31 | 46 | 62 |

For reference if Claude is added later (estimates from list prices, unmeasured): Haiku 5.5 ≈ luna row,
Sonnet 5.5 ≈ sol row, Opus 5.5 ≈ 18 / 27 / 35.

## Where it touches the code

- `src/config.ts`: a model list for the studio (id, label, provider, measured worst per-call cost), the default
  model, the credit floor value (6.25¢). The price table is derived from these, not hand-typed.
  `studio.price` (1 / 3 / 8) goes away or becomes the derived default-model row.
- `src/pipeline.ts` / `src/designer.ts`: `designBuild` and `reviseBuild` take a model and a budget; `ask` takes the
  model instead of reading `config.models[provider][kind]`, and a per-call output-token cap. `costUSD` already
  has the per-token prices.
- `src/studio/designs.ts`: `priceFor(tier, r)` becomes `priceFor(model, tier, r)`; `metered`, `startProject`,
  `continueProject` take and validate the model (unknown → refuse, not default, per anti-goal 3).
  Versions store the model used.
- `src/studio/server.ts`: `/api/me` returns the full price table and model list; project endpoints accept `model`.
- `web/studio/app.html` / `app.js`: a model picker next to the tier picker; each option shows name + price; the
  send button price uses model × tier × size; disabled options when the balance is too low.
- `src/trial.ts`: in-game price from the default model's row.
- Tests: price formula (every cell ≥ 3x at worst-case budget), budget enforcement (calls stop or shrink when the
  budget runs low, never exceed it), unknown model refused, in-game price unchanged for luna.

## Left to the builder

- How the per-call token cap is computed from the remaining budget (input estimate method, rounding).
- What "too little budget for a useful call" means as a number.
- Picker layout and wording, as long as each option reads "model name · N credits".
- Whether the bench runs as one script or several.
- Database migration shape for storing the model on versions.

## Notes

- This folder is not a git repository, so the spec isn't committed.
