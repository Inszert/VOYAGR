import { describe, expect, it } from 'vitest';
import { createMemoryRepositories } from '@/db/memory';
import { format } from '@/core/money';
import { loadStoredFlightPrice } from './stored-flight-price';

const trip = {
  origin: 'BUD',
  destination: 'AYT',
  departureDate: '2026-12-10',
  returnDate: '2026-12-17',
  passengers: 2,
  currency: 'EUR',
};

async function storeRow(offers: unknown, observedAt = '2026-11-29T10:00:00.000Z') {
  const repos = createMemoryRepositories();
  await repos.kiwiOffers.put({
    origin: 'BUD',
    destination: 'AYT',
    departureDate: '2026-12-10',
    returnDate: '2026-12-17',
    adults: 2,
    currency: 'EUR',
    schemaVersion: 1,
    offers,
    observedAt,
  });
  return repos.kiwiOffers;
}

describe('loadStoredFlightPrice', () => {
  it('reads the cheapest stored offer for the card trip, with its age', async () => {
    const offers = await storeRow([
      { price: { amount: 41000, currency: 'EUR' } },
      { price: { amount: 36500, currency: 'EUR' } },
    ]);
    const found = await loadStoredFlightPrice(trip, {
      offers,
      now: () => Date.parse('2026-11-29T12:00:00.000Z'),
    });
    expect(found && format(found.price)).toBe(format({ amount: 36500, currency: 'EUR' }));
    expect(found?.ageMs).toBe(2 * 3_600_000);
  });

  it('is null when nothing is stored for the trip, so the page says so', async () => {
    const offers = createMemoryRepositories().kiwiOffers;
    expect(await loadStoredFlightPrice(trip, { offers })).toBeNull();
  });

  it('is null for a stored row with no usable price, never zero', async () => {
    const offers = await storeRow([{ price: { amount: 'x', currency: 'EUR' } }]);
    expect(await loadStoredFlightPrice(trip, { offers })).toBeNull();
  });

  it('does not borrow a price stored for another party', async () => {
    const offers = await storeRow([{ price: { amount: 36500, currency: 'EUR' } }]);
    expect(await loadStoredFlightPrice({ ...trip, passengers: 1 }, { offers })).toBeNull();
  });
});
