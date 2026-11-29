'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { BestOptionsList, type PlacePhoto } from '@/components/search/best-options-list';
import type { PairRef, PricedCandidate } from '@/core/best-options';

/**
 * The best options on the Explore page, wired to the page.
 *
 * Choosing a row narrows the page to that origin and destination (`fOrigin`, `fDest`): the globe
 * selects the place and the detail below shows that pair's trips. That is a filter on the search
 * already on the page, never a new search. "Compare dates" opens the same search for that one pair.
 */

const FILTER_PARAMS = ['fOrigin', 'fDest', 'fDates', 'edit', 'returnFrom'] as const;

export interface BestOptionsBlockProps {
  candidates: readonly PricedCandidate[];
  pairs: readonly PairRef[];
  now: number;
  /** The page's current query string, without the leading "?". */
  query: string;
  /** In words: how many combinations were checked and how many are waiting. */
  summary: string;
  selected?: PairRef | null;
  places?: Readonly<Record<string, PlacePhoto>>;
  checkingOrigins?: readonly string[];
  returnAirports?: readonly { value: string; label: string }[];
}

export function BestOptionsBlock({
  candidates,
  pairs,
  now,
  query,
  summary,
  selected = null,
  places = {},
  checkingOrigins = [],
  returnAirports = [],
}: BestOptionsBlockProps) {
  const router = useRouter();

  const select = React.useCallback(
    (pair: PairRef) => {
      const params = new URLSearchParams(query);
      for (const name of FILTER_PARAMS) params.delete(name);
      params.set('fOrigin', pair.origin);
      params.set('fDest', pair.destination);
      if (pair.returnFrom) params.set('returnFrom', pair.returnFrom);
      router.push(`/explore?${params.toString()}` as never, { scroll: false });
    },
    [query, router],
  );

  const compareHref = React.useCallback(
    (pair: PairRef) => {
      const params = new URLSearchParams(query);
      for (const name of FILTER_PARAMS) params.delete(name);
      params.set('origins', pair.origin);
      params.set('destinations', pair.destination);
      if (pair.returnFrom) params.set('returnFrom', pair.returnFrom);
      return `/explore?${params.toString()}`;
    },
    [query],
  );

  return (
    <div className="flex flex-col gap-2">
      <BestOptionsList
        candidates={candidates}
        pairs={pairs}
        now={now}
        onSelect={select}
        compareHref={compareHref}
        selected={selected}
        places={places}
        checkingOrigins={checkingOrigins}
        returnAirports={returnAirports}
      />
      <p role="status" className="text-ink-muted text-sm">
        {summary}
      </p>
    </div>
  );
}
