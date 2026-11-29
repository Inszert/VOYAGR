'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { recordLandingEvent } from '@/app/actions/landing-events';
import { guessOrigin, ORIGINS_STORAGE_KEY, parseStoredOrigins } from '@/discovery/origin-guess';

/**
 * Starts From at a sensible place, and remembers the last one.
 *
 * Renders nothing. Once, after the page is interactive, and only when neither the address nor the
 * visitor's saved home airport names an origin:
 * the last origins this browser searched from (localStorage `voyagr.lastOrigins`, a comma list of
 * airport codes, nothing else) or, failing that, a coarse guess from the time zone (see
 * `guessOrigin`: no location prompt, no request). If that differs from what the server drew, the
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

  React.useEffect(() => {
    // Neither the address nor a saved home airport is a blank to be filled with a guess.
    if (hasOriginInUrl || hasSavedOrigin) return;
    let stored: string[] = [];
    try {
      stored = parseStoredOrigins(window.localStorage.getItem(ORIGINS_STORAGE_KEY));
    } catch {
      // Storage can be blocked. The guess below still works, and nothing is remembered.
    }
    const guess =
      stored.length > 0
        ? stored.join(',')
        : guessOrigin(
            Intl.DateTimeFormat().resolvedOptions().timeZone,
            navigator.languages ?? [navigator.language],
          );
    if (guess && guess !== serverOrigin) {
      router.replace(`/?${new URLSearchParams({ edit: '1', origins: guess }).toString()}`, {
        scroll: false,
      });
    }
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
