import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { money } from '@/core/money';
import type { PricedCandidate } from '@/core/best-options';
import { BestOptionsList } from './best-options-list';
import { RouteWords } from './route-words';

const NOW = Date.parse('2026-11-29T12:00:00.000Z');
const cand = (origin: string, returnFrom?: string | null): PricedCandidate => ({
  origin,
  destination: 'AYT',
  departureDate: '2027-01-18',
  returnDate: '2027-01-25',
  nights: 7,
  stops: 0,
  total: money(26200, 'EUR'),
  travellers: 2,
  transferIncluded: false,
  returnFrom,
  observedAt: '2026-11-29T10:30:00.000Z',
  providerId: 'kiwi-mcp',
});

describe('RouteWords', () => {
  it('says round trip and stored for a home origin', () => {
    render(
      <RouteWords
        origin="KSC"
        destination="AYT"
        returnFrom="AYT"
        names={{ KSC: 'Košice', AYT: 'Antalya' }}
      />,
    );
    expect(
      screen.getByText('Košice (KSC) → Antalya (AYT) · back from Antalya (AYT)'),
    ).toBeVisible();
    expect(screen.getByText('Stored: price from storage')).toBeVisible();
  });
  it('says live, not stored, for another origin', () => {
    render(<RouteWords origin="JFK" destination="AYT" returnFrom="AYT" />);
    expect(screen.getByText('Live from the flight data server (MCP), not stored')).toBeVisible();
  });
});

describe('best options rows', () => {
  it('shows the route words, the stored mark, and an honest missing return', () => {
    render(
      <BestOptionsList
        candidates={[cand('KSC', 'DLM'), cand('JFK')]}
        pairs={[]}
        now={NOW}
        onSelect={() => {}}
        compareHref={() => '/x'}
      />,
    );
    expect(screen.getByText('KSC → AYT · back from DLM to KSC')).toBeVisible();
    expect(screen.getByText('JFK → AYT · return airport not stated')).toBeVisible();
    expect(screen.getByText('Stored: price from storage')).toBeVisible();
    expect(screen.getByText('Live from the flight data server (MCP), not stored')).toBeVisible();
  });
});
