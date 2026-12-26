import { payeeOf } from './narration';
import type { Row } from './rows';
import { signedBalance } from './summary';
import type { Direction, ParsedTransaction, StatementLayout } from './types';
import { isZero, negate, type Figure } from './values';

/**
 * Interprets the rows of a table. What can't be read becomes '' so that the review
 * step stops at it. Nothing is worked out from the balances here: they are the
 * independent check on these figures, and only stay one if they don't produce them.
 */
export function toTransactions(rows: Row[], dates: string[], layout: StatementLayout): ParsedTransaction[] {
  // In a single amount column with minus signs, a figure without one is money in
  const signed = rows.some(row => row.figures.amount?.value.startsWith('-'));
  const transactions = rows.map((row, i) => {
    const narration = readNarration(row.narration, layout);
    const { balance } = row.figures;
    return { ...readAmount(row, signed), date: dates[i], balance: balance ? signedBalance(balance) : null, payee: payeeOf(narration), narration };
  });
  // A row without an amount is only left out when the balance shows that no money moved
  return transactions.filter((t, i) => {
    const moved = rows[i].unclear || Object.values(amountsOf(rows[i])).some(f => !isZero(f.value));
    return moved || t.balance === null || ![transactions[i - 1], transactions[i + 1]].some(next => next?.balance === t.balance);
  });
}

const amountsOf = ({ figures: { debit, credit, amount } }: Row): Figure[] => [debit, credit, amount].filter(f => f !== undefined);

function readAmount(row: Row, signed: boolean): { direction: Direction; amount: string } {
  const { debit, credit, amount } = row.figures;
  const [out, into] = [debit, credit].map(f => (f && !isZero(f.value) ? f.value : null));
  const unreadable = { direction: 'debit', amount: '' } as const;
  if (row.unclear || (out && into)) return unreadable;
  if (out) return withoutSign('debit', out);
  if (into) return withoutSign('credit', into);
  if (!amount || isZero(amount.value)) return unreadable;
  const marker = amount.marker ?? row.marker;
  if (marker) return withoutSign(marker === 'dr' ? 'debit' : 'credit', amount.value.replace('-', ''));
  return signed ? withoutSign('credit', amount.value) : unreadable;
}

/** A minus turns a figure around: "-500.00" under Withdrawals is money that came back. */
function withoutSign(direction: Direction, value: string): { direction: Direction; amount: string } {
  if (!value.startsWith('-')) return { direction, amount: value };
  return { direction: direction === 'debit' ? 'credit' : 'debit', amount: negate(value) };
}

/** Joins the printed lines. A bank that cuts its text at a fixed width can split a word, so a full line is joined without a space. */
function readNarration(lines: string[], { wrapAt = Infinity, narrationNoise = [] }: StatementLayout): string {
  const joined = lines.reduce((text, line, i) => text + (i > 0 && lines[i - 1].length < wrapAt ? ' ' : '') + line, '');
  return narrationNoise.reduce((text, noise) => text.replace(noise, ''), joined).replace(/\s+/g, ' ').trim();
}
