import { letters, overlap, spanOf, textOf } from './geometry';
import type { Table } from './rows';
import type { Line, StatementLayout } from './types';
import { negate, readFigure, readPeriod, type Figure } from './values';

export interface Summary {
  openingBalance: string | null;
  closingBalance: string | null;
  period: [string, string] | null;
}

/** The usual wordings. A layout adds its own. */
const OPENING = ['Opening Balance', 'Opening Bal', 'Balance Brought Forward', 'Brought Forward', 'Balance B/F', 'B/F'];
const CLOSING = ['Closing Balance', 'Closing Bal', 'Balance Carried Forward', 'Carried Forward', 'Balance C/F', 'C/F'];

/** A balance as a signed amount: an overdrawn one is marked Dr. */
export const signedBalance = ({ value, marker }: Figure) => (marker === 'dr' ? negate(value) : value);

/** The balances and dates a statement prints outside its transactions, on the lines above and below them. */
export function readSummary(above: Line[], { before, after }: Table, layout: StatementLayout): Summary {
  const [upper, lower] = [[...above, ...before.map(r => r.line)], after.map(r => r.line)];
  // The balance column of a "Total" line shows the closing balance too
  const total = after.find(r => r.figures.balance && /\btotal\b/i.test(textOf(r.line.words)))?.figures.balance;
  const closing = balancesOn(lower, 'closing', layout)[0] ?? balancesOn(upper, 'closing', layout).at(-1) ?? (total ? signedBalance(total) : null);
  // A last page can open with the closing balance of the page before it
  const openingBelow = balancesOn(lower, 'opening', layout);
  return {
    openingBalance: balancesOn(upper, 'opening', layout).at(-1) ?? openingBelow.find(balance => balance !== closing) ?? openingBelow[0] ?? null,
    closingBalance: closing,
    // Dates below the table are about something else, such as the period a fee was worked out over
    period: upper.map(line => readPeriod(textOf(line.words))).find(Boolean) ?? null,
  };
}

/** The currency code a statement prints, as in "Currency : INR" or "in INR for the period". */
export function readCurrency(text: string): string | null {
  const [, labelled, inWords] = /\b(?:Currency|CURRENCY)\W{0,3}([A-Z]{3})\b|\bin ([A-Z]{3}) for the period\b/.exec(text) ?? [];
  return labelled ?? inWords ?? null;
}

/** The opening or closing balances printed on these lines, top to bottom. */
export function balancesOn(lines: Line[], kind: 'opening' | 'closing', layout: StatementLayout): string[] {
  const labels = {
    opening: [...OPENING, ...(layout.openingLabels ?? [])].map(letters),
    closing: [...CLOSING, ...(layout.closingLabels ?? [])].map(letters),
  };
  const figures = lines.flatMap((_, i) => labelledFigure(lines, i, labels[kind], [...labels.opening, ...labels.closing]) ?? []);
  return figures.map(signedBalance);
}

/** The figure a label on this line refers to: printed after it, or right below it. */
function labelledFigure(lines: Line[], index: number, labels: string[], allLabels: string[]): Figure | null {
  const { words, y, size } = lines[index];
  const at = findLabel(lines[index], labels);
  if (!at) return null;
  for (let i = at.end; i < words.length && !findLabel({ ...lines[index], words: words.slice(i) }, allLabels, true); i++) {
    const figure = readFigure(words[i].text);
    if (figure) return figure;
  }
  const label = spanOf(words.slice(at.start, at.end));
  for (let i = index + 1; i < lines.length && lines[i].y - y <= 3 * size; i++) {
    const figure = lines[i].words.filter(word => overlap(word, label) > 0).map(word => readFigure(word.text)).find(Boolean);
    if (figure) return figure;
  }
  return null;
}

/** The words whose letters spell out one of these labels, anywhere on the line or only at its start. */
function findLabel({ words }: Line, labels: string[], atStart = false): { start: number; end: number } | null {
  const longest = Math.max(...labels.map(label => label.length));
  for (let start = 0; start < (atStart ? 1 : words.length); start++) {
    if (!letters(words[start].text)) continue;
    let text = '';
    for (let end = start; end < words.length && text.length < longest; end++) {
      text += letters(words[end].text);
      if (labels.includes(text)) return { start, end: end + 1 };
    }
  }
  return null;
}
