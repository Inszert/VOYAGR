import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/db/schema-check', () => ({ checkSchema: vi.fn() }));
vi.mock('@/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/db')>()),
  checkDatabaseHealth: vi.fn(async () => ({ configured: true, reachable: true })),
}));

import { checkSchema } from '@/db/schema-check';
import { GET } from './route';

afterEach(() => vi.clearAllMocks());

describe('GET /api/health schema', () => {
  it('goes degraded and names the missing tables', async () => {
    vi.mocked(checkSchema).mockResolvedValue({
      database: 'railway',
      schema: 'public',
      missing: ['kiwi_offers', 'travel_watches'],
    });
    const response = await GET();
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.status).toBe('degraded');
    expect(body.database.schema).toBe('missing:[kiwi_offers,travel_watches]');
  });

  it('reports schema ok when nothing is missing', async () => {
    vi.mocked(checkSchema).mockResolvedValue({
      database: 'railway',
      schema: 'public',
      missing: [],
    });
    const body = await (await GET()).json();
    expect(body.database.schema).toBe('ok');
  });

  it('does not throw when the checker fails', async () => {
    vi.mocked(checkSchema).mockRejectedValue(new Error('boom'));
    const response = await GET();
    expect(response.status).toBe(503);
    expect((await response.json()).database.schema).toBe('unchecked');
  });
});
