import { checkedAgoLabel } from '@/core/freshness';

/**
 * What a stage page says when it could not show live or stored prices, and why.
 *
 * Three honest states, never a spinner that outlasts the render:
 * nothing stored for these dates, a lookup that did not answer in time, and
 * stored prices old enough that their age is worth saying.
 */
export type StageNotice =
  | { readonly kind: 'none_stored' }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'aged'; readonly ageMs: number };

/** Stored prices younger than this need no remark; `UpdatedAgo` already dates them. */
export const AGED_NOTICE_AFTER_MS = 60 * 60 * 1000;

export function stageNoticeText(notice: StageNotice): string {
  switch (notice.kind) {
    case 'none_stored':
      return 'No stored prices yet for these dates. Search a destination to price a trip now.';
    case 'timeout':
      return 'Live prices did not load in time. Try again in a moment.';
    case 'aged':
      return `Prices last ${checkedAgoLabel(notice.ageMs)}.`;
  }
}

export const LOCAL_MODE_LINE =
  'Local mode: no database, prices are fetched live and kept in memory.';
