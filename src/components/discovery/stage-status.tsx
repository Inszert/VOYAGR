import { LOCAL_MODE_LINE, stageNoticeText, type StageNotice } from '@/discovery/stage-notice';

/**
 * The page's honest state, in words: why there are no prices, or how old they
 * are, and whether this is a local run with no database. Nothing here is a
 * number; the age comes from `checkedAgoLabel`.
 */
export function StageStatus({
  notice,
  localMode,
  className = '',
}: {
  notice: StageNotice | null;
  localMode: boolean;
  className?: string;
}) {
  if (!notice && !localMode) return null;

  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      {notice ? (
        <p role="status" className="text-ink-muted text-sm">
          {stageNoticeText(notice)}
        </p>
      ) : null}
      {localMode ? (
        <p role="status" className="text-ink-muted text-sm">
          {LOCAL_MODE_LINE}
        </p>
      ) : null}
    </div>
  );
}
