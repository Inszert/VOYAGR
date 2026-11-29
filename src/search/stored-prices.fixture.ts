import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FlightOffer } from '@/core/trip/types';
import { mapReturnItinerary, parseSearchFlight } from '@/providers/flights/kiwi-mcp';

const FIXTURE = readFileSync(
  fileURLToPath(
    new URL('../providers/mcp/fixtures/kiwi-search-flight-vie-ayt-return.raw.txt', import.meta.url),
  ),
  'utf8',
);

type Writable<T> = { -readonly [K in keyof T]: Writable<T[K]> };

/** The fixture's offer, moved to another origin and destination at a price of our choosing. */
export function offerFor(origin: string, destination: string, amount: number): FlightOffer {
  const parsed = parseSearchFlight<FlightOffer>(
    FIXTURE,
    '2026-11-01T00:00:00.000Z',
    mapReturnItinerary,
  );
  if ('failed' in parsed) throw new Error('fixture unusable');
  const offer = structuredClone(parsed.items[0]!) as Writable<FlightOffer>;
  offer.outbound.segments[0]!.origin = origin;
  offer.outbound.segments[offer.outbound.segments.length - 1]!.destination = destination;
  offer.inbound.segments[0]!.origin = destination;
  offer.inbound.segments[offer.inbound.segments.length - 1]!.destination = origin;
  offer.price.amount = amount;
  return offer;
}
