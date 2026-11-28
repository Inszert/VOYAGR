import { withDeadlineOr } from '@/lib/deadline';
import type { FlexDates } from './flex-dates';

/**
 * The "earlier or later" strip for the Explore page, which may never wait on a provider.
 *
 * The loader is handed in already restricted to stored prices (see `storedOnly` in
 * `day-prices.ts`), and the wait is bounded here as well: a store that never answers costs the
 * page `budgetMs` and one honest line, never the page.
 */

/** The one line the page shows when any month price is missing. */
export const MONTH_PRICES_NOTE = 'Some month prices are not available yet. Try again in a moment.';

/** What the page waits for the strip, at most. */
export const EXPLORE_FLEX_BUDGET_MS = 1500;

export interface ExploreFlex {
  readonly flex: FlexDates | null;
  /** At most one line, or null when nothing is missing. */
  readonly note: string | null;
}

export async function loadExploreFlex(
  load: (() => Promise<FlexDates | null>) | null,
  budgetMs: number = EXPLORE_FLEX_BUDGET_MS,
): Promise<ExploreFlex> {
  if (!load) return { flex: null, note: null };

  const read = await withDeadlineOr<FlexDates | null | undefined>(
    load(),
    budgetMs,
    'month prices',
    undefined,
  );
  if (!read.ok || read.value === undefined) return { flex: null, note: MONTH_PRICES_NOTE };

  const flex = read.value;
  return { flex, note: flex?.reason ? MONTH_PRICES_NOTE : null };
}
