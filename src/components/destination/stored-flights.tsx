import { shortDate } from '@/lib/display-date';
import { describeAge } from '@/components/ui/updated-ago';
import type { StoredFlightRow } from '@/search/stored-flights-to';

/**
 * "Flights from Kosice and Budapest": what is already stored for this place.
 *
 * Draws rows the server read from the offers store; it computes no price and calls no provider.
 */

export interface StoredFlightsProps {
  readonly placeName: string;
  readonly rows: readonly StoredFlightRow[];
  readonly originsLabel: string;
  /** The Explore search for one pair, or for all the origins when `row` is null. */
  readonly hrefFor: (row: StoredFlightRow | null) => string;
}

function checkedAgo(ageMs: number | null): string {
  // `describeAge` says "Updated ..."; this section says "checked".
  return describeAge(ageMs)
    .replace(/^Updated/, 'Checked')
    .replace('Update time unknown', 'Check time unknown');
}

export function StoredFlights({ placeName, rows, originsLabel, hrefFor }: StoredFlightsProps) {
  return (
    <section aria-labelledby="stored-flights-heading" className="flex flex-col gap-4">
      <h2 id="stored-flights-heading" className="font-display text-ink text-2xl">
        Flights from {originsLabel}
      </h2>
      {rows.length === 0 ? (
        <p className="text-ink-muted text-sm">
          No stored flights to this place yet.{' '}
          <a className="text-ink underline underline-offset-2" href={hrefFor(null)}>
            Search it to fetch them.
          </a>
        </p>
      ) : (
        <ul className="border-border divide-border divide-y rounded-(--radius-surface) border">
          {rows.map((row) => (
            <li
              key={`${row.origin}-${row.departureDate}-${row.returnDate}`}
              className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 p-4"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="text-ink text-sm font-medium">
                  {row.originName} ({row.origin})
                </p>
                <p className="text-ink-muted text-sm">
                  {shortDate(row.departureDate)} to {shortDate(row.returnDate)}, {row.nights}{' '}
                  {row.nights === 1 ? 'night' : 'nights'}
                </p>
                <p className="text-ink-muted text-xs tabular-nums">{checkedAgo(row.ageMs)}</p>
              </div>
              <div className="flex items-center gap-4">
                <p className="text-ink text-base font-semibold tabular-nums">
                  {row.price} total for {row.travellers}{' '}
                  {row.travellers === 1 ? 'traveller' : 'travellers'}
                </p>
                <a
                  className="text-ink text-sm underline underline-offset-2"
                  href={hrefFor(row)}
                  aria-label={`Compare dates for ${row.originName} to ${placeName}`}
                >
                  Compare dates
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
