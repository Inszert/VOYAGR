import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * A store that never answers must not hold the page: it renders within its
 * budget, with the reason as a notice.
 */

const never = () => new Promise<never>(() => {});

vi.mock('@/providers/request-source', () => ({
  getActiveDataSource: async () => ({
    selected: 'api',
    configured: 'api',
    effective: 'api',
    switchEnabled: false,
  }),
}));
vi.mock('@/auth/current-user', () => ({ getCurrentUser: async () => null }));
vi.mock('@/cache/request-refresh', () => ({ requestCacheRefresh: async () => undefined }));

const read = vi.fn<() => Promise<unknown>>();
vi.mock('./snapshot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./snapshot')>()),
  getDiscoverySource: () => ({ read }),
}));

import { loadStagePage, stageNoticeFor, STAGE_BUDGET_MS } from './load-stage';
import { stageNoticeText } from './stage-notice';

describe('the stage page deadline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    read.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('renders within the budget when the stored read never answers, and says why', async () => {
    read.mockImplementation(never);

    let settled = false;
    const page = loadStagePage({}, '/explore', { budgetMs: 1000 }).then((value) => {
      settled = true;
      return value;
    });

    await vi.advanceTimersByTimeAsync(999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(400);
    const result = await page;

    expect(settled).toBe(true);
    expect(result.notice).toEqual({ kind: 'timeout' });
    expect(result.unpriced).toBe(true);
    expect(stageNoticeText(result.notice!)).toBe(
      'Live prices did not load in time. Try again in a moment.',
    );
  });

  it('names an empty store as an empty store, not as a failure', async () => {
    read.mockResolvedValue({ snapshot: null, pending: true, refreshWanted: true });
    const result = await loadStagePage({}, '/explore', { budgetMs: 1000 });
    expect(result.notice).toEqual({ kind: 'none_stored' });
  });

  it('has a default budget of fifteen seconds (the owner chose to wait for live answers)', () => {
    expect(STAGE_BUDGET_MS).toBe(15000);
  });
});

describe('stageNoticeFor', () => {
  const base = { timedOut: false, hasOutcome: false, hasSnapshot: true, snapshotAgeMs: 0 };

  it('says nothing about fresh prices', () => {
    expect(stageNoticeFor(base)).toBeNull();
  });

  it('dates prices that are hours old with the shared age label', () => {
    const notice = stageNoticeFor({ ...base, snapshotAgeMs: 5 * 3_600_000 });
    expect(notice && stageNoticeText(notice)).toBe('Prices last checked 5 h ago.');
  });

  it('lets a timeout outrank every other state', () => {
    expect(stageNoticeFor({ ...base, timedOut: true, hasSnapshot: false })).toEqual({
      kind: 'timeout',
    });
  });
});
