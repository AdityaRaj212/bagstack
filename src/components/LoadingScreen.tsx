'use client';

import React from 'react';
import { BrandMark } from './BrandMark';

/** Shown while the session is checked, before there is a page to hold the shape of. */
export const LoadingScreen: React.FC<{ message?: string }> = ({ message = 'Loading…' }) => (
  <div role="status" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', alignContent: 'center', gap: '1rem' }}>
    <BrandMark size={40} />
    <div style={{ position: 'relative', width: 120, height: 2, overflow: 'hidden', background: 'var(--chart-track)' }}>
      <div style={{ width: '35%', height: '100%', background: 'var(--brand-primary)', animation: 'loadingBar 1.1s ease-in-out infinite' }} />
    </div>
    <span className="sr-only">{message}</span>
  </div>
);
