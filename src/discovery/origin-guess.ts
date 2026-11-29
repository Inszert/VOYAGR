/**
 * A coarse guess at the visitor's nearest airport, for the From field.
 *
 * There is no permission prompt and no location lookup. The only inputs are what the browser hands
 * every page anyway: the IANA time zone name and the language list. A time zone names a region, not
 * a person, so the guess is as coarse as it sounds and is only a starting value for a field the
 * visitor can change. Pure, so it is testable without a browser.
 */

/**
 * The owner's default departure: Kosice and Budapest, for every visitor, until changed. The time zone
 * and language are no longer used to pick it (earlier builds gave Vienna for a Vienna browser).
 */
export const DEFAULT_ORIGINS = 'KSC,BUD';

export function guessOrigin(
  _timeZone: string | undefined,
  _languages: readonly string[] = [],
): string | null {
  return DEFAULT_ORIGINS;
}

/** The storage key. It holds a comma list of airport codes and nothing else. */
export const ORIGINS_STORAGE_KEY = 'voyagr.lastOrigins';

/** Reads a stored list defensively: only three-letter codes survive, at most five. */
export function parseStoredOrigins(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((code) => code.trim().toUpperCase())
    .filter((code) => /^[A-Z]{3}$/.test(code))
    .slice(0, 5);
}
