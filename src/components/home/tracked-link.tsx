'use client';

import Link from 'next/link';
import * as React from 'react';
import { recordLandingEvent } from '@/app/actions/landing-events';
import type { LandingEvent } from '@/discovery/landing-events';

/**
 * An ordinary link that also counts one landing event on click. The count is fire-and-forget and
 * the server ignores it unless the visitor accepted the cookie choice, so the link never waits on
 * it and works the same with JavaScript off.
 */
export function TrackedLink({
  event,
  ...props
}: React.ComponentProps<typeof Link> & { event: LandingEvent }) {
  return <Link {...props} onClick={() => void recordLandingEvent(event)} />;
}
