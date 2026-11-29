import type { Money } from '@/core/money';

/**
 * Which price tier a pin on the globe belongs to.
 *
 * The same three tiers, with the same thresholds, as `tiersFor` in `src/core/best-options.ts`, so
 * the globe and the best-options list never tell two stories about one price: the lowest total is
 * `cheapest`; within 10 percent of it, or in the lower 40 percent of the spread, `good_value`;
 * anything else `expensive`. Integer cross-multiplication on minor units, per currency (a spread
 * across currencies would be a guess). A pin with no price has no tier. Presentation only: the
 * figure on the pin is still the one `format` produced from the engine's `Money`.
 */
export type ChipTier = 'cheapest' | 'good_value' | 'expensive';

export const CHIP_TIER_LABEL: Record<ChipTier, string> = {
  cheapest: 'Cheapest',
  good_value: 'Good value',
  expensive: 'Expensive',
};

export function chipTiers(totals: readonly (Money | null)[]): (ChipTier | null)[] {
  const byCurrency = new Map<string, number[]>();
  for (const total of totals) {
    if (!total) continue;
    const list = byCurrency.get(total.currency) ?? [];
    list.push(total.amount);
    byCurrency.set(total.currency, list);
  }
  return totals.map((total) => {
    if (!total) return null;
    const amounts = byCurrency.get(total.currency) ?? [total.amount];
    const lo = Math.min(...amounts);
    const hi = Math.max(...amounts);
    if (total.amount === lo) return 'cheapest';
    if (total.amount * 100 <= lo * 110) return 'good_value';
    if ((total.amount - lo) * 5 <= (hi - lo) * 2) return 'good_value';
    return 'expensive';
  });
}
