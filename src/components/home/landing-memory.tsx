'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { recordLandingEvent } from '@/app/actions/landing-events';
import { guessOrigin, ORIGINS_STORAGE_KEY, parseStoredOrigins } from '@/discovery/origin-guess';

/**
 * Starts From at a sensible place, and remembers the last one.
 *
 * Renders nothing. Once, after the page is interactive, and only when neither the address nor the
 * visitor's saved home airport names an origin:
 * the default departure (`guessOrigin`: KSC,BUD for everyone; no location prompt, no request). The
 * last origins are still written to localStorage `voyagr.lastOrigins` but no longer read back. If that differs from what the server drew, the
 * page is re-opened with it as `edit=1&origins=...`, so the form, the globe and the card titles all
 * agree. The field stays an ordinary field the visitor can change. When the landing search is
 * submitted its origins are written back to the same key, and the search is counted if (and only
 * if) the visitor accepted the cookie choice.
 */
export function LandingMemory({
  serverOrigin,
  hasOriginInUrl,
  hasSavedOrigin,
}: {
  serverOrigin: string;
  hasOriginInUrl: boolean;
  /** The server drew the home airport the visitor saved in their account: theirs, not a guess. */
  hasSavedOrigin: boolean;
}) {
  const router = useRouter();
  const search = useSearchParams().toString();

  React.useEffect(() => {
    // Neither the address nor a saved home airport is a blank to be filled with a guess.
    if (hasOriginInUrl || hasSavedOrigin) return;
    // A remembered search is not read back: an old `voyagr.lastOrigins` (from an earlier build or
    // an earlier default) used to replace KSC,BUD a moment after the page drew it.
    const guess = guessOrigin(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      navigator.languages ?? [navigator.language],
    );
    if (guess && guess !== serverOrigin) {
      // Everything else in the address rides along: a place chosen on the globe arrives here as
      // `?edit=1&destinations=ARN`, and dropping it showed the airport for a moment and then Anywhere.
      const next = new URLSearchParams(search);
      next.set('edit', '1');
      next.set('origins', guess);
      router.replace(`/?${next.toString()}`, { scroll: false });
    }
    // `search` is read once, at arrival; a later change of address is not a reason to redo this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasOriginInUrl, hasSavedOrigin, serverOrigin, router]);

  React.useEffect(() => {
    const form = document.querySelector<HTMLFormElement>('form[data-landing-search]');
    if (!form) return;
    const onSubmit = () => {
      const field = form.elements.namedItem('origins');
      const codes = parseStoredOrigins(field instanceof HTMLInputElement ? field.value : null);
      try {
        if (codes.length > 0) window.localStorage.setItem(ORIGINS_STORAGE_KEY, codes.join(','));
      } catch {
        // Not remembering is fine.
      }
      void recordLandingEvent('landing_search');
    };
    form.addEventListener('submit', onSubmit);
    return () => form.removeEventListener('submit', onSubmit);
  }, []);

  return null;
}
