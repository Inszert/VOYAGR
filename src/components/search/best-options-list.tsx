'use client';

import * as React from 'react';
import { Badge, Button, Select, type BadgeTone } from '@/components/ui';
import {
  BEST_OPTIONS_SORTS,
  NO_PRICE_YET,
  rankBestOptions,
  type BestOptionRow,
  type BestOptionsSort,
  type PairRef,
  type PriceTier,
  type PricedCandidate,
} from '@/core/best-options';
import { checkedAgoLabel } from '@/core/freshness';
import { format } from '@/core/money';

/**
 * The best options for the places the visitor chose: one compact row per origin to destination pair,
 * cheapest whole trip first, with pairs nobody has priced yet kept in the list and said so.
 *
 * It ranks nothing itself: `rankBestOptions` owns every number and every ordering. Choosing a row
 * calls `onSelect` and does nothing else - no navigation, no search. "Compare dates" is a plain link.
 */

const TIER_TONE: Record<PriceTier, BadgeTone> = {
  cheapest: 'positive',
  good_value: 'brand',
  expensive: 'caution',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2027-01-18" to "18 Jan 2027", by reading the string; never through `Date`. */
function dayLabel(day: string): string {
  const [y, m, d] = day.split('-');
  const month = MONTHS[Number(m) - 1];
  return month && y && d ? `${Number(d)} ${month} ${y}` : day;
}

function stopsLabel(stops: number): string {
  return stops === 0 ? 'non-stop' : `${stops} stop${stops === 1 ? '' : 's'}`;
}

export interface BestOptionsListProps {
  candidates: readonly PricedCandidate[];
  /** Every pair asked about, so unpriced ones are listed too. */
  pairs: readonly PairRef[];
  /** Epoch milliseconds, supplied by the caller. */
  now: number;
  onSelect: (pair: PairRef) => void;
  /** Where "Compare dates" goes for a pair. */
  compareHref: (pair: PairRef) => string;
  initialSort?: BestOptionsSort;
  /** Rows shown before "Show all". */
  limit?: number;
  /** The pair the page is showing, if any. */
  selected?: PairRef | null;
}

export function BestOptionsList({
  candidates,
  pairs,
  now,
  onSelect,
  compareHref,
  initialSort = 'price',
  limit = 10,
  selected = null,
}: BestOptionsListProps) {
  const [sort, setSort] = React.useState<BestOptionsSort>(initialSort);
  const [all, setAll] = React.useState(false);
  const headingId = React.useId();

  const rows = React.useMemo(
    () => rankBestOptions({ candidates, pairs, sort, now }),
    [candidates, pairs, sort, now],
  );
  const shown = all ? rows : rows.slice(0, limit);

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id={headingId} className="text-ink text-lg font-semibold">
          Best options
          <span className="text-ink-muted ml-2 text-sm font-normal">{rows.length} routes</span>
        </h2>
        <Select
          label="Sort best options"
          value={sort}
          options={BEST_OPTIONS_SORTS}
          onChange={(event) => setSort(event.currentTarget.value as BestOptionsSort)}
        />
      </div>

      {rows.length === 0 ? (
        <p className="text-ink-muted text-sm">Choose where from and where to to see options.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((row) => (
            <Row
              key={row.key}
              row={row}
              selected={
                selected !== null &&
                selected.origin === row.origin &&
                selected.destination === row.destination
              }
              onSelect={onSelect}
              compareHref={compareHref}
            />
          ))}
        </ul>
      )}

      {rows.length > limit ? (
        <Button
          type="button"
          variant="secondary"
          className="min-h-11 self-start"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
        >
          {all ? 'Show top ' + limit : `Show all ${rows.length}`}
        </Button>
      ) : null}
    </section>
  );
}

function Row({
  row,
  selected,
  onSelect,
  compareHref,
}: {
  row: BestOptionRow;
  selected: boolean;
  onSelect: (pair: PairRef) => void;
  compareHref: (pair: PairRef) => string;
}) {
  const pair = { origin: row.origin, destination: row.destination };
  const route = `${row.origin} to ${row.destination}`;

  return (
    <li
      className={
        'border-border bg-surface-raised flex flex-wrap items-stretch gap-2 rounded-(--radius-card) border p-1 ' +
        (row.priced ? '' : 'opacity-70 ') +
        (selected ? 'border-tint-ink' : '')
      }
    >
      <button
        type="button"
        aria-pressed={selected}
        onClick={() => onSelect(pair)}
        className="hover:bg-surface-sunken flex min-h-11 min-w-0 flex-1 flex-col gap-1 rounded-(--radius-control) p-2 text-left"
      >
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-ink font-semibold">{route}</span>
          {row.priced && row.total && row.perPerson ? (
            <span className="text-ink">
              <span className="font-semibold">{format(row.total)}</span>{' '}
              <span className="text-ink-muted text-sm">
                total, {format(row.perPerson)} per person
              </span>
            </span>
          ) : (
            <span className="text-ink-muted text-sm">{NO_PRICE_YET}</span>
          )}
          {row.tier && row.tierLabel ? (
            <Badge tone={TIER_TONE[row.tier]}>{row.tierLabel}</Badge>
          ) : null}
        </span>
        {row.priced && row.departureDate && row.returnDate ? (
          <span className="text-ink-muted text-sm">
            {dayLabel(row.departureDate)} to {dayLabel(row.returnDate)}
            {' · '}
            {row.stops !== null ? stopsLabel(row.stops) : ''}
            {' · '}
            {row.nights} night{row.nights === 1 ? '' : 's'}
            {' · '}
            {checkedAgoLabel(row.ageMs)}
          </span>
        ) : null}
        <span className="text-ink-muted text-xs">{row.reason}</span>
      </button>
      <Button asChild variant="ghost" className="min-h-11 self-center">
        <a href={compareHref(pair)} aria-label={`Compare dates for ${route}`}>
          {row.priced ? 'Compare dates' : 'Check once'}
        </a>
      </Button>
    </li>
  );
}
