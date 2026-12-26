import type { BankProfile, ColumnRole, StatementLayout } from '../../../src/lib/statements/types';
import { PdfWriter, textWidth } from './pdf-writer';
import { ddMonYyyy, dmy, dmyShort, indian, plain, western } from './samples';

/**
 * Prints made-up transactions in any layout, with random spacing, wrapping and page
 * breaks. It only needs the bank's profile, so a new bank is tested as soon as it is added.
 */

/** Usual column widths, in font sizes. */
const WIDTHS: Record<ColumnRole, number> = { date: 8, valueDate: 8, narration: 28, reference: 10, debit: 10, credit: 10, amount: 12, marker: 4, balance: 12, other: 6 };
const FIGURES: ColumnRole[] = ['debit', 'credit', 'amount', 'balance'];
const NARRATIONS = [
  'UPI-ASHA RAO-asha.rao@okhdfcbank-HDFC0000314-120555000001-DINNER', 'NEFT CR-CITI0000004-ACME WIDGETS PVT LTD-SALARY FOR 01/04/2026-N091260012345678',
  'UPI/DR/609312345678/SAMPLE GROCER/YESB/grocer@ybl/Payment of 250.00', 'POS 416021XXXXXX1234 TOTAL ENERGIES FUEL', 'ATM WDL 005815 SAMPLE NAGAR', 'CREDIT INTEREST',
];

export interface RandomStatement {
  pdf: Uint8Array;
  opening: string;
  closing: string;
  rows: Array<{ date: string; amount: string; direction: 'debit' | 'credit'; balance: string; narration: string }>;
}

export function randomStatement(bank: Pick<BankProfile, 'ifscPrefix'>, layout: StatementLayout, seed: number): RandomStatement {
  let state = seed;
  const random = () => (state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const between = (from: number, to: number) => from + Math.floor(random() * (to - from + 1));
  const pick = <T>(options: readonly T[]): T => options[between(0, options.length - 1)];

  const [size, stretch, centred, repeatHeadings, repeatLetterhead] = [between(6, 9), 1 + random() * 0.25, !layout.wrapAt && pick([true, false]), pick([true, false]), pick([true, false])];
  const [printDate, money, blank] = [pick([dmy, dmyShort, ddMonYyyy]), pick([western, indian, plain]), pick(['', '-', '0.00'])];
  const headingAligns = { text: pick(['left', 'center'] as const), figures: pick(['left', 'center', 'right'] as const) };
  const [pitch, rowGap] = [size * (1.15 + random() * 0.3), size * pick([0.3, 0.7, 1.2])];
  let edge = 24;
  const columns = layout.columns.map(({ role, headings }) => {
    const x0 = edge;
    edge += WIDTHS[role] * size * stretch;
    return { role, heading: wrap(pick(headings), edge - x0 - 4, size), x0, x1: edge - 4 };
  });

  const opening = between(0, 50000000);
  let [balance, day] = [opening, Date.UTC(2026, 3, 1)];
  const rows = Array.from({ length: pick([3, 12, 40, 80]) }, () => {
    day += 86400000 * between(0, 2);
    const [amount, direction] = [between(1, 9000000), pick(['debit', 'credit'] as const)];
    balance += direction === 'credit' ? amount : -amount;
    return { date: new Date(day).toISOString().slice(0, 10), amount, direction, balance, narration: pick(NARRATIONS), reference: pick(['', String(between(100000, 99999999))]) };
  });

  const pdf = new PdfWriter(edge + 20);
  const bottom = pdf.height - 50;
  let y = 0;
  const cell = (role: ColumnRole, text: string, at = y) => {
    const column = columns.find(c => c.role === role);
    if (column && text) pdf.text(FIGURES.includes(role) ? column.x1 : column.x0, at, text, { size, align: FIGURES.includes(role) ? 'right' : 'left' });
  };
  const newPage = (first: boolean) => {
    pdf.addPage();
    y = 40;
    if (first || repeatLetterhead) {
      for (const line of ['SAMPLE USER', `IFSC Code : ${bank.ifscPrefix}0000000`, `Statement period ${dmy('2026-04-01')} to ${dmy(rows[rows.length - 1].date)}`, `Opening Balance : ${money(opening)}`]) {
        pdf.text(24, y, line, { size });
        y += size * 1.5;
      }
      y += size;
    }
    if (first || repeatHeadings) {
      const tallest = Math.max(...columns.map(c => c.heading.length));
      for (const { role, heading, x0, x1 } of columns) {
        const align = headingAligns[FIGURES.includes(role) ? 'figures' : 'text'];
        const x = align === 'left' ? x0 : align === 'right' ? x1 : (x0 + x1) / 2;
        heading.forEach((line, i) => pdf.text(x, y + i * size * 1.15, line, { size, align }));
      }
      y += tallest * size * 1.15 + size;
    }
  };

  newPage(true);
  const narrationWidth = columns.filter(c => c.role === 'narration').map(c => c.x1 - c.x0)[0];
  for (const row of rows) {
    const lines = layout.wrapAt ? row.narration.match(new RegExp(`.{1,${layout.wrapAt}}`, 'g'))! : wrap(row.narration, narrationWidth, size);
    if (y + lines.length * pitch > bottom) newPage(false);
    lines.forEach((line, i) => cell('narration', line, y + i * pitch));
    const main = centred ? y + ((lines.length - 1) * pitch) / 2 : y;
    cell('date', printDate(row.date), main);
    cell('valueDate', printDate(row.date), main);
    cell('reference', row.reference, main);
    for (const side of ['debit', 'credit'] as const) cell(side, side === row.direction ? money(row.amount) : blank, main);
    const marker = row.direction === 'debit' ? 'Dr' : 'Cr';
    const separate = columns.some(c => c.role === 'marker');
    cell('amount', `${money(row.amount)}${separate ? '' : ` ${marker}`}`, main);
    cell('marker', marker, main);
    cell('balance', money(row.balance), main);
    y += lines.length * pitch + rowGap;
  }
  pdf.text(24, y + size * 2, `Closing Balance : ${money(balance)}`, { size });

  return {
    pdf: pdf.bytes(), opening: plain(opening), closing: plain(balance),
    rows: rows.map(({ date, amount, direction, balance: after, narration }) => ({ date, amount: plain(amount), direction, balance: plain(after), narration })),
  };
}

/** Breaks text into lines that fit, inside a word where a word alone is too long. */
function wrap(text: string, width: number, size: number): string[] {
  const lines = [''];
  for (const word of text.split(' ')) {
    const longer = `${lines[lines.length - 1]} ${word}`.trim();
    if (textWidth(longer, size) <= width) {
      lines[lines.length - 1] = longer;
      continue;
    }
    if (lines[lines.length - 1]) lines.push('');
    for (const letter of word) {
      if (textWidth(lines[lines.length - 1] + letter, size) > width) lines.push('');
      lines[lines.length - 1] += letter;
    }
  }
  return lines;
}
