'use client';

import React, { useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { formatDateWithWeekday, parseDateParts, toDateKey } from '@/lib/date';
import { Popover } from './ui';

export interface ModernDatePickerProps {
  value: string; // Format: "YYYY-MM-DD"
  onChange: (date: string) => void;
  placeholder?: string;
  minDate?: string;
  maxDate?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  showPresets?: boolean;
  align?: 'start' | 'end';
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const DAYS_OF_WEEK = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

const toDate = (value: string): Date | null => {
  const parts = parseDateParts(value);
  return parts && new Date(parts.year, parts.month - 1, parts.day);
};

const plus = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** The same day next month, or its last day when it is shorter: 31 January gives 28 February. */
const nextMonth = (date: Date) => {
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 2, 0).getDate();
  return new Date(date.getFullYear(), date.getMonth() + 1, Math.min(date.getDate(), lastDay));
};

export const ModernDatePicker: React.FC<ModernDatePickerProps> = ({
  value,
  onChange,
  placeholder = 'Select date',
  minDate,
  maxDate,
  disabled = false,
  required = false,
  id,
  showPresets = true,
  align = 'start',
}) => {
  const trigger = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  // The day the arrow keys are on, and the month on show, both set on opening
  const [focused, setFocused] = useState('');
  const [view, setView] = useState({ year: 0, month: 0 });

  const today = toDateKey(new Date());
  const outOfRange = (day: string) => Boolean((minDate && day < minDate) || (maxDate && day > maxDate));

  const show = (date: Date) => setView({ year: date.getFullYear(), month: date.getMonth() });
  const stepMonth = (by: number) => show(new Date(view.year, view.month + by, 1));

  const open = () => {
    const start = toDate(value) ?? new Date();
    setFocused(toDateKey(start));
    show(start);
    setIsOpen(true);
  };

  const close = () => {
    setIsOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };

  const choose = (day: string) => {
    if (outOfRange(day)) return;
    onChange(day);
    close();
  };

  // Focus stays on the button while the calendar is open, so it handles the keys
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!isOpen) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        open();
      }
      return;
    }
    if (event.key === 'Tab') {
      setIsOpen(false);
      return;
    }
    const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (move) {
      event.preventDefault();
      const next = plus(toDate(focused) ?? new Date(), move);
      setFocused(toDateKey(next));
      show(next);
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      stepMonth(event.key === 'PageUp' ? -1 : 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setFocused(today);
      show(new Date());
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(focused);
    }
  };

  // Six weeks, starting on the Sunday on or before the 1st
  const days = useMemo(() => {
    const first = new Date(view.year, view.month, 1);
    const start = plus(first, -first.getDay());
    return Array.from({ length: 42 }, (_, index) => plus(start, index));
  }, [view]);

  const now = new Date();
  const presets = [
    { label: 'Yesterday', date: plus(now, -1) },
    { label: 'Today', date: now },
    { label: 'Tomorrow', date: plus(now, 1) },
    { label: 'In a week', date: plus(now, 7) },
    { label: 'In a month', date: nextMonth(now) },
  ].filter(preset => !outOfRange(toDateKey(preset.date)));

  return (
    <div style={{ position: 'relative' }}>
      <button
        ref={trigger}
        id={id}
        type="button"
        className="form-input date-trigger"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => (isOpen ? close() : open())}
        onKeyDown={onKeyDown}
        style={{ paddingRight: value && !required ? '2.25rem' : undefined }}
      >
        <Calendar size={16} className="muted" aria-hidden />
        <span className={`truncate num ${value ? '' : 'muted'}`}>{value ? formatDateWithWeekday(value) : placeholder}</span>
      </button>

      {value && !required && !disabled && (
        <button
          type="button"
          className="btn-icon"
          onClick={() => onChange('')}
          aria-label="Clear date"
          style={{ position: 'absolute', right: 3, top: '50%', transform: 'translateY(-50%)', width: 30, height: 30 }}
        >
          <X size={14} />
        </button>
      )}

      {isOpen && (
        <Popover anchor={trigger} onClose={close} align={align} className="calendar" role="dialog" aria-label="Choose a date">
          <div className="spread" style={{ marginBottom: '0.5rem' }}>
            <span className="strong" aria-live="polite">{MONTH_NAMES[view.month]} {view.year}</span>
            <span style={{ display: 'flex' }}>
              <button type="button" className="btn-icon" onClick={() => stepMonth(-1)} aria-label="Previous month"><ChevronLeft size={17} /></button>
              <button type="button" className="btn-icon" onClick={() => stepMonth(1)} aria-label="Next month"><ChevronRight size={17} /></button>
            </span>
          </div>
          <div className="calendar-grid">
            {DAYS_OF_WEEK.map(day => <span key={day}>{day}</span>)}
            {days.map(date => {
              const key = toDateKey(date);
              return (
                <button
                  key={key}
                  type="button"
                  className="calendar-day"
                  tabIndex={-1}
                  disabled={outOfRange(key)}
                  aria-label={formatDateWithWeekday(key)}
                  aria-current={key === today ? 'date' : undefined}
                  aria-pressed={key === value}
                  data-outside={date.getMonth() !== view.month || undefined}
                  data-focused={key === focused || undefined}
                  onClick={() => choose(key)}
                >
                  {date.getDate()}
                </button>
              );
            })}
          </div>
          {showPresets && (
            <div className="cluster" style={{ gap: '0.25rem', marginTop: '0.5rem', paddingTop: '0.5rem', borderTop: '1px solid var(--border-subtle)' }}>
              {presets.map(preset => (
                <button key={preset.label} type="button" className="btn-ghost btn-sm" style={{ padding: '0 0.4375rem' }} onClick={() => choose(toDateKey(preset.date))}>
                  {preset.label}
                </button>
              ))}
            </div>
          )}
        </Popover>
      )}
    </div>
  );
};
