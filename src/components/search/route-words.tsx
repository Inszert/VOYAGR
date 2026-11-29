import { describeRoute, type RouteWordsInput } from '@/core/route-words';

/** The round trip in words, and whether its price is stored or fetched live. */
export function RouteWords({
  onPicture = false,
  ...input
}: RouteWordsInput & { onPicture?: boolean }) {
  const words = describeRoute(input);
  return (
    <span className="mt-1 flex flex-col gap-0.5">
      <span
        data-testid="route-words"
        className={onPicture ? 'text-sm text-white/85' : 'text-ink-muted text-sm'}
      >
        {words.route}
      </span>
      <span
        data-testid="route-storage"
        data-storage={words.storage}
        className={
          onPicture ? 'text-xs font-medium text-white/80' : 'text-ink-muted text-xs font-medium'
        }
      >
        {words.storageText}
      </span>
    </span>
  );
}
