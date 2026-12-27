import { describe, it, expect } from 'vitest';
import { daysUntil, formatDateDMY, formatDateWithWeekday, formatDue, formatMonthYear, parseDMYToISO, toDateKey } from '../src/lib/date';

describe('date utilities', () => {
  it('formats YYYY-MM-DD into DD-MM-YYYY', () => {
    expect(formatDateDMY('2026-09-08')).toBe('08-09-2026');
    expect(formatDateDMY('2024-01-01')).toBe('01-01-2024');
    expect(formatDateDMY('2025-12-31')).toBe('31-12-2025');
  });

  it('formats ISO timestamp strings into DD-MM-YYYY', () => {
    expect(formatDateDMY('2026-09-08T14:32:00.000Z')).toBe('08-09-2026');
  });

  it('handles null or empty date gracefully', () => {
    expect(formatDateDMY('')).toBe('');
    expect(formatDateDMY(null)).toBe('');
    expect(formatDateDMY(undefined)).toBe('');
  });

  it('formats date with weekday accurately', () => {
    // 2026-09-08 is a Tuesday
    expect(formatDateWithWeekday('2026-09-08')).toBe('08-09-2026 (Tue)');
  });

  it('formats month and year', () => {
    expect(formatMonthYear('2026-09')).toBe('Sep 2026');
    expect(formatMonthYear('2024-01')).toBe('Jan 2024');
  });

  it('converts DD-MM-YYYY back to ISO YYYY-MM-DD', () => {
    expect(parseDMYToISO('08-09-2026')).toBe('2026-09-08');
    expect(parseDMYToISO('8/9/2026')).toBe('2026-09-08');
  });

  it('takes the calendar date where the user is, also just after midnight', () => {
    expect(toDateKey(new Date(2026, 11, 5, 0, 10))).toBe('2026-12-05');
    expect(toDateKey(new Date(2026, 11, 5, 23, 50))).toBe('2026-12-05');
  });

  it('counts days by the calendar, whatever the time of day', () => {
    const lateEvening = new Date(2026, 1, 27, 23, 50);
    expect(daysUntil('2026-02-27', lateEvening)).toBe(0);
    expect(daysUntil('2026-02-28', lateEvening)).toBe(1);
    expect(daysUntil('2026-03-01', lateEvening)).toBe(2);
    expect(daysUntil('2026-02-24', lateEvening)).toBe(-3);
    expect(daysUntil(null, lateEvening)).toBeNull();
  });

  it('says when something is due', () => {
    const today = new Date(2026, 11, 5);
    expect(formatDue('2026-12-05', today)).toBe('Today');
    expect(formatDue('2026-12-06', today)).toBe('Tomorrow');
    expect(formatDue('2026-12-10', today)).toBe('In 5 days');
    expect(formatDue('2026-12-04', today)).toBe('1 day late');
    expect(formatDue('2027-01-20', today)).toBe('20 Jan 2027');
    expect(formatDue('', today)).toBe('No date');
  });
});
