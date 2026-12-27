'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('App Error caught by boundary:', error);
  }, [error]);

  return (
    <div role="alert" className="stack" style={{ maxWidth: '46ch', margin: '18vh auto 0', padding: '0 1rem' }}>
      <div className="stack stack-sm">
        <h1 style={{ fontSize: '1.375rem' }}>This page didn’t load</h1>
        <p className="secondary">
          Something went wrong while showing it. Your records are not affected. Try again, or go back to the overview.
        </p>
      </div>
      <div className="cluster">
        <button type="button" className="btn-primary" onClick={() => reset()}>Try again</button>
        <Link href="/" className="btn-secondary">Go to overview</Link>
      </div>
    </div>
  );
}
