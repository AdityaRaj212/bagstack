import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/lib/db')>()),
  getDb: () => holder.db,
}));

import { initSchema } from '../src/lib/db';
import { DEFAULT_USER_ID } from '../src/lib/auth';
import { FinanceService } from '../src/lib/finance-service';
import * as accountsRoute from '../src/app/api/accounts/route';

describe('Adding an account', () => {
  let db: DatabaseSync;
  const add = (body: Record<string, unknown>) =>
    accountsRoute.POST(new Request('http://localhost/api/accounts', {
      method: 'POST',
      headers: { cookie: 'apex_demo_mode=true', 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'savings', ...body }),
    }));
  const defaults = () => new FinanceService(db).getAccounts(DEFAULT_USER_ID).filter((a: any) => a.is_default).map((a: any) => a.name);

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    holder.db = db;
    initSchema(db);
    db.prepare('INSERT OR IGNORE INTO users (id, email, name) VALUES (?, ?, ?)').run(DEFAULT_USER_ID, 'demo@test.local', 'Demo');
    db.prepare('DELETE FROM accounts WHERE user_id = ?').run(DEFAULT_USER_ID);
  });

  it('makes it the default only when that was asked for', async () => {
    expect((await add({ name: 'First' })).status).toBe(201);
    expect((await add({ name: 'Second' })).status).toBe(201);
    expect(defaults()).toEqual(['First']);
    expect((await add({ name: 'Third', isDefault: true })).status).toBe(201);
    expect(defaults()).toEqual(['Third']);
  });
});
