import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DEFAULT_USER_ID, getCurrentUser } from '@/lib/auth';
import { sendSupportEmail } from '@/lib/mailer';
import { getClientIp, rateLimiter } from '@/lib/rate-limiter';
import { MESSAGE_MAX, MESSAGE_MIN, SUPPORT_KINDS, TOO_SHORT } from '@/lib/support';

export const runtime = 'nodejs';

const HOUR = 60 * 60_000;
const NOT_SENT = 'Your message wasn’t sent. Please try again in a few minutes.';

const messageSchema = z.object({
  kind: z.enum(SUPPORT_KINDS.map(kind => kind.value)),
  message: z.string().trim()
    .min(MESSAGE_MIN, TOO_SHORT)
    .max(MESSAGE_MAX, `Please keep it under ${MESSAGE_MAX.toLocaleString('en-IN')} characters.`),
  email: z.string().trim().max(254).optional(),
  // The path only: a query string can carry a payee's name
  page: z.string().max(200).regex(/^\/[\w/-]*$/).optional().catch(undefined),
});

/** The verified address of a signed-in user. Visitors and the shared demo profile have none. */
function signedInEmail(req: Request): string | null {
  try {
    const user = getCurrentUser(req);
    return user.id === DEFAULT_USER_ID ? null : user.ownerEmail || user.email;
  } catch (error: any) {
    if (error?.message?.includes('Unauthorized')) return null;
    throw error;
  }
}

/** Open to visitors as well: the homepage has the same form. */
export async function POST(req: Request) {
  try {
    const parsed = messageSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const error = issue?.path[0] === 'message' ? issue.message : 'Please check the form and try again.';
      return NextResponse.json({ error }, { status: 400 });
    }
    const { kind, message, page } = parsed.data;

    // A signed-in user's address comes from the session, never from the form
    const verified = signedInEmail(req);
    const typed = z.email().safeParse(parsed.data.email);
    const replyTo = verified ?? (typed.success ? typed.data : null);
    if (!replyTo) {
      return NextResponse.json({ error: 'Enter your email address, so we can reply.', needsEmail: true }, { status: 400 });
    }

    // The second limit protects the mailbox: sign-in codes are sent from the same one
    const own = rateLimiter.check(`support:ip:${getClientIp(req)}`, 5, HOUR);
    if (!own.allowed || !rateLimiter.check('support:all', 100, 24 * HOUR).allowed) {
      return NextResponse.json({ error: 'We can’t take more messages right now. Please try again later.' }, { status: 429 });
    }

    const sent = await sendSupportEmail({
      kind: SUPPORT_KINDS.find(item => item.value === kind)!.label,
      message,
      replyTo,
      verified: verified !== null,
      page,
      browser: req.headers.get('user-agent')?.slice(0, 300),
    });
    if (!sent.success) return NextResponse.json({ error: NOT_SENT }, { status: 502 });
    return NextResponse.json({ success: true, replyTo });
  } catch (error) {
    console.error('Support message error:', error);
    return NextResponse.json({ error: NOT_SENT }, { status: 500 });
  }
}
