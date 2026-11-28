import { NextResponse } from 'next/server';
import { checkDatabaseHealth } from '@/db';
import { checkSchema } from '@/db/schema-check';
import { getCapabilities } from '@/lib/env';
import { getLogger } from '@/lib/logger';
import { toLogPayload, toProblemDetails } from '@/lib/errors';
import { reportedStatus, summariseProviderHealth } from '@/providers/health-summary';
import { getProviderRegistry } from '@/providers/registry';

/**
 * Health endpoint.
 *
 * Reports what is configured and reachable, for CI, deployment checks and the
 * end-to-end smoke test.
 *
 * What it deliberately does not report: connection strings, key values, provider
 * credentials or environment variable contents. Capabilities are booleans. A
 * health endpoint that leaks configuration is a reconnaissance gift.
 */

const log = getLogger('api.health');

// Health must reflect live state, never a cached response.
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const startedAt = Date.now();

  try {
    const registry = getProviderRegistry();
    const capabilities = getCapabilities();

    const [database, providers] = await Promise.all([checkDatabaseHealth(), registry.checkAll()]);

    // An absent slot is configuration, not an outage: it is listed but never
    // degrades the status. A configured provider that is down still does.
    const providerSummary = summariseProviderHealth(Object.values(providers));

    // Unconfigured optional dependencies are expected in the foundation and do
    // not make the service unhealthy. Only a configured-but-unreachable database
    // degrades it.
    const databaseDegraded = database.configured && !database.reachable;

    // Only worth asking once the database answers. Missing tables degrade the status; they never
    // crash the server. The names are table names, not secrets.
    let schema: string | null = null;
    if (database.configured && database.reachable) {
      try {
        const checked = await checkSchema();
        schema = !checked
          ? null
          : checked.missing.length > 0
            ? `missing:[${checked.missing.join(',')}]`
            : 'ok';
      } catch (error) {
        log.error(toLogPayload(error), 'schema check failed');
        schema = 'unchecked';
      }
    }
    const schemaDegraded = schema !== null && schema !== 'ok';
    const status =
      databaseDegraded || schemaDegraded || !providerSummary.healthy ? 'degraded' : 'ok';

    return NextResponse.json(
      {
        status,
        service: 'voyagr',
        checkedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        capabilities: {
          database: capabilities.database,
          redis: capabilities.redis,
          backgroundJobs: capabilities.bullmq ? 'bullmq' : 'in-process',
          webPush: capabilities.webPush,
          ai: capabilities.liveAi ? 'live' : 'mock',
          providersFullyMocked: registry.isFullyMocked(),
        },
        database: {
          configured: database.configured,
          reachable: database.reachable,
          schema,
        },
        providers: Object.fromEntries(
          Object.entries(providers).map(([kind, health]) => [
            kind,
            { id: health.id, status: reportedStatus(health) },
          ]),
        ),
      },
      {
        status: status === 'ok' ? 200 : 503,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  } catch (error) {
    log.error(toLogPayload(error), 'health check failed');

    return NextResponse.json(toProblemDetails(error), {
      status: 500,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}
