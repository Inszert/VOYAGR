import { AppError } from '@/lib/errors';

/**
 * Race a promise against a deadline.
 *
 * The slow promise is not cancelled - JavaScript cannot - but nobody waits for
 * it any more, and a late rejection is swallowed so it cannot surface as an
 * unhandled one. The timer is always cleared.
 */
export function withDeadline<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new AppError('DEPENDENCY_UNAVAILABLE', `${label} did not answer within ${ms} ms.`, {
          publicMessage: 'A required service did not answer in time.',
          context: { label, deadlineMs: ms, timedOut: true },
        }),
      );
    }, ms);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** `withDeadline`, but an expired or failed wait becomes a fallback value. */
export async function withDeadlineOr<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
  fallback: T,
): Promise<{ value: T; ok: boolean }> {
  try {
    return { value: await withDeadline(promise, ms, label), ok: true };
  } catch {
    return { value: fallback, ok: false };
  }
}
