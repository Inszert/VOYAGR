'use client';

import * as React from 'react';
import { Label } from 'radix-ui';
import { cn } from '@/lib/cn';
import { Icon } from '@/components/ui/icon';
import { AIRPORT_PICKED_EVENT } from '@/components/search/airport-input';
import type { AirportSuggestion } from '@/search/destination-names';
import {
  ANYWHERE_WORD,
  DESTINATION_MISSING_MESSAGE,
  formatPlaceList,
  ORIGIN_MISSING_MESSAGE,
  parsePlaceList,
  placeLimitMessage,
  PLACE_LIMITS,
  type PlaceField,
} from '@/search/place-list';
import { searchPlaces, type PlaceOption } from '@/search/place-search';
import { WORLD_REGIONS } from '@/search/world-region-list';

/**
 * From and To as a row of chips and a place to type.
 *
 * What the form submits is one hidden input named `origins` or `destinations`
 * whose value is the comma list (`KSC,BUD,VIE`), so the URL, the swap control,
 * the Anywhere and Regions buttons and the live search all read the field they
 * always read. The visible combobox has no name and submits nothing.
 *
 * A picked city or country becomes one chip per airport, so each airport can
 * be removed alone and the URL stays a plain list of codes. "Anywhere" and a
 * region are chips too, and each stands alone: choosing one clears the codes,
 * choosing a code clears it, because "everywhere and also VIE" has no answer.
 *
 * Keyboard: type, ArrowUp/ArrowDown, Enter or Tab to pick, Escape to close the
 * list, Backspace in the empty box to remove the last chip. Enter on an empty
 * box (or a box with no list open) submits the form when it is valid; when it
 * is not, the message appears beside the field and nothing is lost.
 */

export interface PlaceChipsInputProps {
  label: string;
  name: PlaceField;
  /** The field's value as submitted: `KSC,BUD` or `VIE, BTS`, `anywhere`, `europe`. */
  defaultValue?: string;
  hint?: string;
  /** A message from the server's validation. */
  error?: string | undefined;
  /** An empty field blocks submission and says why. */
  required?: boolean;
  airports: readonly AirportSuggestion[];
  limit?: number;
  bare?: boolean;
  dropUp?: boolean;
}

const NOUN: Record<PlaceField, string> = {
  origins: 'departure places',
  destinations: 'destinations',
};

function startingTokens(value: string | undefined, name: PlaceField): string[] {
  const parsed = parsePlaceList(value, name, { limit: Number.POSITIVE_INFINITY });
  if (parsed.ok) return [...parsed.tokens];
  // A list that cannot be read is kept as it was typed, one chip per word, so the
  // visitor sees what they wrote and the message beside the field says what is wrong.
  const words = (value ?? '').split(/[\s,]+/).filter(Boolean);
  return [...new Set(words.map((word) => word.toUpperCase()))];
}

