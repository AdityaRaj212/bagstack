import React from 'react';

/** Two stacked blocks that read as a B. Same drawing as public/icon.svg. */
export const BrandMark: React.FC<{ size?: number; /** For use on the marigold itself. */ inverse?: boolean }> = ({ size = 26, inverse = false }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
    <rect width="32" height="32" rx="9" fill={inverse ? 'var(--on-signal)' : 'var(--signal)'} />
    <path d="M10 7h8a4.25 4.25 0 0 1 0 8.5h-8zM10 17h9.5a4 4 0 0 1 0 8H10z" fill={inverse ? 'var(--signal)' : 'var(--on-signal)'} />
  </svg>
);
