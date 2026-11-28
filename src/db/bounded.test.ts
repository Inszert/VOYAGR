import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEnvCache } from '@/lib/env';
import { isAppError } from '@/lib/errors';
import { boundRepositories } from './bounded';
import { createMemoryRepositories, getRepositories, isLocalMemoryMode, resetRepositories } from '.';
import type { Repositories } from './repository';

const never = () => new Promise<never>(() => {});

function stalled(): Repositories {
  const memory = createMemoryRepositories();
  return {
    ...memory,
    backend: 'postgres',
    preferences: { find: never },
  } as unknown as Repositories;
}

describe('boundRepositories', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('turns a read that never answers into DEPENDENCY_UNAVAILABLE at the deadline', async () => {
    const bounded = boundRepositories(stalled(), { timeoutMs: 3000 });
    const outcome = bounded.preferences.find('u1').then(
      () => null,
      (error: unknown) => error,
    );

    await vi.advanceTimersByTimeAsync(3001);
    const error = await outcome;
    expect(isAppError(error) && error.code).toBe('DEPENDENCY_UNAVAILABLE');
  });

  it('in local mode, switches to memory and answers the call that found the store unreachable', async () => {
    const onFallback = vi.fn();
    const bounded = boundRepositories(stalled(), {
      timeoutMs: 100,
      fallback: createMemoryRepositories,
      onFallback,
    });

    const answer = bounded.preferences.find('nobody');
    await vi.advanceTimersByTimeAsync(101);

    await expect(answer).resolves.toBeNull();
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(bounded.backend).toBe('memory');
  });
});

describe('local memory mode', () => {
  const keys = ['DATABASE_URL', 'NODE_ENV', 'LOCAL_MODE', 'NEXT_PUBLIC_APP_URL'] as const;
  let saved: Record<string, string | undefined>;
  const env = process.env as Record<string, string | undefined>;

  beforeEach(() => {
    saved = Object.fromEntries(keys.map((key) => [key, env[key]]));
    resetRepositories();
    resetEnvCache();
  });
  afterEach(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete env[key];
      else env[key] = saved[key];
    }
    resetRepositories();
    resetEnvCache();
  });

  it('an unset DATABASE_URL gives memory and the local line outside production', () => {
    delete env.DATABASE_URL;
    env.NODE_ENV = 'development';
    resetEnvCache();

    expect(getRepositories().backend).toBe('memory');
    expect(isLocalMemoryMode()).toBe(true);
  });

  it('production never claims local mode, and an unreachable database never falls back', () => {
    delete env.DATABASE_URL;
    env.NODE_ENV = 'production';
    env.NEXT_PUBLIC_APP_URL = 'https://voyagr.example';
    delete env.LOCAL_MODE;
    resetEnvCache();
    expect(isLocalMemoryMode()).toBe(false);

    env.DATABASE_URL = 'postgres://user:secret@127.0.0.1:1/none';
    resetRepositories();
    resetEnvCache();
    const repositories = getRepositories();
    // Bounded, but with no fallback: the failure stays a failure.
    expect(repositories.backend).toBe('postgres');
    expect(isLocalMemoryMode()).toBe(false);
  });

  it('LOCAL_MODE=true opts production in by name', () => {
    delete env.DATABASE_URL;
    env.NODE_ENV = 'production';
    env.NEXT_PUBLIC_APP_URL = 'https://voyagr.example';
    env.LOCAL_MODE = 'true';
    resetEnvCache();
    expect(isLocalMemoryMode()).toBe(true);
  });
});
