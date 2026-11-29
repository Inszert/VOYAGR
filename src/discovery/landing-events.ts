import type { ConsentChoice } from '@/consent/cookie';

/**
 * The landing page's private instrumentation: three counters, nothing more.
 *
 * An event is one of the names below. It carries no identifier, no query, no origin, no
 * destination, no address and no timestamp from the visitor. The server writes one log line with
 * the event name, which is all that is kept. It is recorded only when the visitor accepted the
 * cookie choice: no answer and "Decline" both mean nothing is counted.
 */

export const LANDING_EVENTS = ['landing_search', 'preset_click', 'watch_signup_click'] as const;
export type LandingEvent = (typeof LANDING_EVENTS)[number];

export function parseLandingEvent(value: unknown): LandingEvent | null {
  return typeof value === 'string' && (LANDING_EVENTS as readonly string[]).includes(value)
    ? (value as LandingEvent)
    : null;
}

export function mayRecord(consent: ConsentChoice | null): boolean {
  return consent === 'accepted';
}
