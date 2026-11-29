'use client';

import * as React from 'react';
import { Button, Icon, Media, Select, type IconName } from '@/components/ui';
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
import { RouteWords } from './route-words';

/**
 * The best options for the places the visitor chose: one compact row per origin to destination pair,
 * cheapest whole trip first, with pairs nobody has priced yet kept in the list and said so.
 *
 * It ranks nothing itself: `rankBestOptions` owns every number and every ordering. Choosing a row
 * calls `onSelect` and does nothing else - no navigation, no search. "Compare dates" is a plain link.
 */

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

/** A destination's city and, if the imagery resolver had one, its photograph and who took it. */
export interface PlacePhoto {
  /** The airport's city, for the alt text and the monogram. */
  name: string;
  image: {
    /** Same-origin URL (`imageryUrlFor`), never a vendor host. */
    url: string;
    width: number;
    height: number;
    credit: { author: string | null; licence: string | null; pageUrl: string };
  } | null;
}

export interface BestOptionsListProps {
  /** Destination code to its city and photograph. A code with no entry gets a monogram. */
  places?: Readonly<Record<string, PlacePhoto>>;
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
  /** Origins whose price check has not answered yet: their unpriced rows say "Checking". */
  checkingOrigins?: readonly string[];
  /** Airports offered by "Return from somewhere else". Without them the control is not shown. */
  returnAirports?: readonly { value: string; label: string }[];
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
  places = {},
  checkingOrigins = [],
  returnAirports = [],
}: BestOptionsListProps) {
  const [sort, setSort] = React.useState<BestOptionsSort>(initialSort);
  const [all, setAll] = React.useState(false);
  const headingId = React.useId();

  const rows = React.useMemo(
    () => rankBestOptions({ candidates, pairs, sort, now }),
    [candidates, pairs, sort, now],
  );
  const shown = all ? rows : rows.slice(0, limit);
  // Credit exactly the photographs on screen, once per destination.
  const credits = [...new Set(shown.map((row) => row.destination))].flatMap((code) => {
    const place = places[code];
    return place?.image ? ([[code, place]] as const) : [];
  });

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
              place={places[row.destination]}
              checking={!row.priced && checkingOrigins.includes(row.origin)}
              returnAirports={returnAirports}
            />
          ))}
        </ul>
      )}

      {credits.length > 0 ? (
        <details className="text-ink-muted text-xs">
          <summary className="inline-block min-h-11 cursor-pointer py-3">
            Photograph credits
          </summary>
          <ul className="flex flex-col gap-1 pb-2">
            {credits.map(([code, place]) => (
              <li key={code}>
                {place.name}:{' '}
                <a
                  href={place.image!.credit.pageUrl}
                  rel="noopener noreferrer nofollow"
                  target="_blank"
                  className="underline underline-offset-4"
                >
                  {place.image!.credit.author ?? 'photographer not stated'}
                </a>
                {place.image!.credit.licence ? `, ${place.image!.credit.licence}` : ''}
                {', via Wikimedia'}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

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

/**
 * One state, one icon, one word, one calm colour. The icon is decoration: the word beside it is the
 * signal. A plane is a priced flight, a clock is a check in progress, a dash is no price yet.
 */
type RowState = 'priced' | 'checking' | 'none';

const STATE: Record<RowState, { icon: IconName | null; word: string }> = {
  priced: { icon: 'plane', word: 'Priced flight' },
  checking: { icon: 'clock', word: 'Checking' },
  none: { icon: null, word: 'No price yet' },
};

function StateTag({ state }: { state: RowState }) {
  const { icon, word } = STATE[state];
  return (
    <span
      data-state={state}
      className="text-tint-ink inline-flex items-center gap-1.5 text-xs font-medium"
    >
      {icon ? (
        <Icon name={icon} size={1.1} />
      ) : (
        <span aria-hidden="true" className="inline-block h-px w-3 bg-current" />
      )}
      {word}
    </span>
  );
}

/** A tier is a word in a quiet chip; its place in the list says the rest. */
function TierTag({ tier, label }: { tier: PriceTier; label: string }) {
  return (
    <span
      data-tier={tier}
      className="bg-surface-sunken text-ink-muted inline-flex items-center rounded-(--radius-pill) px-2.5 py-1 text-xs font-medium"
    >
      {label}
    </span>
  );
}

/** What the price covers, each part tagged: quoted by the airline feed, or not included. */
function Includes({ transferIncluded }: { transferIncluded: boolean }) {
  const parts: { name: string; tag: string; ok: boolean }[] = [
    { name: 'Flights', tag: 'quoted', ok: true },
    { name: 'Hotel', tag: 'excluded', ok: false },
    { name: 'Transfer', tag: transferIncluded ? 'quoted' : 'excluded', ok: transferIncluded },
  ];
  return (
    <div
      role="group"
      aria-label="What the price includes"
      className="flex flex-wrap gap-x-4 gap-y-1"
    >
      {parts.map((part) => (
        <span key={part.name} className="text-ink-muted flex items-center gap-1.5 text-xs">
          <span
            aria-hidden="true"
            className={
              'size-1.5 rounded-full ' + (part.ok ? 'bg-ink-muted' : 'border-ink-muted border')
            }
          />
          {part.name} <span className="text-ink font-medium">{part.tag}</span>
        </span>
      ))}
    </div>
  );
}

/** Fixed box either way, so a photograph arriving moves nothing. */
const THUMB = 'h-14 w-[84px] shrink-0 rounded-(--radius-control) sm:h-[72px] sm:w-[108px]';

function Thumb({ row, place }: { row: BestOptionRow; place: PlacePhoto | undefined }) {
  const city = place?.name ?? row.destination;
  if (place?.image) {
    return (
      <Media
        seed={row.destination}
        image={{
          url: place.image.url,
          alt: `Photo of ${city}`,
          width: place.image.width,
          height: place.image.height,
        }}
        className={THUMB}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      data-testid="place-monogram"
      data-tier={row.tier ?? undefined}
      className={
        THUMB +
        ' bg-surface-sunken text-ink border-border flex items-center justify-center border text-xl font-semibold'
      }
    >
      {city.charAt(0).toUpperCase()}
    </span>
  );
}

/** "07:30 to 10:45", or just the departure, or nothing: only what the offer states. */
function timeSpan(from: string | null, to: string | null): string | null {
  if (from && to) return `${from} to ${to}`;
  return from;
}

function Row({
  row,
  selected,
  onSelect,
  compareHref,
  place,
  checking,
  returnAirports,
}: {
  place: PlacePhoto | undefined;
  row: BestOptionRow;
  selected: boolean;
  onSelect: (pair: PairRef) => void;
  compareHref: (pair: PairRef) => string;
  checking: boolean;
  returnAirports: readonly { value: string; label: string }[];
}) {
  const [elsewhere, setElsewhere] = React.useState<string>('');
  const [choosing, setChoosing] = React.useState(false);
  const selectId = React.useId();

  const pair: PairRef = {
    origin: row.origin,
    destination: row.destination,
    ...(elsewhere ? { returnFrom: elsewhere } : {}),
  };
  const route = `${row.origin} to ${row.destination}`;
  const state: RowState = row.priced ? 'priced' : checking ? 'checking' : 'none';
  // Back from where the offer says; with no offer yet, the plan is to fly home from where we land.
  const returnFrom = elsewhere || row.returnFrom || (row.priced ? null : row.destination);

  const out = timeSpan(row.outboundDeparts, row.outboundArrives);
  const back = timeSpan(row.returnDeparts, row.returnArrives);

  return (
    <li
      className={
        'bg-surface-raised ease-standard duration-quick flex flex-col gap-1 rounded-(--radius-card) border p-2 shadow-(--shadow-raised) transition-[box-shadow,border-color] hover:shadow-(--shadow-card-hover) ' +
        (selected ? 'border-tint-ink' : 'border-border hover:border-border-strong')
      }
    >
      <button
        type="button"
        aria-pressed={selected}
        onClick={() => onSelect(pair)}
        className="hover:bg-surface-sunken flex min-h-11 min-w-0 flex-1 flex-row items-start gap-3 rounded-(--radius-control) p-3 text-left focus-visible:rounded-(--radius-control)"
      >
        <Thumb row={row} place={place} />
        <span className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-ink text-base font-semibold">{route}</span>
            <StateTag state={state} />
            {row.tier && row.tierLabel ? <TierTag tier={row.tier} label={row.tierLabel} /> : null}
          </span>

          {row.priced && row.total && row.perPerson ? (
            <span className="text-ink">
              <span className="text-xl font-semibold tabular-nums">{format(row.total)}</span>{' '}
              <span className="text-ink-muted text-sm tabular-nums">
                total, {format(row.perPerson)} per person
              </span>
            </span>
          ) : (
            <span className="text-ink-muted text-sm">
              {checking ? 'checking now, the price is on its way' : NO_PRICE_YET}
            </span>
          )}

          <RouteWords
            origin={row.origin}
            destination={row.destination}
            returnFrom={returnFrom}
            backTo={row.origin}
            names={place?.name ? { [row.destination]: place.name } : undefined}
          />

          {row.priced && row.departureDate && row.returnDate ? (
            <span className="text-ink-muted flex flex-col gap-0.5 text-sm">
              <span>
                {dayLabel(row.departureDate)} to {dayLabel(row.returnDate)}
                {' · '}
                {row.nights} night{row.nights === 1 ? '' : 's'}
                {' · '}
                {row.stops !== null ? stopsLabel(row.stops) : 'stops not stated'}
              </span>
              <span className="tabular-nums">
                {row.carrier ? `Airline ${row.carrier}` : 'Airline not stated'}
                {out ? ` · Out ${out}` : ''}
                {back ? ` · Back ${back}` : ''}
              </span>
              <span>{checkedAgoLabel(row.ageMs)}</span>
            </span>
          ) : null}
          {row.reason.toLowerCase() === NO_PRICE_YET.toLowerCase() ? null : (
            <span className="text-ink-muted text-xs">{row.reason}</span>
          )}
        </span>
      </button>

      {returnAirports.length > 0 ? (
        <div className="flex flex-wrap items-end gap-3 px-3">
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 underline underline-offset-4"
            aria-expanded={choosing}
            aria-controls={selectId}
            onClick={() => setChoosing((v) => !v)}
          >
            Return from somewhere else
          </Button>
          <div id={selectId} hidden={!choosing}>
            {choosing ? (
              <Select
                label={`Return airport for ${route}`}
                value={elsewhere}
                options={[{ value: '', label: 'As on the offer' }, ...returnAirports]}
                onChange={(event) => setElsewhere(event.currentTarget.value)}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-3 pt-1 pb-2">
        {row.priced ? <Includes transferIncluded={false} /> : <span />}
        {/* The one primary action on the card. Choosing the row is the card itself. */}
        <Button
          asChild
          variant={row.priced ? 'primary' : 'secondary'}
          className="min-h-11 w-full sm:w-auto"
        >
          <a href={compareHref(pair)} aria-label={`Compare dates for ${route}`}>
            {row.priced ? 'Compare dates' : 'Check once'}
          </a>
        </Button>
      </div>
    </li>
  );
}
