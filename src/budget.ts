// What one design may spend on model calls. Each call's output cap is what's left, so a design can't cost more
// than its budget (src/pricing.ts sets budgets at a third of what the price brings in).
import { rates } from "./designer.js";

const MAX_OUTPUT = 24000;
/** Below this many output tokens a call can't finish a blueprint, so it isn't worth making. */
const MIN_USEFUL_OUTPUT = 3000;

export class Budget {
  spent = 0;
  constructor(readonly usd: number) {}

  /** No limit: for the bench, which measures what calls really cost. */
  static unlimited() { return new Budget(Infinity); }

  left() { return this.usd - this.spent; }
  spend(usd: number) { this.spent += usd; }

  /** The output-token cap this call can afford, or 0 if that's too few to be useful. */
  capFor(model: string, inputTokens: number) {
    if (this.usd === Infinity) return MAX_OUTPUT;
    const [inRate, outRate] = rates(model);
    const cap = Math.floor((this.left() - (inputTokens * inRate) / 1e6) / (outRate / 1e6));
    return cap < MIN_USEFUL_OUTPUT ? 0 : Math.min(MAX_OUTPUT, cap);
  }
}
