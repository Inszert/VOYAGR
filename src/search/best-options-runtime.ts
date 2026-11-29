import { getCacheStore } from '@/cache';
import { getRepositories } from '@/db';
import { getEnv } from '@/lib/env';
import { createLimiter, type Limiter } from '@/lib/concurrency';
import { lazyMcpClient } from './recommendation-runtime';
import {
  loadBestOptions,
  type BestOptionsLoad,
  type BestOptionsRequest,
} from './best-options-loader';
import { loadCountryPrices, storedCountryOffers, type CountryPricesLoad } from './country-prices';
import type { CountryPriceOffer } from '@/core/country-prices';
import type { McpClient } from '@/providers/mcp/client';

/**
 * The best-options loader as the Explore page uses it.
 *
 * The MCP client is built on its first call and never before, so a view answered from storage builds
 * none. One limiter for the whole process: Kiwi is one provider, and one impatient visitor must not
 * become a rate-limit outage.
 */

declare global {
  var __voyagrBestOptionsClient: McpClient | undefined;
  var __voyagrBestOptionsLimiter: Limiter | undefined;
}

/** Two best-options calls at once across the process; the MCP client still paces them. */
const CONCURRENT_CALLS = 2;

export function loadBestOptionsForPage(request: BestOptionsRequest): Promise<BestOptionsLoad> {
  globalThis.__voyagrBestOptionsClient ??= lazyMcpClient();
  globalThis.__voyagrBestOptionsLimiter ??= createLimiter(CONCURRENT_CALLS);
  return loadBestOptions(request, {
    client: globalThis.__voyagrBestOptionsClient,
    cache: getCacheStore(),
    repository: getRepositories().kiwiOffers,
    limiter: globalThis.__voyagrBestOptionsLimiter,
  });
}

/**
 * Best options from storage alone: no client is built, no provider is asked. The page reads this
 * beside the live-capable load, so the stored rows show even when the live part does not return.
 */
export function loadStoredBestOptionsForPage(
  request: BestOptionsRequest,
): Promise<BestOptionsLoad> {
  return loadBestOptions(request, {
    client: { callTool: async () => ({ ok: false }) } as unknown as McpClient,
    cache: getCacheStore(),
    repository: getRepositories().kiwiOffers,
    limiter: createLimiter(1),
    maxLiveCalls: 0,
    storedOnly: true,
  });
}

/** Whether the page may look for best options at all: real Kiwi prices only, never fixtures. */
export function bestOptionsAvailable(effectiveSource: string): boolean {
  return effectiveSource === 'api' && getEnv().FLIGHT_PROVIDER === 'kiwi-mcp';
}

/** Anywhere's country list from storage alone: no client is built, no provider is asked. */
export function loadStoredCountryPricesForPage(
  request: Omit<BestOptionsRequest, 'destinations'>,
): Promise<CountryPriceOffer[]> {
  return storedCountryOffers(getRepositories().kiwiOffers, request);
}

/** Anywhere's country list: stored prices first, then live within the per-view cap of 6 calls. */
export function loadCountryPricesForPage(
  request: Omit<BestOptionsRequest, 'destinations'>,
  known: readonly CountryPriceOffer[] = [],
): Promise<CountryPricesLoad> {
  globalThis.__voyagrBestOptionsClient ??= lazyMcpClient();
  globalThis.__voyagrBestOptionsLimiter ??= createLimiter(CONCURRENT_CALLS);
  return loadCountryPrices(
    request,
    {
      client: globalThis.__voyagrBestOptionsClient,
      cache: getCacheStore(),
      repository: getRepositories().kiwiOffers,
      limiter: globalThis.__voyagrBestOptionsLimiter,
    },
    known,
  );
}
