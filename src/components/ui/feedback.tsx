import * as React from 'react';
import { cn } from '@/lib/cn';

/**
 * Loading, empty and error states.
 *
 * The three screens a product spends most of its life showing and least of its
 * design effort on. They are here, in the design system, because a loading
 * state invented per feature is how a product ends up with four spinners.
 */

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  /** What is loading. Announced once, rather than per shimmering block. */
  label?: string;
  /**
   * A soft band that travels across the block (transform only, 1.2 s). Under
   * reduced motion it is a still block. For rows that are being checked.
   */
  shimmer?: boolean;
}

/**
 * A placeholder for content that is on its way.
 *
 * Silent to assistive technology by default: a screen reader user gains
 * nothing from twelve grey rectangles. The surrounding region announces the
 * wait once, via `label`.
 */
export function Skeleton({ className, label, shimmer, ...props }: SkeletonProps) {
  return (
    <div
      // `animate-pulse` is already neutralised by the reduced-motion rule in
      // the base layer, so nothing here has to opt out again.
      className={cn(
        'bg-surface-sunken rounded-(--radius-control)',
        shimmer ? 'voyagr-shimmer' : 'animate-pulse',
        className,
      )}
      aria-hidden={label ? undefined : true}
      {...(label ? { role: 'status', 'aria-label': label } : {})}
      {...props}
    />
  );
}

export interface EmptyStateProps {
  /** Decorative. Never the only way the state is communicated. */
  icon?: React.ReactNode;
  title: string;
  /** What happened, in plain words. */
  description: React.ReactNode;
  /** The thing to do next. An empty state without one is a dead end. */
  action?: React.ReactNode;
  /**
   * `error` when something failed, `empty` when nothing matched.
   *
   * Different states, and collapsing them tells a user their search was too
   * narrow when in fact a provider was down.
   */
  tone?: 'empty' | 'error';
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  tone = 'empty',
  className,
}: EmptyStateProps) {
  return (
    <div
      // An error is announced; an empty result set is not, because the user
      // just asked for it and is already looking.
      role={tone === 'error' ? 'alert' : undefined}
      className={cn(
        'flex flex-col items-center gap-3 rounded-(--radius-surface) border px-6 py-12 text-center',
        tone === 'error'
          ? 'border-critical-500/30 bg-critical-500/5'
          : 'border-border bg-surface-sunken',
        className,
      )}
    >
      {icon ? (
        <span
          aria-hidden="true"
          className="border-border-strong text-ink-muted mb-1 grid size-12 place-items-center rounded-full border text-xl"
        >
          {icon}
        </span>
      ) : null}

      <h3
        className={cn(
          'font-display text-2xl text-balance',
          tone === 'error' ? 'text-critical-ink' : 'text-ink',
        )}
      >
        {title}
      </h3>

      <p className="text-ink-muted max-w-prose text-sm">{description}</p>

      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/**
 * A small ring for a control that is waiting.
 *
 * Decoration beside a label that already says what is happening ("Signing
 * in…"), so it is hidden from assistive technology. The base layer's
 * reduced-motion rule stills the rotation; the ring stays as a static mark.
 */
export function Spinner({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      className={cn('size-4 shrink-0 animate-spin', className)}
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
