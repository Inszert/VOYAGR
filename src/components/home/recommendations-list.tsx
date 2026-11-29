'use client';

import { useEffect, useRef, useState } from 'react';
import { format, money } from '@/core/money';
import { RouteWords } from '@/components/search/route-words';
import { Icon, Skeleton } from '@/components/ui';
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
  /** The search the "Compare dates" link carries along (a plain record: this is a client component). */
  compareQuery?: Readonly<Record<string, string>>;
}

export function RecommendationsList({
  initial,
  refresh,
  names,
  origin,
  compareQuery,
}: RecommendationsListProps) {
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

  const card = 'border-border bg-panel rounded-(--radius-card) border';
  const hrefFor = (code: string) =>
    `/explore?${new URLSearchParams({ ...compareQuery, origins: origin ?? '', destinations: code }).toString()}`;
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
        {rows.map((item) => {
          const name = names?.[item.destination] ?? item.destination;
          return (
            <li key={item.destination} className={`${card} flex flex-col gap-3 p-4`}>
              <div>
                <h3 className="font-display text-ink text-xl leading-tight">{name}</h3>
                {origin ? (
                  <RouteWords
                    origin={origin}
                    destination={item.destination}
                    returnFrom={item.returnFrom ?? null}
                    names={names}
                  />
                ) : null}
              </div>
              <p className="text-ink flex flex-wrap items-baseline gap-x-2 tabular-nums">
                <span className="text-ink-muted text-[13px]">from</span>
                <span className="text-2xl leading-none font-semibold">
                  {format(money(item.priceMinor, item.currency))}
                </span>
              </p>
              <p className="text-ink-muted text-sm">{view.label}</p>
              <a
                href={hrefFor(item.destination)}
                className="text-accent-ink mt-auto inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline-offset-4 hover:underline"
              >
                Compare dates
                <span className="sr-only"> for {name}</span>
                <Icon name="arrow-right" size={1} className="size-4" />
              </a>
            </li>
          );
        })}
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
