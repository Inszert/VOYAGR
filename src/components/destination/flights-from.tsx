import { UpdatedAgo } from '@/components/ui';

/**
 * The flight price on a destination page, or the plain statement that none is stored.
 *
 * `from` is the figure already formatted on the server (`formatWhole` of a `Money`); this draws it
 * and never computes it. With no price and a trip in the address, the page says so and says what
 * to do, instead of leaving a gap that reads as a broken page.
 */
export function FlightsFrom({
  from,
  travellers,
  ageMs,
  exclusions,
  tripKnown,
}: {
  from: string | null;
  travellers: number;
  ageMs: number | null;
  exclusions: string | null;
  tripKnown: boolean;
}) {
  if (from) {
    return (
      <div className="flex flex-col gap-1">
        <p className="text-ink-muted text-sm">
          Flights for {travellers} {travellers === 1 ? 'traveller' : 'travellers'}, from
        </p>
        <p
          key={from}
          className="voyagr-price-in text-ink text-3xl font-semibold tracking-tight tabular-nums"
        >
          {from}
        </p>
        {exclusions ? <p className="text-caution-ink text-sm font-medium">{exclusions}</p> : null}
        <UpdatedAgo ageMs={ageMs} />
      </div>
    );
  }

  if (tripKnown) {
    return (
      <p className="text-ink-muted text-sm">
        No stored price yet for this place. Search it to fetch one.
      </p>
    );
  }

  return (
    <p className="text-ink-muted text-sm">
      Open this page from a search and it shows what the trip costs for your dates.
    </p>
  );
}
