import { cheapestMinor } from '@/core/cleanup/prune';
import { money, type Money } from '@/core/money';
import type { KiwiOffersKey, KiwiOffersRepository } from '@/db/repository';

/**
 * The price a flight lookup already stored for one trip: the same row the Popular right now card
 * was made from.
 *
 * A card's price comes from a stored Kiwi lookup for an exact origin, destination, pair of dates,
 * party and currency. The destination page used to read a different thing (the month calendar of
 * day prices), found nothing for that pair and drew no price, so the card promised a figure the
 * page then did not show. This reads the stored row itself, by the same key. It never calls a
 * provider; nothing stored means `null`, and the page says so in words.
 */

export interface StoredFlightPrice {
  readonly price: Money;
  /** How long ago the row was fetched, or null when its time is unreadable. */
  readonly ageMs: number | null;
}

export interface StoredFlightPriceInput {
  readonly origin: string;
  readonly destination: string;
  readonly departureDate: string;
  readonly returnDate: string;
  readonly passengers: number;
  readonly currency: string;
}

export async function loadStoredFlightPrice(
  input: StoredFlightPriceInput,
  deps: { readonly offers: KiwiOffersRepository; readonly now?: () => number },
): Promise<StoredFlightPrice | null> {
  const key: KiwiOffersKey = {
    origin: input.origin.toUpperCase(),
    destination: input.destination.toUpperCase(),
    departureDate: input.departureDate,
    returnDate: input.returnDate,
    adults: input.passengers,
    currency: input.currency.toUpperCase(),
  };

  let row;
  try {
    row = await deps.offers.get(key);
  } catch {
    // A store that cannot answer is "nothing stored" to the page, never an error page.
    return null;
  }
  if (!row) return null;

  const minor = cheapestMinor(row);
  if (minor === null) return null;

  const observed = Date.parse(row.observedAt);
  const ageMs = Number.isFinite(observed) ? Math.max(0, (deps.now ?? Date.now)() - observed) : null;

  return { price: money(minor, key.currency), ageMs };
}
