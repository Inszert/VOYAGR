/**
 * A coarse guess at the visitor's nearest airport, for the From field.
 *
 * There is no permission prompt and no location lookup. The only inputs are what the browser hands
 * every page anyway: the IANA time zone name and the language list. A time zone names a region, not
 * a person, so the guess is as coarse as it sounds and is only a starting value for a field the
 * visitor can change. Pure, so it is testable without a browser.
 */

const BY_ZONE: Readonly<Record<string, string>> = {
  'Europe/Vienna': 'VIE',
  'Europe/Bratislava': 'BTS',
  'Europe/Budapest': 'BUD',
  'Europe/Prague': 'PRG',
  'Europe/Warsaw': 'WAW',
  'Europe/Berlin': 'BER',
  'Europe/London': 'LHR',
  'Europe/Paris': 'CDG',
  'Europe/Madrid': 'MAD',
  'Europe/Rome': 'FCO',
  'Europe/Amsterdam': 'AMS',
  'Europe/Brussels': 'BRU',
  'Europe/Zurich': 'ZRH',
  'Europe/Istanbul': 'IST',
  'Europe/Athens': 'ATH',
  'Europe/Lisbon': 'LIS',
  'Europe/Dublin': 'DUB',
  'Europe/Copenhagen': 'CPH',
  'Europe/Stockholm': 'ARN',
  'Europe/Oslo': 'OSL',
  'Europe/Helsinki': 'HEL',
  'Europe/Bucharest': 'OTP',
  'Europe/Belgrade': 'BEG',
  'Europe/Zagreb': 'ZAG',
};

/**
 * Slovakia has one time zone, so a Slovak-language browser there is offered Kosice, the second city
 * and a real starting point. Bratislava stays one change away.
 */
const BY_REGION: Readonly<Record<string, string>> = { SK: 'KSC' };

export function guessOrigin(
  timeZone: string | undefined,
  languages: readonly string[] = [],
): string | null {
  const region = languages
    .map((tag) => /-([A-Za-z]{2})$/.exec(tag)?.[1]?.toUpperCase())
    .find((r): r is string => Boolean(r && BY_REGION[r]));
  if (region && timeZone === 'Europe/Bratislava') return BY_REGION[region]!;
  return (timeZone && BY_ZONE[timeZone]) || null;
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
