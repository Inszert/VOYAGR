import { cn } from '@/lib/cn';

/**
 * The departure airports a search uses, said in words.
 *
 * "From Budapest (BUD) and Košice (KSC)". It is text, not a colour or a chip state, so it reads the
 * same to a screen reader and in print. An empty list says so instead of saying nothing, because a
 * search that silently has no origin is the thing a person most needs to notice.
 */

export interface DepartureAirport {
  readonly code: string;
  readonly name: string;
}

/** Turn a typed list ("bud, KSC") into upper-case codes, without repeats. */
export function departureCodes(value: string | undefined): string[] {
  const seen = new Set<string>();
  for (const part of (value ?? '').split(/[\s,]+/)) {
    const code = part.trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(code)) seen.add(code);
  }
  return [...seen];
}

/** The sentence itself. Unknown codes are named by their code and nothing more. */
export function departureText(
  codes: readonly string[],
  airports: readonly DepartureAirport[],
): string {
  if (codes.length === 0) return 'No departure airport selected';

  const names = new Map(airports.map((airport) => [airport.code, airport.name]));
  const parts = codes.map((code) => {
    const name = names.get(code);
    return name && name !== code ? `${name} (${code})` : code;
  });

  if (parts.length === 1) return `From ${parts[0]}`;
  return `From ${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

export function DepartureLine({
  codes,
  airports,
  className,
}: {
  codes: readonly string[];
  airports: readonly DepartureAirport[];
  className?: string;
}) {
  return (
    <p data-departure-line className={cn('text-ink text-sm font-medium', className)}>
      {departureText(codes, airports)}
    </p>
  );
}
