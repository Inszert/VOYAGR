/**
 * Every tuning number for the Kiwi MCP path, in one place.
 *
 * Nothing here is a secret. The server needs no key and the host is fixed: no
 * caller can point the client anywhere else.
 */

/** The only host flight data may come from. */
export const KIWI_MCP_URL = 'https://mcp.kiwi.com';

/** One call, from request to answer. Change here, nowhere else. */
export const MCP_CALL_TIMEOUT_MS = 5000;

/** Retries after the first attempt, for transient failures only. */
export const MCP_MAX_RETRIES = 2;
/** First retry waits about this long; each next one doubles it, plus jitter. */
export const MCP_BACKOFF_BASE_MS = 400;
/** Jitter added to every backoff and every spacing wait, as a fraction (0 to 1). */
export const MCP_JITTER_FRACTION = 0.25;

/** At most this many calls in flight at once. */
export const MCP_MAX_CONCURRENT = 2;
/** About one request a second, jittered upwards. */
export const MCP_MIN_INTERVAL_MS = 1000;

/** This many failures in a row open the circuit. */
export const MCP_CIRCUIT_FAILURE_THRESHOLD = 3;
/** And it stays open this long. */
export const MCP_CIRCUIT_OPEN_MS = 60_000;

/** Used when KIWI_MCP_DAILY_BUDGET is not set (env.ts holds the same default). */
export const MCP_DEFAULT_DAILY_BUDGET = 200;

/**
 * The budget rule, in one place.
 *
 * Two budgets, counted per process and per UTC day, never shared:
 *  - web: lookups made on behalf of a person (`MCP_DEFAULT_DAILY_BUDGET`, `KIWI_MCP_DAILY_BUDGET`);
 *  - refresh: the worker's background cache refresh (`MCP_DEFAULT_REFRESH_BUDGET`,
 *    `KIWI_REFRESH_DAILY_BUDGET`). A call made inside `runAsRefresh` spends this one and only this.
 * One destination search is about 224 calls at one call a second, so an unbounded refresh would
 * empty the web's allowance in under four minutes. When the refresh budget is spent the refresh
 * stops: one log line for the day, every later refresh call is refused without a line, and web
 * lookups carry on untouched. Pacing (`MCP_MIN_INTERVAL_MS`) applies to both, per process.
 */
export const MCP_DEFAULT_REFRESH_BUDGET = 60;

/** Rate-limit backoff (HTTP 429 or a rate-limit answer): base, cap, and how often it is retried. */
export const MCP_RATE_LIMIT_BACKOFF_BASE_MS = 1000;
export const MCP_RATE_LIMIT_BACKOFF_CAP_MS = 30_000;
export const MCP_RATE_LIMIT_MAX_RETRIES = 2;
