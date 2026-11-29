'use server';

import { getConsent } from '@/consent/server';
import { mayRecord, parseLandingEvent } from '@/discovery/landing-events';
import { getLogger } from '@/lib/logger';

const log = getLogger('landing.event');

/**
 * Count one landing-page event. See `src/discovery/landing-events.ts` for what is and is not kept:
 * the event name only, and only when the visitor accepted the cookie choice.
 */
export async function recordLandingEvent(name: string): Promise<void> {
  const event = parseLandingEvent(name);
  if (!event || !mayRecord(await getConsent())) return;
  log.info({ event }, 'landing event');
}
