import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { AppError } from '@/lib/errors';
import { getLogger } from '@/lib/logger';
import { err, ok, type Result } from '@/lib/result';
import {
  KIWI_MCP_URL,
  MCP_BACKOFF_BASE_MS,
  MCP_CALL_TIMEOUT_MS,
  MCP_CIRCUIT_FAILURE_THRESHOLD,
  MCP_CIRCUIT_OPEN_MS,
  MCP_DEFAULT_DAILY_BUDGET,
  MCP_DEFAULT_REFRESH_BUDGET,
  MCP_JITTER_FRACTION,
  MCP_MAX_CONCURRENT,
  MCP_MAX_RETRIES,
  MCP_MIN_INTERVAL_MS,
  MCP_RATE_LIMIT_BACKOFF_BASE_MS,
  MCP_RATE_LIMIT_BACKOFF_CAP_MS,
  MCP_RATE_LIMIT_MAX_RETRIES,
} from './constants';
import { getBudgetCounterStore } from '@/cache/budget-store';
import { WindowBudget, type BudgetCounterStore } from '@/lib/window-budget';
import { currentMcpPurpose } from './purpose';

/**
 * A small, reusable MCP caller.
 *
 * It does the things every MCP source needs and none of them is about flights:
 * a timeout per call, retries for transient failures only, a circuit breaker,
 * a ceiling on concurrency and pace, and a daily call budget so a bug cannot
 * hammer a free server.
 *
 * The host is fixed to `KIWI_MCP_URL`. There is no way to pass another one, so
 * a request can never be steered somewhere else. The server needs no key; even
 * so, nothing here logs the arguments or the answer - only the tool name, the
 * attempt number and an error class.
 *
 * Everything with a clock or a dice roll is injectable, so tests never wait.
 */

const log = getLogger('providers.mcp.client');

export interface McpTimer {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface McpClientOptions {
  /** Builds the transport. Injected by tests; the default is Kiwi's Streamable HTTP endpoint. */
  readonly transportFactory?: () => Transport;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly backoffBaseMs?: number;
  readonly maxConcurrent?: number;
  readonly minIntervalMs?: number;
  readonly circuitFailureThreshold?: number;
  readonly circuitOpenMs?: number;
  /** Calls (attempts, not logical requests) allowed per UTC day. */
  readonly dailyBudget?: number;
  /** Calls per UTC day for the worker's background refresh; separate from `dailyBudget`. */
  readonly refreshDailyBudget?: number;
  /** Shared counter for the budgets. Default: Redis when REDIS_URL is set; `null` = in memory. */
  readonly budgetStore?: BudgetCounterStore | null;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
  readonly timer?: McpTimer;
  readonly clientInfo?: { readonly name: string; readonly version: string };
}

export interface McpToolText {
  /** The text content of the answer, joined. Parsing it is the caller's job. */
  readonly text: string;
}

export interface McpClient {
  callTool(name: string, args: Record<string, unknown>): Promise<Result<McpToolText, AppError>>;
  close(): Promise<void>;
}

export const CIRCUIT_OPEN_MESSAGE = 'circuit open';

/** A failure worth trying again: the network, a timeout, a 429, a 5xx. */
export function isTransientMcpError(error: unknown): boolean {
  if (error instanceof McpTimeout || error instanceof McpRateLimited) return true;
  if (error instanceof StreamableHTTPError) {
    const status = error.code;
    return status === undefined || status === 429 || status === 408 || status >= 500;
  }
  if (error instanceof AppError) return false;
  // `fetch` rejects with a TypeError for DNS, reset and refused connections.
  if (error instanceof TypeError) return true;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE)/.test(code);
}

/** The server (or its tool) said "slow down". `retryAfterMs` is its own number, when it gave one. */
class McpRateLimited extends Error {
  constructor(readonly retryAfterMs: number | null) {
    super('The flight data server is limiting requests.');
    this.name = 'McpRateLimited';
  }
}

const RATE_LIMIT_TEXT = /rate.?limit|too many requests/i;

/** Retry-After in ms, read from a header object, a property or the error text. */
function retryAfterMsOf(error: unknown): number | null {
  if (error instanceof McpRateLimited) return error.retryAfterMs;
  const carrier = error as {
    headers?: { get?: (name: string) => string | null };
    retryAfter?: unknown;
  } | null;
  const raw =
    carrier?.headers?.get?.('retry-after') ??
    (typeof carrier?.retryAfter === 'number' || typeof carrier?.retryAfter === 'string'
      ? String(carrier.retryAfter)
      : null) ??
    /retry[- ]after:?\s*(\d+)/i.exec(messageOf(error))?.[1] ??
    null;
  if (raw === null) return null;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
}

