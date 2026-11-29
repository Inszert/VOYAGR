'use client';

import { useEffect, useRef, useState } from 'react';
import { format, money } from '@/core/money';
import { RouteWords } from '@/components/search/route-words';
import { Skeleton } from '@/components/ui';
import type { RecommendationView } from '@/search/recommendations';

/**
 * The recommendation list: what is stored now, replaced when a refresh lands.
 *
 * The stored list is on screen at once. If it needs refreshing (`view.status !== 'fresh'`), `refresh`
 * runs once in the background; nothing here decides whether the MCP is called, the server does.
 * The list keeps a minimum height, and while a refresh runs the cards
 * that are not yet known are skeletons, so the page below does not move when
 * the answer arrives. Prices are formatted from integer minor units; no arithmetic happens here.
 */

export const RECOMMENDATION_ROW_COUNT = 5;
const CARD_MIN_HEIGHT_REM = 8;

export interface RecommendationsListProps {
  initial: RecommendationView;
  /** Asks the server to refresh; it makes an MCP call only if the stored list is old. */
  refresh: () => Promise<RecommendationView>;
  /** `IATA code -> name`, when known. */
  names?: Readonly<Record<string, string>>;
  /** The origin the list was made for; with it each row says the trip in words. */
  origin?: string;
}

export function RecommendationsList({ initial, refresh, names, origin }: RecommendationsListProps) {
  const [view, setView] = useState(initial);
  const [refreshing, setRefreshing] = useState(initial.status !== 'fresh');
  const started = useRef(false);

  useEffect(() => {
    if (started.current || initial.status === 'fresh') return;
    started.current = true;
    refresh()
      .then((next) => {
        setView(next);
      })
      .catch(() => undefined)
      .finally(() => {
        setRefreshing(false);
      });
  }, [initial.status, refresh]);

  const rows = view.items.slice(0, RECOMMENDATION_ROW_COUNT);
  const placeholders = refreshing ? RECOMMENDATION_ROW_COUNT - rows.length : 0;
  const note = refreshing
    ? view.status === 'missing'
      ? 'Looking for trips'
      : `Showing the last list, ${view.label}. Updating`
    : view.refreshFailed
      ? `Could not refresh. Showing the list ${view.label}`
      : view.status === 'missing'
        ? 'No recommendations yet'
        : view.label;

  const card = 'border-border bg-panel rounded-(--radius-card) border p-4';
  return (
    <section aria-labelledby="recommendations-heading" aria-busy={refreshing}>
      <h2 id="recommendations-heading" className="font-display text-ink text-[1.5rem] sm:text-2xl">
        Recommended trips
      </h2>
      <p role="status" className="text-ink-muted mt-1 text-sm">
        {note}
      </p>
      <ul
        className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
        style={{ minHeight: `${CARD_MIN_HEIGHT_REM}rem` }}
      >
        {rows.map((item) => (
          <li key={item.destination} className={`${card} flex flex-col gap-1`}>
            <span className="flex items-baseline justify-between gap-3">
              <span className="text-ink min-w-0 text-base font-semibold">
                {names?.[item.destination] ?? item.destination}
              </span>
              <span className="text-ink shrink-0 tabular-nums">
                <span className="text-ink-muted mr-1 text-xs">from </span>
                <span className="font-semibold">
                  {format(money(item.priceMinor, item.currency))}
                </span>
              </span>
            </span>
            {origin ? (
              <RouteWords
                origin={origin}
                destination={item.destination}
                returnFrom={item.returnFrom ?? null}
                names={names}
              />
            ) : null}
            <span className="text-ink-muted mt-1 text-xs">{view.label}</span>
          </li>
        ))}
        {!refreshing && rows.length === 0 ? (
          <li className="border-border text-ink-muted flex items-center rounded-(--radius-card) border border-dashed p-4 text-sm sm:col-span-2 lg:col-span-3">
            No recommended trips to show yet.
          </li>
        ) : null}
        {Array.from({ length: placeholders }, (_, index) => (
          <li key={`placeholder-${index}`} aria-hidden="true" className="h-32">
            <Skeleton className="h-full w-full rounded-(--radius-card)" />
          </li>
        ))}
      </ul>
    </section>
  );
}
