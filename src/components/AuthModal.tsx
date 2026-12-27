'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '@/context/AppContext';
import { Modal, Field, Notice } from './ui';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { showToast, triggerRefresh } = useApp();

  const [step, setStep] = useState<'email' | 'otp'>('email');
  const [email, setEmail] = useState('');
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [devOtpNotice, setDevOtpNotice] = useState<{ code?: string; error?: string } | null>(null);

  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  // Reset state when opening
  useEffect(() => {
    if (isOpen) {
      setStep('email');
      setDigits(['', '', '', '', '', '']);
      setErrorMsg('');
      setLoading(false);
    }
  }, [isOpen]);

  // Resend Countdown timer
  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setTimeout(() => setCountdown(c => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  if (!isOpen) return null;

  // Step 1: Send OTP to email
  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorMsg('Please enter a valid email address');
      return;
    }

    setLoading(true);
    setErrorMsg('');

    try {
      const res = await fetch('/api/auth/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send code');

      setStep('otp');
      setCountdown(60);

      if (process.env.NODE_ENV !== 'production' && !data.emailSent && data.devCode) {
        setDevOtpNotice({ code: data.devCode, error: data.smtpError });
        showToast('The email could not be sent. The code is shown on screen.', 'error');
        // Auto-fill the code for testing convenience
        setDigits(data.devCode.split(''));
      } else {
        setDevOtpNotice(null);
        showToast(`Verification code sent to ${cleanEmail}`);
        setDigits(['', '', '', '', '', '']);
      }

      // Focus first digit input
      setTimeout(() => {
        inputRefs.current[0]?.focus();
      }, 100);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to send verification code');
    } finally {
      setLoading(false);
    }
  };

  // Step 2: Verify OTP
  const handleVerifyOtp = async (codeStr: string) => {
    if (codeStr.length !== 6) return;

    setLoading(true);
    setErrorMsg('');

    try {
      const res = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), code: codeStr }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Verification failed');

      showToast(`Welcome, ${data.user.name}!`);
      triggerRefresh();
      onSuccess?.();
      onClose();

      // Set demo mode cookie to false to ensure authenticated session takes priority
      document.cookie = 'apex_demo_mode=false; path=/; max-age=0';
    } catch (err: any) {
      setErrorMsg(err.message || 'Verification failed');
      setDigits(['', '', '', '', '', '']);
      inputRefs.current[0]?.focus();
    } finally {
      setLoading(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text');
    // Extract numbers, stripping spaces/dashes/newlines
    const clean = pasted.replace(/\D/g, '').slice(0, 6);
    if (!clean) return;

    const nextDigits = ['', '', '', '', '', ''];
    for (let i = 0; i < clean.length; i++) {
      nextDigits[i] = clean[i];
    }
    setDigits(nextDigits);

    if (clean.length === 6) {
      handleVerifyOtp(clean);
    } else {
      inputRefs.current[clean.length]?.focus();
    }
  };

  const handleDigitChange = (index: number, val: string) => {
    const singleVal = val.replace(/\D/g, '').slice(-1);
    const nextDigits = [...digits];
    nextDigits[index] = singleVal;
    setDigits(nextDigits);

    if (singleVal && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }

    // Auto submit if all 6 digits are filled
    const fullCode = nextDigits.join('');
    if (fullCode.length === 6) {
      handleVerifyOtp(fullCode);
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handleResend = async () => {
    if (countdown > 0) return;
    setCountdown(60);
    setErrorMsg('');
    try {
      const res = await fetch('/api/auth/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      if (!data.emailSent && data.devCode) {
        setDevOtpNotice({ code: data.devCode, error: data.smtpError });
        setDigits(data.devCode.split(''));
        showToast('The email could not be sent. The new code is shown on screen.', 'error');
      } else {
        setDevOtpNotice(null);
        showToast('A new 6-digit code was sent to your email');
        setDigits(['', '', '', '', '', '']);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to resend code');
    }
  };

  if (step === 'email') {
    return (
      <Modal
        title="Sign in to Bagstack"
        description="No password needed. New here? The same steps create your account."
        size="sm"
        onClose={onClose}
        onSubmit={handleSendEmail}
        footer={
          <button type="submit" className="btn-primary btn-block" disabled={loading}>
            {loading ? 'Sending code…' : 'Email me a code'}
          </button>
        }
      >
        <Field label="Email address" error={errorMsg} hint="We’ll send a 6-digit code to this address.">
          <input
            type="email"
            required
            autoFocus
            autoComplete="email"
            className="form-input"
            placeholder="name@example.com"
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
        </Field>
      </Modal>
    );
  }

  const complete = digits.join('').length === 6;
  return (
    <Modal
      title="Enter your code"
      description={`Sent to ${email}`}
      size="sm"
      onClose={onClose}
      footer={
        <button type="button" className="btn-primary btn-block" disabled={loading || !complete} onClick={() => handleVerifyOtp(digits.join(''))}>
          {loading ? 'Checking…' : 'Sign in'}
        </button>
      }
    >
      <div className="stack">
        {errorMsg && <Notice tone="danger" role="alert">{errorMsg}</Notice>}

        {process.env.NODE_ENV !== 'production' && devOtpNotice && (
          <Notice tone="warning" title="Development only: the email was not sent">
            The mail server refused the sign-in, so check the SMTP app password. Your code is <strong className="num">{devOtpNotice.code}</strong>, already filled in below.
          </Notice>
        )}

        <div role="group" aria-label="6-digit code" onPaste={handlePaste} style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: '0.5rem' }}>
          {digits.map((digit, idx) => (
            <input
              key={idx}
              ref={el => { inputRefs.current[idx] = el; }}
              type="text"
              inputMode="numeric"
              autoComplete={idx === 0 ? 'one-time-code' : 'off'}
              aria-label={`Digit ${idx + 1}`}
              maxLength={1}
              value={digit}
              onChange={e => handleDigitChange(idx, e.target.value)}
              onKeyDown={e => handleKeyDown(idx, e)}
              className="form-input num"
              style={{ height: 52, padding: 0, textAlign: 'center', fontSize: '1.375rem', fontWeight: 600 }}
            />
          ))}
        </div>

        <div className="spread">
          <button type="button" className="link" onClick={() => setStep('email')}>Use another email</button>
          <button type="button" className="link" onClick={handleResend} disabled={countdown > 0}>
            {countdown > 0 ? `Send again in ${countdown}s` : 'Send a new code'}
          </button>
        </div>
      </div>
    </Modal>
  );
};
