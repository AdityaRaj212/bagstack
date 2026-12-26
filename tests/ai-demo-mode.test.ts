import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/lib/db')>()),
  getDb: () => holder.db,
}));

import { initSchema, seedDefaultCategories } from '../src/lib/db';
import { DEFAULT_USER_ID } from '../src/lib/auth';
import { FinanceService } from '../src/lib/finance-service';
import { checkDailyBudget, createProvider, resolveProviderName } from '../src/lib/ai';
import { SAMPLE_RECEIPT, SAMPLE_STATEMENT, SAMPLE_TAMPERED } from '../src/lib/ai/samples';
import * as askRoute from '../src/app/api/ai/ask/route';
import * as importRoute from '../src/app/api/ai/import/route';

/** The demo profile is shared by anonymous visitors: no paid calls, no private uploads. */
describe('AI in the demo sandbox', () => {
  let db: DatabaseSync;
  let accountId: string;
  const member = 'demo_test_member';
  const demoRequest = (url: string, body?: unknown) =>
    new Request(`http://localhost${url}`, {
      method: body ? 'POST' : 'GET',
      headers: { cookie: 'apex_demo_mode=true', 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });

  beforeEach(() => {
    vi.stubEnv('AI_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    // Any attempt to reach a model fails the test instead of leaving the machine
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('unexpected network call'); }));
    db = new DatabaseSync(':memory:');
    holder.db = db;
    initSchema(db);
    db.prepare('INSERT OR IGNORE INTO users (id, email, name) VALUES (?, ?, ?)').run(DEFAULT_USER_ID, 'demo@test.local', 'Demo');
    seedDefaultCategories(db, DEFAULT_USER_ID);
    accountId = new FinanceService(db).createAccount({ userId: DEFAULT_USER_ID, name: 'Savings', type: 'savings', openingBalance: 0 })!.id;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('is always offline, while signed-in profiles use the configured provider', () => {
    expect(resolveProviderName('imports', DEFAULT_USER_ID)).toBe('offline');
    expect(createProvider(db, DEFAULT_USER_ID, 'imports').name).toBe('offline');
    expect(resolveProviderName('imports', member)).toBe('gemini');
    expect(createProvider(db, member, 'imports').name).toBe('gemini');
  });

  it('keeps working when the paid budget is used up', () => {
    db.prepare(`INSERT INTO ai_usage_log (id, user_id, provider, model, task, cost_micro_usd, status) VALUES ('l1', ?, 'gemini', 'm', 'query', 99000000, 'ok')`).run(member);
    expect(checkDailyBudget(db, member, 'imports')).toMatch(/limit/);
    expect(checkDailyBudget(db, DEFAULT_USER_ID, 'imports')).toBeNull();
  });

  it('reports offline and answers questions without a model call', async () => {
    await expect((await askRoute.GET(demoRequest('/api/ai/ask'))).json()).resolves.toMatchObject({ questions: { provider: 'offline' }, imports: { provider: 'offline', supportsBinaryInput: false } });
    const res = await askRoute.POST(demoRequest('/api/ai/ask', { question: "What's my total balance right now?" }));
    expect(res.status).toBe(200);
    expect(Object.keys(await res.json()).sort()).toEqual(['answer', 'ok', 'view']); // not which query ran
    expect(fetch).not.toHaveBeenCalled();
  });

  it('imports the samples', async () => {
    for (const [text, kind] of [[SAMPLE_STATEMENT, 'statement'], [SAMPLE_TAMPERED, 'statement'], [SAMPLE_RECEIPT, 'receipt']]) {
      const res = await importRoute.POST(demoRequest('/api/ai/import', { action: 'extract', accountId, kind, format: 'text', text, fileName: 'my-private-name.txt' }));
      expect(res.status).toBe(200);
      expect((await res.json()).batch.fileName).toBeNull();
    }
  });

  it('refuses any other document and stores nothing', async () => {
    for (const doc of [
      { format: 'text', text: `${SAMPLE_STATEMENT}\n01/06/2026 MY REAL BANK ROW 10.00` },
      { format: 'pdf', base64: 'JVBERi0=' },
      { format: 'image', mediaType: 'image/png', base64: 'iVBORw0=' },
      { format: 'pdf', base64: 'JVBERi0=', text: SAMPLE_STATEMENT },
    ]) {
      const res = await importRoute.POST(demoRequest('/api/ai/import', { action: 'extract', accountId, kind: 'statement', ...doc }));
      expect(res.status).toBe(403);
    }
    expect(db.prepare('SELECT COUNT(*) as c FROM ai_import_batches').get()).toEqual({ c: 0 });
  });
});
