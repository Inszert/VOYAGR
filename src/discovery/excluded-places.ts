/**
 * Places a visitor has chosen not to see in the destination lists.
 *
 * The browser keeps them in localStorage under `EXCLUDED_STORAGE_KEY` as a comma list of
 * three-letter airport codes and nothing else. Whatever is read back is untrusted (another tab, an
 * old build, a hand edit), so only well-formed codes survive, once each, and at most
 * `MAX_EXCLUDED` of them.
 */

export const EXCLUDED_STORAGE_KEY = 'voyagr.excludedPlaces';

export const MAX_EXCLUDED = 200;

export function parseStoredExcluded(raw: string | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const code = part.trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(code)) seen.add(code);
    if (seen.size >= MAX_EXCLUDED) break;
  }
  return [...seen];
}

export function serializeExcluded(codes: readonly string[]): string {
  return parseStoredExcluded(codes.join(',')).join(',');
}

export function withExcluded(raw: string | null, code: string): string {
  return serializeExcluded([...parseStoredExcluded(raw), code]);
}
