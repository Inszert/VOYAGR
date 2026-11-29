import { isHomeAirport } from './home-airports';

/**
 * A trip's route, in words, as a round trip, and where its price comes from. Pure: no clock, no
 * network. The return airport is read from the offer and never assumed: when the offer does not say,
 * the words say so.
 */

export interface RouteWordsInput {
  /** Where the outbound flight leaves from. */
  origin: string;
  /** Where the outbound flight lands. */
  destination: string;
  /**
   * Where the way back leaves from. `null` or undefined means the offer did not state it; it is
   * never defaulted to the destination.
   */
  returnFrom?: string | null;
  /** True for a one-way fare: there is no way back to name. */
  oneWay?: boolean;
  /** Where the way back lands, when it is worth saying ("back to BTS"). Usually the origin. */
  backTo?: string | null;
  /** Optional city names by airport code, for "Antalya (AYT)". */
  names?: Readonly<Record<string, string>>;
}

export type RouteStorage = 'stored' | 'live';

export interface RouteWords {
  /** "Kosice (KSC) → Antalya (AYT) · back from Antalya (AYT)" */
  route: string;
  storage: RouteStorage;
  /** The storage line, in words. */
  storageText: string;
}

export const STORED_TEXT = 'Stored: price from storage';
export const LIVE_TEXT = 'Live from the flight data server (MCP), not stored';

function place(code: string, names: Readonly<Record<string, string>> | undefined): string {
  const c = code.trim().toUpperCase();
  const name = names?.[c] ?? names?.[code];
  return name ? `${name} (${c})` : c;
}

export function describeRoute(input: RouteWordsInput): RouteWords {
  const { names } = input;
  const out = `${place(input.origin, names)} → ${place(input.destination, names)}`;
  const back = input.returnFrom?.trim();

  let tail: string;
  if (input.oneWay) tail = 'one way, no return';
  else if (back) {
    const to = input.backTo?.trim();
    const same = back.toUpperCase() === input.destination.trim().toUpperCase();
    if (to && same) tail = `back to ${place(to, names)}`;
    else if (to) tail = `back from ${place(back, names)} to ${place(to, names)}`;
    else tail = `back from ${place(back, names)}`;
  } else tail = 'return airport not stated';

  const storage: RouteStorage = isHomeAirport(input.origin) ? 'stored' : 'live';
  return {
    route: `${out} · ${tail}`,
    storage,
    storageText: storage === 'stored' ? STORED_TEXT : LIVE_TEXT,
  };
}