export function PlaceChipsInput({
  label,
  name,
  defaultValue = '',
  hint,
  error,
  required = false,
  airports,
  limit = 8,
  bare = false,
  dropUp = false,
}: PlaceChipsInputProps) {
  const id = React.useId();
  const listId = `${id}-listbox`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const limitId = `${id}-limit`;
  const max = PLACE_LIMITS[name];

  const hiddenRef = React.useRef<HTMLInputElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [tokens, setTokens] = React.useState<string[]>(() => startingTokens(defaultValue, name));
  const [text, setText] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const [note, setNote] = React.useState('');
  const [announce, setAnnounce] = React.useState('');
  const [clientError, setClientError] = React.useState('');

  const names = React.useMemo(() => new Map(airports.map((a) => [a.code, a])), [airports]);
  const regionLabel = (word: string) => WORLD_REGIONS.find((r) => r.id === word)?.label ?? word;
  const isWord = (token: string) => token === ANYWHERE_WORD || !/^[A-Z]{3}$/.test(token);
  const wordLabel = (token: string) => (token === ANYWHERE_WORD ? 'Anywhere' : regionLabel(token));

  const atLimit = tokens.length >= max && !tokens.some(isWord);
  const deferred = React.useDeferredValue(text);
  const options = React.useMemo(
    () => (open && !atLimit ? searchPlaces(airports, deferred, name, limit) : []),
    [airports, deferred, name, limit, open, atLimit],
  );
  const expanded = open && options.length > 0;

  const missing = name === 'origins' ? ORIGIN_MISSING_MESSAGE : DESTINATION_MISSING_MESSAGE;
  const shownError = clientError || error || '';
  const limitMessage = note || (atLimit ? placeLimitMessage(name) : '');
  const describedBy =
    [hint ? hintId : null, limitMessage ? limitId : null, shownError ? errorId : null]
      .filter(Boolean)
      .join(' ') || undefined;

  /** Tell the form a place was added or removed, so a live search applies at once. */
  const tellForm = () => {
    window.requestAnimationFrame(() => {
      hiddenRef.current?.dispatchEvent(new CustomEvent(AIRPORT_PICKED_EVENT, { bubbles: true }));
    });
  };

  const commit = (next: string[], said: string) => {
    setTokens(next);
    setClientError('');
    setAnnounce(said);
    tellForm();
  };

  const pick = (option: PlaceOption) => {
    setText('');
    setOpen(false);
    setActive(0);

    if (option.kind === 'anywhere' || option.kind === 'region') {
      setNote('');
      commit([option.word], `${option.label} chosen.`);
      return;
    }

    const base = tokens.filter((token) => !isWord(token));
    const fresh = option.codes.filter((code) => !base.includes(code));
    const room = max - base.length;
    const added = fresh.slice(0, Math.max(0, room));

    if (added.length < fresh.length) {
      setNote(
        added.length === 0
          ? placeLimitMessage(name)
          : `Added ${added.length} of ${fresh.length} airports. ${placeLimitMessage(name)}`,
      );
    } else {
      setNote('');
    }
    if (added.length === 0 && fresh.length > 0) return;

    commit([...base, ...added], `${added.join(', ') || option.label} added.`);
  };

  const remove = (token: string) => {
    setNote('');
    commit(
      tokens.filter((t) => t !== token),
      `${isWord(token) ? wordLabel(token) : token} removed.`,
    );
    inputRef.current?.focus();
  };

  // The hidden field is written from outside - by Swap, by the Anywhere and Regions
  // buttons - through the native setter and an `input` event. Read it back into chips.
  React.useEffect(() => {
    const hidden = hiddenRef.current;
    if (!hidden) return;
    const onWrite = () => {
      if (hidden.value === formatPlaceList(tokens)) return;
      const parsed = parsePlaceList(hidden.value, name, { limit: Number.POSITIVE_INFINITY });
      const next = parsed.ok ? [...parsed.tokens] : [];
      if (next.length > max && !next.some(isWord)) {
        setNote(placeLimitMessage(name));
        setTokens(next.slice(0, max));
      } else {
        setNote('');
        setTokens(next);
      }
      setClientError('');
    };
    hidden.addEventListener('input', onWrite);
    return () => hidden.removeEventListener('input', onWrite);
    // `isWord` and `max` are stable for a field; tokens is read to ignore our own writes.
  }, [tokens, name, max]);

  // A form refused for an empty field says so beside the field, and keeps everything.
  React.useEffect(() => {
    const hidden = hiddenRef.current;
    if (!hidden) return;
    const onInvalid = () => {
      setClientError(missing);
      inputRef.current?.focus();
    };
    hidden.addEventListener('invalid', onInvalid);
    return () => hidden.removeEventListener('invalid', onInvalid);
  }, [missing]);

  const typedCode = (): string | null => {
    const word = text.trim().toUpperCase();
    return /^[A-Z]{3}$/.test(word) && names.has(word) ? word : null;
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      if (open) event.stopPropagation();
      setOpen(false);
      return;
    }

    if (event.key === 'Backspace' && text === '' && tokens.length > 0) {
      const last = tokens[tokens.length - 1];
      if (last) remove(last);
      return;
    }

    if (event.key === 'ArrowDown' && !expanded) {
      if (text.trim()) {
        setOpen(true);
        setActive(0);
        event.preventDefault();
      }
      return;
    }

    if (expanded) {
      if (event.key === 'ArrowDown') {
        setActive((current) => (current + 1) % options.length);
        event.preventDefault();
        return;
      }
      if (event.key === 'ArrowUp') {
        setActive((current) => (current - 1 + options.length) % options.length);
        event.preventDefault();
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        const option = options[active];
        if (option) {
          pick(option);
          // The first Enter is for the suggestion; the next one submits.
          if (event.key === 'Enter') event.preventDefault();
        }
        return;
      }
    }

    if (event.key === 'Enter') {
      const code = typedCode();
      if (code && !atLimit) {
        // A whole code typed and Enter: that is a choice, not yet a submission.
        const option = options.find((o) => o.kind === 'airport' && o.codes[0] === code);
        pick(
          option ?? {
            kind: 'airport',
            key: code,
            label: names.get(code)?.name ?? code,
            codes: [code],
            detail: '',
          },
        );
        event.preventDefault();
      } else if (text.trim() && !code) {
        // Text that is not a whole code is never dropped silently: take the highlighted
        // suggestion if there is one, otherwise keep the text and say what is needed.
        const option = options[active];
        if (option && !atLimit) pick(option);
        else setClientError('Pick a place from the list.');
        event.preventDefault();
      }
      // Anything else falls through: the form submits if it is valid, and an empty
      // field is refused with its message beside it.
    }
  };

  const labelClass = bare
    ? 'text-dim truncate text-[11px] font-medium tracking-[0.06em] whitespace-nowrap uppercase'
    : 'text-ink text-sm font-medium';

  return (
    <div className={cn('relative flex flex-col', bare ? 'gap-0.5' : 'gap-1.5')}>
      <Label.Root htmlFor={id} className={labelClass}>
        {label}
        {required ? (
          <>
            {' '}
            <span aria-hidden="true" className="text-critical-ink">
              *
            </span>
            <span className="sr-only">(required)</span>
          </>
        ) : null}
      </Label.Root>

      {/*
        What the form sends: the comma list, in a text input nobody sees. It is a real
        input, with `required`, so the form's own validity (and the reason the live search
        prints) reads it like any other field; the visible combobox below sends nothing.
      */}
      <input
        ref={hiddenRef}
        type="text"
        name={name}
        value={formatPlaceList(tokens)}
        required={required}
        tabIndex={-1}
        aria-hidden="true"
        autoComplete="off"
        onChange={() => undefined}
        className="pointer-events-none absolute size-px opacity-0"
      />

      <div
        className={cn(
          'relative flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1',
          bare
            ? 'py-0.5'
            : cn(
                'bg-surface-raised min-h-11 rounded-(--radius-control) border px-2 py-1',
                shownError ? 'border-critical-500' : 'border-border-strong',
              ),
        )}
      >
        {tokens.length > 0 ? (
          <ul aria-label={`Chosen ${NOUN[name]}`} className="contents">
            {tokens.map((token) => {
              const word = isWord(token);
              const airport = word ? undefined : names.get(token);
              const display = word ? wordLabel(token) : token;
              return (
                <li
                  key={token}
                  className="border-border-strong bg-surface-sunken text-ink inline-flex h-8 items-center gap-0.5 rounded-(--radius-pill) border pl-2.5 text-sm font-semibold"
                >
                  <span>{display}</span>
                  {airport ? <span className="sr-only">, {airport.name}</span> : null}
                  <button
                    type="button"
                    aria-label={`Remove ${display}`}
                    onClick={() => remove(token)}
                    className="text-ink-muted hover:text-ink focus-visible:outline-accent-to -my-1.5 inline-grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-4"
                  >
                    <span aria-hidden="true" className="text-base leading-none">
                      &times;
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}

        <input
          ref={inputRef}
          id={id}
          value={text}
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={expanded ? `${listId}-${active}` : undefined}
          aria-describedby={describedBy}
          aria-invalid={shownError ? true : undefined}
          placeholder={
            tokens.length === 0 ? (name === 'origins' ? 'Airport or city' : 'Anywhere') : ''
          }
          onChange={(event) => {
            setText(event.target.value);
            setActive(0);
            setOpen(event.target.value.trim().length > 0);
            setClientError('');
          }}
          onKeyDown={onKeyDown}
          // A blur that lands on a suggestion must not close the list before the click.
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          className={cn(
            'text-text h-11 min-w-24 flex-1 bg-transparent p-0 text-[16px] focus:outline-none sm:h-8 sm:text-[14px]',
            'placeholder:text-dim',
          )}
        />

        <Icon name="chevron-down" className="text-dim pointer-events-none mr-1 size-3 shrink-0" />

        <ul
          id={listId}
          role="listbox"
          aria-label={`Place suggestions for ${label.toLowerCase()}`}
          className={cn(
            'border-border-strong bg-panel shadow-floating absolute left-0 z-30',
            dropUp ? 'bottom-full mb-2' : 'top-full mt-1',
            'w-max max-w-[min(24rem,calc(100vw-2rem))] min-w-full',
            'max-h-80 overflow-auto overscroll-contain rounded-(--radius-control) border py-1',
            expanded ? '' : 'hidden',
          )}
        >
          {options.map((option, index) => {
            const highlighted = index === active;
            return (
              <li
                key={option.key}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={highlighted}
                onMouseDown={(event) => {
                  event.preventDefault();
                  pick(option);
                }}
                onMouseEnter={() => setActive(index)}
                className={cn(
                  'flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm',
                  highlighted ? 'bg-surface-sunken' : '',
                )}
              >
                <span className="text-ink w-9 shrink-0 font-semibold tabular-nums">
                  {option.kind === 'airport'
                    ? option.codes[0]
                    : option.kind.slice(0, 3).toUpperCase()}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span
                    className={cn(
                      'text-ink truncate',
                      highlighted ? 'font-semibold' : 'font-normal',
                    )}
                  >
                    {option.label}
                  </span>
                  <span className="text-ink-muted truncate text-xs">{option.detail}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      {hint ? (
        <p id={hintId} className={cn(bare ? 'sr-only' : 'text-ink-muted text-sm')}>
          {hint}
        </p>
      ) : null}

      {limitMessage ? (
        <p id={limitId} className="text-ink-muted text-sm">
          {limitMessage}
        </p>
      ) : null}

      {shownError ? (
        <p id={errorId} role="alert" className="text-critical-ink text-sm">
          {shownError}
        </p>
      ) : null}

      <p role="status" className="sr-only">
        {announce}
      </p>
    </div>
  );
}
