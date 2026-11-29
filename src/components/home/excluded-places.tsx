'use client';

import * as React from 'react';
import {
  EXCLUDED_STORAGE_KEY,
  parseStoredExcluded,
  serializeExcluded,
  withExcluded,
} from '@/discovery/excluded-places';

/**
 * Hiding a place from the destination lists, and getting it back.
 *
 * The choice lives in this browser only (`voyagr.excludedPlaces`). The server always draws every
 * place, so a visitor with scripting off or storage blocked loses nothing; after hydration the
 * hidden ones are removed. One store feeds every list on the page, so "Show hidden" in one
 * restores them in all.
 */

const CHANGED = 'voyagr:excluded-changed';

function readRaw(): string {
  try {
    return window.localStorage.getItem(EXCLUDED_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener('storage', onChange);
  };
}

function write(value: string): void {
  try {
    if (value) window.localStorage.setItem(EXCLUDED_STORAGE_KEY, value);
    else window.localStorage.removeItem(EXCLUDED_STORAGE_KEY);
  } catch {
    // Storage can be blocked. The place stays until reload, which is honest enough.
  }
  window.dispatchEvent(new Event(CHANGED));
}

export function useExcludedPlaces(): readonly string[] {
  const raw = React.useSyncExternalStore(subscribe, readRaw, () => '');
  return React.useMemo(() => parseStoredExcluded(raw), [raw]);
}

export function excludePlace(code: string): void {
  write(withExcluded(readRaw(), code));
}

export function restoreExcluded(): void {
  write(serializeExcluded([]));
}

/** The hide button: 44 px, a word, and a name that says which place. */
function HideButton({ code, name }: { code: string; name: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        excludePlace(code);
      }}
      className="text-ink-muted hover:text-ink focus-visible:outline-accent-ink inline-flex min-h-11 items-center rounded-(--radius-control) px-2 text-sm underline-offset-4 hover:underline"
    >
      Hide <span className="sr-only">{name}</span>
    </button>
  );
}

/** A list item that disappears when its place is hidden and carries its own "Hide" button. */
export function ExcludableItem({
  code,
  name,
  className,
  buttonClassName,
  children,
}: {
  code: string;
  name: string;
  className?: string;
  /** Wraps the button, to place it inside a card. */
  buttonClassName?: string;
  children: React.ReactNode;
}) {
  const excluded = useExcludedPlaces();
  if (excluded.includes(code.toUpperCase())) return null;
  return (
    <li className={className}>
      {children}
      <span className={buttonClassName}>
        <HideButton code={code} name={name} />
      </span>
    </li>
  );
}

/** "Show hidden (N)": nothing at all while nothing is hidden. */
export function ShowHidden({ className }: { className?: string }) {
  const excluded = useExcludedPlaces();
  if (excluded.length === 0) return null;
  return (
    <button
      type="button"
      onClick={restoreExcluded}
      className={
        className ??
        'text-accent-ink focus-visible:outline-accent-ink inline-flex min-h-11 items-center rounded-(--radius-control) px-2 text-sm font-medium underline underline-offset-4'
      }
    >
      Show hidden ({excluded.length})
    </button>
  );
}
