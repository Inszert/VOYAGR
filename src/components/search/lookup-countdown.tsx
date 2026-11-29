'use client';

import * as React from 'react';
import { cn } from '@/lib/cn';

/**
 * How long the flight lookup is expected to take, counted down.
 *
 * The page reads stored prices first and asks live only if that was not enough, inside a budget the
 * server owns (`STAGE_BUDGET_MS`). This only shows that budget running out; it changes nothing the
 * server does. The wording is the signal and the number is a courtesy: it is whole seconds, updated
 * at most once a second, in a polite live region. There is nothing to animate, so
 * `prefers-reduced-motion` has nothing to switch off.
 *
 * Without JavaScript the server-rendered text still reads "about 4 s left" and says which stage it
 * is on; it just does not move.
 */

/** Whole seconds left of the budget, rounded up, never below zero. */
export function secondsLeft(budgetMs: number, elapsedMs: number): number {
  return Math.max(0, Math.ceil((budgetMs - Math.max(0, elapsedMs)) / 1000));
}

export function LookupCountdown({
  budgetMs,
  liveAfterMs = 1500,
  className,
}: {
  /** The server's stage budget, in milliseconds. */
  budgetMs: number;
  /** When the stored read is assumed done and the live check is what remains. */
  liveAfterMs?: number;
  className?: string;
}) {
  const [elapsed, setElapsed] = React.useState(0);

  React.useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const next = Date.now() - startedAt;
      setElapsed(next);
      if (next >= budgetMs) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [budgetMs]);

  const left = secondsLeft(budgetMs, elapsed);
  const stage =
    elapsed >= liveAfterMs
      ? 'Checking live flights (this can take a little longer)…'
      : 'Checking stored flights…';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      aria-label="Looking up flights"
      className={cn('text-ink-muted flex flex-col gap-0.5 text-sm', className)}
    >
      <span>{stage}</span>
      <span className="tabular-nums">Looking up flights: about {left} s left</span>
    </div>
  );
}
