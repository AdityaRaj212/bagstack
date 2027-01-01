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
import * as tagsRoute from '../src/app/api/tags/route';

const OTHER_USER_ID = 'user-other';

describe('Deleting a tag', () => {
  let db: DatabaseSync;
  let service: FinanceService;

  // Signed in as the demo user throughout.
  const remove = (id: string) =>
    tagsRoute.DELETE(new Request(`http://localhost/api/tags?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { cookie: 'apex_demo_mode=true' },
    }));

  const taggedExpense = (userId: string) => {
    const account = service.createAccount({ userId, name: 'Bank', type: 'savings', openingBalance: 5000 }) as any;
    service.createTransaction({ userId,
      accountId: account.id, type: 'expense', amount: 5000, date: '2026-12-01', tags: ['trip'],
    } as any);
    return service.getTags(userId).find((t: any) => t.name === 'trip');
  };
  const links = (tagId: string) =>
    (db.prepare('SELECT COUNT(*) AS n FROM transaction_tags WHERE tag_id = ?').get(tagId) as any).n;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    holder.db = db;
    initSchema(db);
    const addUser = db.prepare('INSERT OR IGNORE INTO users (id, email, name) VALUES (?, ?, ?)');
    addUser.run(DEFAULT_USER_ID, 'demo@test.local', 'Demo');
    addUser.run(OTHER_USER_ID, 'other@test.local', 'Other');
    service = new FinanceService(db);
  });

  it("leaves another user's tag and its transactions alone", async () => {
    const tag = taggedExpense(OTHER_USER_ID);
    expect(links(tag.id)).toBe(1);

    const res = await remove(tag.id);

    expect(links(tag.id)).toBe(1);
    expect(service.getTags(OTHER_USER_ID).map((t: any) => t.id)).toContain(tag.id);
    expect(res.ok).toBe(false);
    expect((await res.json()).error).toBe('Tag not found');
  });

  it("removes the user's own tag and its links", async () => {
    const tag = taggedExpense(DEFAULT_USER_ID);
    expect(links(tag.id)).toBe(1);

    expect((await remove(tag.id)).status).toBe(200);

    expect(links(tag.id)).toBe(0);
    expect(service.getTags(DEFAULT_USER_ID).map((t: any) => t.id)).not.toContain(tag.id);
  });
});
