'use client';

import React, { useState } from 'react';
import { usePathname } from 'next/navigation';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { MESSAGE_MAX, MESSAGE_MIN, SUPPORT_KINDS, TOO_SHORT, type SupportKind } from '@/lib/support';
import { Field, Modal, Segmented } from './ui';

/** State and sending for the help form. The dialog and the homepage lay it out differently. */
function useHelpForm(onSent: (replyTo: string) => void) {
  const { currentUser, isAuthenticated, isDemoMode } = useApp();
  const pathname = usePathname();
  const [kind, setKind] = useState<SupportKind>('problem');
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // Also set when the server no longer knows the session
  const [needsEmail, setNeedsEmail] = useState(false);

  const account = isAuthenticated && !isDemoMode && !needsEmail ? currentUser?.ownerEmail || currentUser?.email : undefined;
  const chosen = SUPPORT_KINDS.find(item => item.value === kind)!;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (sending) return;
    if (message.trim().length < MESSAGE_MIN) return setError(TOO_SHORT);
    setSending(true);
    setError('');
    try {
      const res = await fetch('/api/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, message, email: account ? undefined : email, page: pathname }),
      });
      const data = await res.json();
      if (res.ok) {
        setMessage('');
        onSent(data.replyTo);
      } else {
        if (data.needsEmail) setNeedsEmail(true);
        setError(data.error);
      }
    } catch {
      setError('Your message wasn’t sent. Check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  const fields = (
    <div className="form">
      <Segmented label="What is it about?" value={kind} onChange={setKind} options={SUPPORT_KINDS} block />
      <Field label={chosen.prompt}>
        <textarea className="form-input" rows={5} required maxLength={MESSAGE_MAX} placeholder={chosen.placeholder} value={message} onChange={event => setMessage(event.target.value)} />
      </Field>
      {account ? (
        <p className="form-hint">We’ll reply to {account}.</p>
      ) : (
        <Field label="Your email" hint="Only used to reply to you.">
          <input className="form-input" type="email" required autoComplete="email" maxLength={254} placeholder="you@example.com" value={email} onChange={event => setEmail(event.target.value)} />
        </Field>
      )}
      <p className="form-hint">We also receive the page you are on and your browser’s name. Your financial data isn’t attached.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );

  const send = (
    <button type="submit" className="btn-primary" disabled={sending}>
      {sending && <Loader2 size={15} className="animate-spin" aria-hidden />} Send message
    </button>
  );

  return { fields, send, submit, sending };
}

export const HelpModal = () => {
  const { isHelpOpen } = useApp();
  return isHelpOpen ? <HelpDialog /> : null;
};

const HelpDialog = () => {
  const { closeHelp, showToast } = useApp();
  const { fields, send, submit, sending } = useHelpForm(replyTo => {
    closeHelp();
    showToast(`Message sent. We’ll reply to ${replyTo}`);
  });
  return (
    <Modal
      title="Help"
      description="Report a problem, suggest a feature or ask a question."
      busy={sending}
      onClose={closeHelp}
      onSubmit={submit}
      footer={<><button type="button" className="btn-secondary" onClick={closeHelp} disabled={sending}>Cancel</button>{send}</>}
    >
      {fields}
    </Modal>
  );
};

/** The same form, set into the homepage. */
export const HelpSection = () => {
  const [sentTo, setSentTo] = useState('');
  const { fields, send, submit } = useHelpForm(setSentTo);
  return (
    <section id="help" className="landing-wrap landing-help">
      <div className="landing-prose">
        <h2>Stuck, or missing something?</h2>
        <p>Tell us about a problem, a feature you need, or anything you want to know before you start.</p>
      </div>
      <div className="panel landing-help-form">
        {sentTo ? (
          <div className="stack" role="status">
            <CheckCircle2 size={28} className="income" aria-hidden />
            <div>
              <h3>Message sent</h3>
              <p className="secondary">We’ll reply to {sentTo}.</p>
            </div>
            <div><button type="button" className="btn-secondary" onClick={() => setSentTo('')}>Write another</button></div>
          </div>
        ) : (
          <form className="stack" onSubmit={submit}>{fields}<div>{send}</div></form>
        )}
      </div>
    </section>
  );
};
