/**
 * Checks on what a caller asks to be saved. Money is a whole number of minor
 * units (paise) and dates are real YYYY-MM-DD dates; anything else is refused
 * before the first write.
 */

/** The request is wrong. Answered with 400. */
export class ValidationError extends Error {
  readonly name: string = 'ValidationError';
}

/** The account doesn't hold enough money for this. Answered with 400. */
export class InsufficientFundsError extends ValidationError {
  readonly name = 'InsufficientFundsError';
}

/** The row doesn't exist, or belongs to someone else: the caller isn't told which. Answered with 404. */
export class NotFoundError extends Error {
  readonly name = 'NotFoundError';
}

/** An amount in minor units: above zero, unless `min` says otherwise. */
export function assertMinorUnits(value: unknown, field: string, min = 1): asserts value is number {
  if (!Number.isSafeInteger(value)) {
    throw new ValidationError(`${field} must be a whole number of minor units (paise)`);
  }
  if ((value as number) < min) {
    throw new ValidationError(min === 1 ? `${field} must be greater than zero` : `${field} cannot be negative`);
  }
}

/** For balances, which may be negative. */
export const ANY_SIGN = -Infinity;

export function assertNumber(value: unknown, field: string, min = 0): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) {
    throw new ValidationError(`${field} must be a number, ${min} or more`);
  }
}

export function isISODate(value: unknown): value is string {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function assertISODate(value: unknown, field: string): asserts value is string {
  if (!isISODate(value)) throw new ValidationError(`${field} must be a valid date (YYYY-MM-DD)`);
}

export function assertOneOf(value: unknown, allowed: readonly string[], field: string) {
  if (!allowed.includes(value as string)) throw new ValidationError(`${field} must be one of: ${allowed.join(', ')}`);
}
