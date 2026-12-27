import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const holder = vi.hoisted(() => ({ db: null as unknown, sendMail: null as any }));
vi.mock('../src/lib/db', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/lib/db')>()),
  getDb: () => holder.db,
}));
// Nothing leaves the computer: the real mailer runs on a fake transport
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: (mail: unknown) => holder.sendMail(mail) }) } }));

import { initSchema } from '../src/lib/db';
import { sendVerificationEmail } from '../src/lib/mailer';
import { POST } from '../src/app/api/support/route';

const MESSAGE = 'The loan schedule shows the wrong month.';
let ip = 0;

describe('Help form', () => {
  const send = (body: unknown, cookie = '') =>
    POST(new Request('http://localhost/api/support', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.0.0.${ip}`, cookie },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }));
  const mail = () => holder.sendMail.mock.calls[0][0];

  beforeEach(() => {
    ip += 1;
    vi.stubEnv('SMTP_PASS', 'fake');
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('SUPPORT_EMAIL', 'help@test.local');
    for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
    holder.sendMail = vi.fn().mockResolvedValue({ messageId: 'm1' });
    const db = new DatabaseSync(':memory:');
    holder.db = db;
    initSchema(db);
    db.prepare('INSERT INTO users (id, email, name, owner_email) VALUES (?, ?, ?, ?)').run('u1', 'me+work@test.com', 'Me', 'me@test.com');
    db.prepare('INSERT INTO user_sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run('tok', 'u1', Date.now() + 60_000);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('sends a visitor’s message to us, with replies going to them', async () => {
    const res = await send({ kind: 'problem', message: MESSAGE, email: 'visitor@test.com', page: '/' });
    expect(res.status).toBe(200);
    expect(mail()).toMatchObject({ to: 'help@test.local', replyTo: 'visitor@test.com', subject: `[Bagstack] Problem: ${MESSAGE}` });
    expect(mail().text).toContain('not verified');
    expect(mail().html).toBeUndefined();
  });

  it('uses the session’s address for a signed-in user, whatever the form says', async () => {
    const res = await send({ kind: 'feature', message: MESSAGE, email: 'someone-else@test.com', page: '/loans' }, 'apex_session_token=tok');
    expect((await res.json()).replyTo).toBe('me@test.com');
    expect(mail().replyTo).toBe('me@test.com');
    expect(mail().text).toContain('Page: /loans');
  });

  it('asks visitors and demo users for one valid address', async () => {
    for (const email of [undefined, '', 'nope', 'a@test.com, b@test.com', 'a@test.com\r\nBcc: b@test.com']) {
      const res = await send({ kind: 'question', message: MESSAGE, email }, 'apex_demo_mode=true');
      expect(res.status).toBe(400);
      expect((await res.json()).needsEmail).toBe(true);
    }
    expect(holder.sendMail).not.toHaveBeenCalled();
  });

  it('turns away empty, overlong and malformed messages', async () => {
    const email = 'visitor@test.com';
    for (const body of ['not json', { kind: 'problem', message: '   hi   ', email }, { kind: 'problem', message: 'x'.repeat(4001), email }, { kind: 'other', message: MESSAGE, email }]) {
      expect((await send(body)).status).toBe(400);
    }
    expect(holder.sendMail).not.toHaveBeenCalled();
  });

  it('keeps line breaks out of the subject and query strings out of the mail', async () => {
    await send({ kind: 'problem', message: 'First line\r\nBcc: x@test.com', email: 'visitor@test.com', page: '/transactions?search=Clinic' });
    expect(mail().subject).toBe('[Bagstack] Problem: First line Bcc: x@test.com');
    expect(mail().text).not.toContain('Clinic');
  });

  it('says so when the mail could not be sent, without the server’s reason', async () => {
    holder.sendMail.mockRejectedValue(new Error('535 secret detail'));
    const res = await send({ kind: 'problem', message: MESSAGE, email: 'visitor@test.com' });
    expect(res.status).toBe(502);
    expect((await res.json()).error).not.toContain('535');
  });

  it('stops after five messages in an hour from one connection', async () => {
    const body = { kind: 'problem', message: MESSAGE, email: 'visitor@test.com' };
    for (let i = 0; i < 5; i += 1) expect((await send(body)).status).toBe(200);
    expect((await send(body)).status).toBe(429);
    expect(holder.sendMail).toHaveBeenCalledTimes(5);
  });

  it('still sends sign-in codes through the shared mailer', async () => {
    expect(await sendVerificationEmail('me@test.com', '123456')).toEqual({ success: true, messageId: 'm1' });
    expect(mail()).toMatchObject({ to: 'me@test.com', subject: '123456 is your Bagstack login code' });
    expect(mail().html).toContain('123 456');
  });
});
