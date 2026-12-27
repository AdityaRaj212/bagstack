'use client';

import React from 'react';
import { formatMoney, formatWhole } from '@/lib/money';
import { Rolling, useRolls } from './motion';

interface MoneyDisplayProps {
  /** Minor units, e.g. paise. */
  amount: number;
  currency?: string;
  showSign?: boolean;
  /** Lakhs and crores in short form. */
  compact?: boolean;
  /** Rounded to whole units, for summaries. */
  whole?: boolean;
  /**
   * `flow` colours money coming in and leaves spending in plain ink.
   * `gain` colours both ways, for figures where below zero is bad news.
   */
  tone?: 'none' | 'flow' | 'gain';
  className?: string;
}

export const MoneyDisplay: React.FC<MoneyDisplayProps> = ({
  amount,
  currency = 'INR',
  showSign = false,
  compact = false,
  whole = false,
  tone = 'none',
  className = '',
}) => {
  const rolls = useRolls();
  const text = whole ? formatWhole(amount, currency, { showSign, compact }) : formatMoney(amount, currency, { showSign, compact }).replace('-', '−');
  const colour = tone !== 'none' && amount > 0 ? 'income' : tone === 'gain' && amount < 0 ? 'negative' : '';
  return <span className={`num ${colour} ${className}`}>{rolls ? <Rolling text={text} /> : text}</span>;
};