function isRateLimited(error: unknown): boolean {
  return (
    error instanceof McpRateLimited || (error instanceof StreamableHTTPError && error.code === 429)
  );
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

class McpTimeout extends Error {
  constructor() {
    super('The MCP call timed out.');
    this.name = 'McpTimeout';
  }
}

const defaultTimer: McpTimer = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function defaultTransport(): Transport {
  return new StreamableHTTPClientTransport(new URL(KIWI_MCP_URL));
}

export function createMcpClient(options: McpClientOptions = {}): McpClient {
  return new KiwiMcpClient(options);
}

class KiwiMcpClient implements McpClient {
  private readonly transportFactory: () => Transport;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly backoffBaseMs: number;
  private readonly maxConcurrent: number;
  private readonly minIntervalMs: number;
  private readonly failureThreshold: number;
  private readonly circuitOpenMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly timer: McpTimer;
  private readonly clientInfo: { name: string; version: string };

  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;

  private failuresInARow = 0;
  private openUntil = 0;

  private active = 0;
  private readonly waiters: Array<() => void> = [];
  private nextStart = 0;

  private readonly webBudget: WindowBudget;
  private readonly refreshBudget: WindowBudget;
  private readonly inflight = new Map<string, Promise<Result<McpToolText, AppError>>>();

  constructor(options: McpClientOptions) {
    this.transportFactory = options.transportFactory ?? defaultTransport;
    this.timeoutMs = options.timeoutMs ?? MCP_CALL_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? MCP_MAX_RETRIES;
    this.backoffBaseMs = options.backoffBaseMs ?? MCP_BACKOFF_BASE_MS;
    this.maxConcurrent = options.maxConcurrent ?? MCP_MAX_CONCURRENT;
    this.minIntervalMs = options.minIntervalMs ?? MCP_MIN_INTERVAL_MS;
    this.failureThreshold = options.circuitFailureThreshold ?? MCP_CIRCUIT_FAILURE_THRESHOLD;
    this.circuitOpenMs = options.circuitOpenMs ?? MCP_CIRCUIT_OPEN_MS;
    this.now = options.now ?? (() => Date.now());
    const store = options.budgetStore === undefined ? getBudgetCounterStore : options.budgetStore;
    this.webBudget = new WindowBudget({
      name: 'mcp.web',
      limit: options.dailyBudget ?? MCP_DEFAULT_DAILY_BUDGET,
      windowMs: 86_400_000,
      store,
      now: this.now,
    });
    this.refreshBudget = new WindowBudget({
      name: 'mcp.refresh',
      limit: options.refreshDailyBudget ?? MCP_DEFAULT_REFRESH_BUDGET,
      windowMs: 86_400_000,
      store,
      now: this.now,
    });
    this.sleep = options.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    this.random = options.random ?? Math.random;
    this.timer = options.timer ?? defaultTimer;
    this.clientInfo = options.clientInfo ?? { name: 'voyagr', version: '1.0.0' };
  }

  /** Identical concurrent calls (same tool, arguments and purpose) share one attempt. */
  callTool(name: string, args: Record<string, unknown>): Promise<Result<McpToolText, AppError>> {
    const id = `${currentMcpPurpose()}|${name}|${stableStringify(args)}`;
    const existing = this.inflight.get(id);
    if (existing) return existing;
    const running = this.run(name, args).finally(() => this.inflight.delete(id));
    this.inflight.set(id, running);
    return running;
  }

  private async run(
    name: string,
    args: Record<string, unknown>,
  ): Promise<Result<McpToolText, AppError>> {
    if (this.now() < this.openUntil) {
      return err(new AppError('PROVIDER_UNAVAILABLE', CIRCUIT_OPEN_MESSAGE));
    }

    const purpose = currentMcpPurpose();
    let lastError: unknown;
    let otherRetries = 0;
    let rateLimitedRetries = 0;
    for (;;) {
      const decision = await (purpose === 'refresh' ? this.refreshBudget : this.webBudget).take();
      if (!decision.allowed) {
        return err(
          new AppError(
            'RATE_LIMITED',
            purpose === 'refresh'
              ? 'The daily budget for background refresh calls is used up.'
              : 'The daily budget for flight data calls is used up.',
            {
              context: { budgetSpent: purpose },
              retryAfterSeconds: decision.resetInSeconds,
            },
          ),
        );
      }
      const attempt = otherRetries + rateLimitedRetries;

      await this.acquire();
      let wait = 0;
      try {
        const text = await this.callOnce(name, args);
        this.failuresInARow = 0;
        return ok({ text });
      } catch (error) {
        lastError = error;
        await this.dropConnection();
        const transient = isTransientMcpError(error);
        // Why, without secrets: the HTTP status where there is one, and the start of the
        // message. Headers and the request body are never logged.
        const status = httpStatusOf(error);
        const reason = messageOf(error).slice(0, 200);
        log.warn(
          {
            tool: name,
            attempt: attempt + 1,
            transient,
            kind: describeError(error),
            httpStatus: status,
            message: reason,
          },
          `mcp call failed (attempt ${attempt + 1} of ${this.maxRetries + 1}, ${describeError(error)}${
            status === null ? '' : `, HTTP ${status}`
          }, ${transient ? 'will retry' : 'not retried'}): ${reason.slice(0, 80)}`,
        );
        if (!transient) break;
        if (isRateLimited(error)) {
          if (rateLimitedRetries >= MCP_RATE_LIMIT_MAX_RETRIES) break;
          wait = this.rateLimitWait(error, rateLimitedRetries);
          rateLimitedRetries += 1;
        } else {
          if (otherRetries >= this.maxRetries) break;
          wait = this.backoffBaseMs * 2 ** otherRetries * (1 + this.random() * MCP_JITTER_FRACTION);
          otherRetries += 1;
        }
      } finally {
        this.release();
      }
      await this.sleep(wait);
    }

    // A tool that answered "your input is wrong" says nothing about the server's health.
    if (isTransientMcpError(lastError)) this.recordFailure();
    return err(toAppError(lastError));
  }

  async close(): Promise<void> {
    await this.dropConnection();
  }

  // --- one attempt ---------------------------------------------------------

  /** Exponential from 1 s with jitter, capped at 30 s; the server's Retry-After wins when given. */
  private rateLimitWait(error: unknown, retriesSoFar: number): number {
    const told = retryAfterMsOf(error);
    if (told !== null) return Math.min(told, MCP_RATE_LIMIT_BACKOFF_CAP_MS);
    return Math.min(
      MCP_RATE_LIMIT_BACKOFF_CAP_MS,
      MCP_RATE_LIMIT_BACKOFF_BASE_MS *
        2 ** retriesSoFar *
        (1 + this.random() * MCP_JITTER_FRACTION),
    );
  }

  private async callOnce(name: string, args: Record<string, unknown>): Promise<string> {
    const client = await this.connect();
    const controller = new AbortController();
    let handle: unknown;
    const timeout = new Promise<never>((_, reject) => {
      handle = this.timer.setTimeout(() => {
        controller.abort();
        reject(new McpTimeout());
      }, this.timeoutMs);
    });

    try {
      const result = await Promise.race([
        client.callTool({ name, arguments: args }, undefined, {
          signal: controller.signal,
          // The SDK has its own clock; ours is the one that is injectable.
          timeout: this.timeoutMs + 1000,
        }),
        timeout,
      ]);

      const content = Array.isArray(result.content) ? result.content : [];
      const text = content
        .filter((part): part is { type: 'text'; text: string } => {
          return part?.type === 'text' && typeof part.text === 'string';
        })
        .map((part) => part.text)
        .join('\n');

      if (RATE_LIMIT_TEXT.test(text) && text.length < 500) {
        throw new McpRateLimited(retryAfterMsOf(new Error(text)));
      }
      if (result.isError) {
        // The tool said no. Not retried, and the message is not echoed: it can quote our input.
        throw new AppError('PROVIDER_ERROR', 'The flight data server rejected the request.');
      }
      return text;
    } finally {
      this.timer.clearTimeout(handle);
    }
  }

  private connect(): Promise<Client> {
    if (this.client) return Promise.resolve(this.client);
    this.connecting ??= (async () => {
      const client = new Client(this.clientInfo, { capabilities: {} });
      await client.connect(this.transportFactory());
      this.client = client;
      return client;
    })().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async dropConnection(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.connecting = null;
    if (!client) return;
    try {
      await client.close();
    } catch {
      // Closing a broken connection may itself fail; there is nothing left to do.
    }
  }

  // --- limits --------------------------------------------------------------

  private async acquire(): Promise<void> {
    while (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.active += 1;

    const t = this.now();
    const start = Math.max(t, this.nextStart);
    this.nextStart = start + this.minIntervalMs * (1 + this.random() * MCP_JITTER_FRACTION);
    if (start > t) await this.sleep(start - t);
  }

  private release(): void {
    this.active -= 1;
    this.waiters.shift()?.();
  }

  private recordFailure(): void {
    this.failuresInARow += 1;
    if (this.failuresInARow >= this.failureThreshold) {
      this.openUntil = this.now() + this.circuitOpenMs;
      log.warn({ openMs: this.circuitOpenMs }, 'mcp circuit opened');
    }
  }
}

function httpStatusOf(error: unknown): number | null {
  return error instanceof StreamableHTTPError && typeof error.code === 'number' ? error.code : null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describeError(error: unknown): string {
  if (error instanceof McpTimeout) return 'timeout';
  if (error instanceof StreamableHTTPError) return `http_${error.code ?? 'unknown'}`;
  return error instanceof Error ? error.name : 'unknown';
}

function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof McpTimeout) {
    return new AppError('PROVIDER_TIMEOUT', 'The flight data server did not answer in time.');
  }
  if (isRateLimited(error)) {
    const told = retryAfterMsOf(error);
    return new AppError('RATE_LIMITED', 'The flight data server is limiting requests.', {
      retryAfterSeconds: told !== null ? Math.ceil(told / 1000) : 30,
    });
  }
  return new AppError('PROVIDER_UNAVAILABLE', 'The flight data server could not be reached.');
}
