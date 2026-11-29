'use client';

import { useEffect, useRef, useState } from 'react';
import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { RadioGroup } from 'radix-ui';
import { cn } from '@/lib/cn';
import {
  JOURNEY_LABEL,
  journeyHref,
  type JourneyKind,
  type JourneyPlace,
} from '@/search/stays/journey-href';

/**
 * What are you looking for: Flights, Flights + hotels, or Hotels.
 *
 * A real radio group (Radix), so the arrow keys move between the three and one
 * Tab stop covers the lot. It lives inside the search form and is a choice
 * made before submitting, so it has no `name` and sends nothing itself.
 *
 * Flights is the form's own submission to the explorer, untouched. The other
 * two take over the submit and go to the stays journey with the same fields
 * (see `journeyHref`), so the choice never changes what Flights does when
 * JavaScript has not arrived.
 */

const KINDS: readonly JourneyKind[] = ['flights', 'both', 'stays'];

export function JourneyChoice({
  places,
  className,
}: {
  places: readonly JourneyPlace[];
  className?: string;
}) {
  const [kind, setKind] = useState<JourneyKind>('flights');
  const anchor = useRef<HTMLDivElement>(null);
  const router = useRouter();
  // The submit handler is attached once and reads the latest choice from here.
  const latest = useRef({ kind, places, router });
  useEffect(() => {
    latest.current = { kind, places, router };
  });

  useEffect(() => {
    const form = anchor.current?.closest('form');
    if (!form) return;

    const onSubmit = (event: SubmitEvent) => {
      const { kind: chosen, places: known, router: nav } = latest.current;
      if (chosen === 'flights') return;
      event.preventDefault();
      const fields = new URLSearchParams();
      for (const [name, value] of new FormData(form).entries()) {
        if (typeof value === 'string') fields.append(name, value);
      }
      nav.push(journeyHref(chosen, fields, known) as Route);
    };

    form.addEventListener('submit', onSubmit);
    return () => form.removeEventListener('submit', onSubmit);
  }, []);

  return (
    <div ref={anchor} className={cn('flex flex-col gap-1.5', className)}>
      <RadioGroup.Root
        aria-label="What are you looking for?"
        value={kind}
        onValueChange={(value) => setKind(value as JourneyKind)}
        className="sm:border-hairline sm:bg-field inline-flex w-full max-w-full gap-1 sm:w-auto sm:self-start sm:rounded-(--radius-pill) sm:border sm:p-1"
      >
        {KINDS.map((option) => (
          <RadioGroup.Item
            key={option}
            value={option}
            id={`journey-${option}`}
            className={cn(
              'ease-standard duration-quick focus-visible:outline-accent-ink inline-flex min-h-11 flex-1 items-center justify-center rounded-(--radius-pill) px-3 text-[13px] whitespace-nowrap transition-colors sm:flex-none sm:px-4 sm:text-sm',
              'focus-visible:outline-2 focus-visible:outline-offset-2',
              'data-[state=checked]:bg-panel-2 data-[state=checked]:text-text data-[state=checked]:border data-[state=checked]:border-(--color-accent-to) data-[state=checked]:font-medium',
              'text-muted hover:text-text border border-transparent',
            )}
          >
            {JOURNEY_LABEL[option]}
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    </div>
  );
}
