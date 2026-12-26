import { PdfWriter, type TextOptions } from './pdf-writer';

/**
 * Made-up bank statements in the layouts the parser supports. Every name, number and
 * reference is invented; only the arrangement (headings, column positions, how rows
 * wrap, where balances are printed) follows what each bank is known to print.
 *
 * They show that the parser handles these arrangements. They cannot show that a bank
 * still prints them this way: for that, try a real statement on your own machine.
 */

export interface ExpectedRow {
  date: string;
  amount: string;
  direction: 'debit' | 'credit';
  balance: string;
  payee: string;
  narration: string;
}

export interface StatementSample {
  id: string;
  title: string;
  pdf: Uint8Array;
  /** Bank and layout the parser should recognise. */
  bank: string;
  layout: string;
  expected: { opening: string | null; closing: string | null; period: [string, string] | null; rows: ExpectedRow[] };
  /** The check that has to stop the affected rows, for statements that are wrong on purpose. */
  mustReject?: string;
}

/** One transaction. `lines` is the narration as printed, line by line; `text` is how it should read once joined. */
interface Entry {
  date: string;
  lines: string[];
  text?: string;
  payee: string;
  out?: string;
  in?: string;
  ref?: string;
}
type Printed = Entry & { balance: number };

const paise = (amount: string) => Number(amount.replace(/[,.]/g, ''));
export const plain = (p: number) => `${p < 0 ? '-' : ''}${Math.trunc(Math.abs(p) / 100)}.${String(Math.abs(p) % 100).padStart(2, '0')}`;
export const western = (p: number) => plain(p).replace(/\B(?=(\d{3})+\.)/g, ',');
export const indian = (p: number) => plain(p).replace(/\B(?=(\d{2})*\d{3}\.)/g, ',');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parts = (iso: string) => iso.split('-');
export const dmy = (iso: string, sep = '/') => parts(iso).reverse().join(sep);
export const dmyShort = (iso: string, sep = '/') => dmy(iso, sep).replace(/\d\d(\d\d)$/, '$1');
const dMon = (iso: string) => `${Number(parts(iso)[2])} ${MONTHS[Number(parts(iso)[1]) - 1]}`;
export const ddMonYyyy = (iso: string) => `${parts(iso)[2]}-${MONTHS[Number(parts(iso)[1]) - 1]}-${parts(iso)[0]}`;

function withBalances(opening: string, entries: Entry[]): Printed[] {
  let balance = paise(opening);
  return entries.map(e => ({ ...e, balance: (balance += e.in ? paise(e.in) : -paise(e.out!)) }));
}

function expect(rows: Printed[], opening: string | null, closing: boolean, period: [string, string] | null): StatementSample['expected'] {
  return {
    opening,
    closing: closing ? plain(rows[rows.length - 1].balance) : null,
    period,
    rows: rows.map(r => ({
      date: r.date,
      amount: (r.in ?? r.out)!.replace(/,/g, ''),
      direction: r.in ? 'credit' : 'debit',
      balance: plain(r.balance),
      payee: r.payee,
      narration: r.text ?? r.lines.join(' '),
    })),
  };
}

const right = (size = 8): TextOptions => ({ size, align: 'right' });
const centre = (size = 8): TextOptions => ({ size, align: 'center' });
/** A label block such as "IFSC : ...", one pair per line. */
function block(pdf: PdfWriter, x: number, y: number, lines: string[], step = 11) {
  lines.forEach((line, i) => pdf.text(x, y + i * step, line));
}

// --- SBI -------------------------------------------------------------------

const SBI_ROWS: Entry[] = [
  { date: '2026-04-01', lines: ['BY TRANSFER-NEFT*HDFC0000240*', 'N091260012345678*ACME WIDGETS', 'PVT LTD--'], payee: 'ACME WIDGETS PVT LTD', in: '52,000.00', ref: 'TRANSFER' },
  { date: '2026-04-03', lines: ['TO TRANSFER-UPI/DR/609312345678/', 'SWIGGY/YESB/swiggy@yb/Payment--'], payee: 'SWIGGY', out: '486.00', ref: '4897691162091' },
  { date: '2026-04-05', lines: ['ATM WDL-ATM CASH 5815', 'SAMPLE NAGAR, BENGALURU--'], payee: 'ATM withdrawal', out: '3,000.00' },
  { date: '2026-04-11', lines: ['TO TRANSFER-UPI/DR/610187654321/', 'ASHA RAO/HDFC/asha.rao@okhdfc/', 'dinner share--'], payee: 'ASHA RAO', out: '1,250.50', ref: '4897694162092' },
  { date: '2026-04-19', lines: ['by debit card-SBIPG 610912345678', 'BOOKSTORE SAMPLE MUMBAI--'], payee: 'by debit card-SBIPG BOOKSTORE SAMPLE MUMBAI', out: '799.00' },
  { date: '2026-04-30', lines: ['CREDIT INTEREST--'], payee: 'CREDIT INTEREST', in: '412.00' },
];

/** Headings start at the left of wide columns while figures sit at the right, and the year wraps under the day. */
function sbiNetBanking(opening = '12,450.50'): StatementSample {
  const rows = withBalances(opening, SBI_ROWS);
  const pdf = new PdfWriter();
  const header = (y: number) => {
    ['Txn Date', 'Value', 'Description', 'Ref No./Cheque', 'Debit', 'Credit', 'Balance'].forEach((h, i) => pdf.text([20, 78, 130, 285, 347, 418, 492][i], y, h));
    pdf.text(78, y + 9, 'Date').text(285, y + 9, 'No.');
  };
  const row = (r: Printed, y: number) => {
    const [day, year] = [dMon(r.date), parts(r.date)[0]];
    pdf.text(20, y, day).text(20, y + 9, year).text(78, y, day).text(78, y + 9, year);
    r.lines.forEach((line, i) => pdf.text(130, y + i * 9, line, { size: 7 }));
    if (r.ref) pdf.text(285, y, r.ref, { size: 7 });
    pdf.text(r.in ? 483 : 412, y, r.in ?? r.out!, right()).text(575, y, indian(r.balance), right());
    return y + 9 * Math.max(2, r.lines.length) + 6;
  };
  pdf.addPage();
  block(pdf, 20, 60, [
    'Account Name : Mr. SAMPLE USER', 'Address : 1 EXAMPLE ROAD, NEAR HDFC BANK, BENGALURU', 'Account Number : 00000011111111111',
    'Branch : SAMPLE NAGAR', 'IFS Code : SBIN0000000', `Balance as on 1 Apr 2026 : ${opening}`,
  ]);
  pdf.text(20, 140, 'Account Statement from 1 Apr 2026 to 30 Apr 2026');
  header(165);
  let y = 192;
  rows.slice(0, 4).forEach(r => (y = row(r, y)));
  pdf.addPage();
  header(40);
  y = 67;
  rows.slice(4).forEach(r => (y = row(r, y)));
  pdf.text(20, y + 14, 'Please do not share your ATM, Debit/Credit card number, PIN and OTP with anyone over mail, SMS, phone call or any other media.');
  pdf.text(20, y + 26, '**This is a computer generated statement and does not require a signature.');
  return {
    id: 'sbi-net-banking', title: 'SBI net banking: year wrapped under the day, no closing balance printed', pdf: pdf.bytes(),
    bank: 'sbi', layout: 'net-banking', expected: expect(rows, plain(paise(opening)), false, ['2026-04-01', '2026-04-30']),
  };
}

interface YonoAccount { type: string; number: string; opening: string; rows: Entry[] }

/** Credit is printed before Debit, "-" marks an empty cell, and the reference sits above and below the date line. */
function yonoSection(pdf: PdfWriter, account: YonoAccount): Printed[] {
  const rows = withBalances(account.opening, account.rows);
  pdf.addPage();
  block(pdf, 30, 40, ['Welcome Mr. SAMPLE USER', 'As on 31-12-25', 'TRANSACTION DETAILS', account.type, account.number]);
  block(pdf, 30, 110, ['Name of the Account Holder', 'Branch Name', 'IFSC Code']);
  block(pdf, 200, 110, ['Mr. SAMPLE USER', 'SAMPLE NAGAR', 'SBIN0000000']);
  const xs = [50, 170, 300, 385, 455, 530];
  ['Date', 'Transaction Reference', 'Ref.No./Chq.No.', 'Credit', 'Debit', 'Balance'].forEach((h, i) => pdf.text(xs[i], 160, h, centre()));
  xs.forEach(x => pdf.text(x, 178, 'null', centre()));
  let y = 200;
  for (const r of rows) {
    const mid = y + ((r.lines.length - 1) * 10) / 2;
    r.lines.forEach((line, i) => pdf.text(170, y + i * 10, line, centre(7)));
    pdf.text(50, mid, dmyShort(r.date, '-'), centre()).text(300, mid, r.ref ?? '-', centre());
    pdf.text(385, mid, r.in?.replace(/,/g, '') ?? '-', centre()).text(455, mid, r.out?.replace(/,/g, '') ?? '-', centre()).text(530, mid, plain(r.balance), centre());
    y += r.lines.length * 10 + 8;
  }
  const last = rows.length ? plain(rows[rows.length - 1].balance) : plain(paise(account.opening));
  block(pdf, 30, y + 16, [
    '*All dates are in DD-MM-YY format', 'TRANSACTION OVERVIEW', `Your Closing Balance on 31-12-25: ${last}`,
    `Your Opening Balance on 01-12-25: ${plain(paise(account.opening))}`, 'Contents of this statement will be considered correct if no error is reported within 30 days.',
  ]);
  return rows;
}

function yonoCover(pdf: PdfWriter, balance: string) {
  pdf.addPage();
  block(pdf, 30, 40, ['Welcome Mr. SAMPLE USER', 'As on 31-12-25', 'MY ACCOUNTS', 'Available Balance', `SAVING ACCOUNT INR 1 0 ${balance}`, `Total INR: Rs. ${balance}`]);
  pdf.text(30, 800, 'Visit https://sbi.co.in Customer Care 1800 0000 customercare@sbi.co.in 1 of 2');
}

const YONO_SAVINGS: YonoAccount = {
  type: 'SAVING ACCOUNT', number: 'XXXXXXX1234', opening: '4,326.21',
  rows: [
    { date: '2025-12-04', lines: ['APY_DEC25_Mont_1000_', '500012345678'], payee: 'APY_DEC25_Mont_1000_', out: '90.00' },
    { date: '2025-12-09', lines: ['UPI/DR/534312345678/', 'SAMPLE CHEMIST/UTIB/', 'chemist@axl/medicines'], payee: 'SAMPLE CHEMIST', out: '345.75', ref: '4897700162' },
    { date: '2025-12-25', lines: ['INTEREST CREDIT'], payee: 'INTEREST CREDIT', in: '27.00' },
  ],
};
const YONO_LOAN: YonoAccount = {
  type: 'DL/TL ACCOUNT', number: 'XXXXXXX9876', opening: '9,47,490.00',
  rows: [{ date: '2025-12-01', lines: ['PRINCIPAL REPAYMENT GL TO LOAN'], payee: 'PRINCIPAL REPAYMENT GL TO LOAN', out: '41,000.00' }],
};

function sbiYono(): StatementSample {
  const pdf = new PdfWriter();
  yonoCover(pdf, '3917.46');
  const rows = yonoSection(pdf, YONO_SAVINGS);
  return {
    id: 'sbi-yono', title: 'SBI YONO: Credit before Debit, dashes for empty cells, reference wrapped around the date', pdf: pdf.bytes(),
    bank: 'sbi', layout: 'yono', expected: expect(rows, '4326.21', true, null),
  };
}

/** As in 2026: "0" in the column that doesn't apply, figures against the right edge, and long references a little above the other cells. */
function sbiYonoZeros(): StatementSample {
  const rows = withBalances('10,296.63', [
    { date: '2026-04-01', lines: ['UPI/DR/600000000001/SAMPLE P/UBIN/Q000000001/Payme'], payee: 'SAMPLE P', out: '50.00' },
    { date: '2026-04-02', lines: ['UPI/DR/600000000002/SAMPLE TELECOM/UTIB/sample.t/payme'], payee: 'SAMPLE TELECOM', out: '199.00' },
    { date: '2026-04-02', lines: ['UPI/CR/600000000003/TEST USE/HDFC/0000000000/Paid'], payee: 'TEST USE', in: '10,000.00' },
    { date: '2026-04-03', lines: ['UPI/DR/600000000004/SAMPLE RENT/HDFC/0000000001/Paid'], payee: 'SAMPLE RENT', out: '20,047.63' },
    { date: '2026-04-04', lines: ['UPI/CR/600000000005/TEST USE/HDFC/0000000000/Paid'], payee: 'TEST USE', in: '5,000.00' },
  ]);
  const pdf = new PdfWriter();
  yonoCover(pdf, plain(rows[rows.length - 1].balance));
  pdf.addPage();
  block(pdf, 12, 40, ['TRANSACTION OVERVIEW']);
  [36, 179, 334, 410, 481, 551].forEach((x, i) => pdf.text(x, 60, ['Date', 'Transaction Reference', 'Ref.No./Chq.No.', 'Credit', 'Debit', 'Balance'][i], { align: 'center' }));
  pdf.text(13, 74, 'Your Opening Balance on 01-04-26:').text(178, 74, '10296.63');
  const bare = (p: number) => (p === 0 ? '0' : plain(p));
  rows.forEach((r, i) => {
    const y = 90 + i * 15;
    pdf.text(36, y, dmyShort(r.date, '-'), { align: 'center' }).text(63, i === 0 ? y - 3.5 : y, r.lines[0]).text(376, y, '-', { align: 'right' });
    [r.in, r.out].forEach((figure, n) => pdf.text([439, 512][n], y, bare(paise(figure ?? '0')), { align: 'right' }));
    pdf.text(582, y, bare(r.balance), { align: 'right' });
  });
  pdf.text(30, 180, `Your Closing Balance on 30-04-26: ${plain(rows[rows.length - 1].balance)}`);
  return {
    id: 'sbi-yono-zeros', title: 'SBI YONO: a plain 0 in the empty column and as a balance', pdf: pdf.bytes(),
    bank: 'sbi', layout: 'yono', expected: expect(rows, '10296.63', true, null),
  };
}

/** A savings and a loan account in one PDF, as SBI sends to customers who have both. */
export function sbiTwoAccounts(): Uint8Array {
  const pdf = new PdfWriter();
  yonoCover(pdf, '3917.46');
  yonoSection(pdf, YONO_LOAN);
  yonoSection(pdf, YONO_SAVINGS);
  return pdf.bytes();
}

export function sbiWithoutTransactions(): Uint8Array {
  const pdf = new PdfWriter();
  yonoCover(pdf, '4326.21');
  yonoSection(pdf, { ...YONO_SAVINGS, rows: [] });
  return pdf.bytes();
}

// --- HDFC ------------------------------------------------------------------

const HDFC_ROWS: Entry[] = [
  { date: '2026-04-01', lines: ['00482730009812 NET BANKING SI -SAMPLE TR', 'UST'], text: '00482730009812 NET BANKING SI -SAMPLE TRUST', payee: 'NET BANKING SI -SAMPLE TRUST', out: '12,000.00', ref: '000000000000000' },
  { date: '2026-04-04', lines: ['UPI-ASHA RAO-ASHA.RAO@OKHDFCBANK-HDFC000', '0314-120555000001-DINNER'], text: 'UPI-ASHA RAO-ASHA.RAO@OKHDFCBANK-HDFC0000314-120555000001-DINNER', payee: 'ASHA RAO', out: '4,000.00', ref: '0000120555000001' },
  { date: '2026-04-15', lines: ['ACH C- SAMPLE INDUSTRIES-44820001'], payee: 'SAMPLE INDUSTRIES', in: '1,800.00', ref: '0000002100000051' },
  { date: '2026-04-16', lines: ['POS 416021XXXXXX1234 SAMPLE SUPERMARKET'], payee: 'SAMPLE SUPERMARKET', out: '2,315.40', ref: '0000610612345678' },
  { date: '2026-04-21', lines: ['UPI-SAMPLE BROKING LTD-BROKING.PAYU@AXIS', 'BANK-UTIB0003156-121900012345-UPIINTENT', 'PAY'], text: 'UPI-SAMPLE BROKING LTD-BROKING.PAYU@AXISBANK-UTIB0003156-121900012345-UPIINTENT PAY', payee: 'SAMPLE BROKING LTD', out: '15,200.00', ref: '0000121900012345' },
  { date: '2026-04-27', lines: ['UPI-SAMPLE CABS-CABS@YBL-YESB0000001-121'], payee: 'SAMPLE CABS', out: '231.00', ref: '0000121900067890' },
  { date: '2026-04-28', lines: ['NEFT CR-CITI0000004-ACME WIDGETS-SALARY ', 'FOR APRIL-CITIN26600045678'], text: 'NEFT CR-CITI0000004-ACME WIDGETS-SALARY FOR APRIL-CITIN26600045678', payee: 'ACME WIDGETS', in: '1,75,000.00', ref: 'CITIN26600045678' },
];
const HDFC_FOOTER = [
  'HDFC BANK LIMITED', '*Closing balance includes funds earmarked for hold and uncleared funds',
  'Contents of this statement will be considered correct if no error is reported within 30 days of receipt of statement.',
];

function hdfcLetterhead(pdf: PdfWriter, page: number) {
  block(pdf, 30, 40, ['MR. SAMPLE USER', 'FLAT 1, EXAMPLE TOWERS', 'BENGALURU 560001', 'JOINT HOLDERS :', 'Nomination : Registered']);
  block(pdf, 330, 40, ['Account Branch : SAMPLE NAGAR', 'Address : HDFC BANK LTD.', 'Email : SAMPLE@EXAMPLE.COM', 'Account No : 50100000000000', 'RTGS/NEFT IFSC: HDFC0000000 MICR : 000000000']);
  pdf.text(30, 200, 'Statement of account').text(330, 200, 'From : 01/04/2026 To : 30/04/2026').text(480, 28, `Page No .: ${page}`);
}

function hdfcSummary(pdf: PdfWriter, y: number, opening: number, rows: Printed[]) {
  const [out, into] = [rows.filter(r => r.out), rows.filter(r => r.in)];
  const sum = (list: Printed[]) => list.reduce((s, r) => s + paise((r.in ?? r.out)!), 0);
  pdf.text(30, y, 'STATEMENT SUMMARY :-');
  ['Opening Balance', 'Dr Count', 'Cr Count', 'Debits', 'Credits', 'Closing Bal'].forEach((h, i) => pdf.text(30 + i * 90, y + 14, h));
  [western(opening), String(out.length), String(into.length), western(sum(out)), western(sum(into)), western(rows[rows.length - 1].balance)].forEach((v, i) => pdf.text(30 + i * 90, y + 26, v));
  pdf.text(30, y + 44, 'Generated On: 10-May-2026 19:32 Generated By: 00000000 Requesting Branch Code: NET');
}

/** Columns only on page 1, "Narration" centred far from its text, and a narration that runs over the page break. */
function hdfcNetBanking(change?: { id: string; title: string; mustReject: string; print: (row: Printed, index: number) => Printed | null }): StatementSample {
  const opening = paise('4,00,000.00');
  const rows = withBalances('4,00,000.00', HDFC_ROWS);
  const printed = change ? rows.map(change.print).filter(r => r !== null) : rows;
  const pdf = new PdfWriter(612, 792).addPage();
  hdfcLetterhead(pdf, 1);
  ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'].forEach((h, i) => pdf.text([37.5, 135.6, 270, 338, 381.3, 461.9, 530.8][i], 225, h));
  const line = (r: Printed, y: number) => {
    pdf.text(32, y, dmyShort(r.date)).text(68, y, r.lines[0], { size: 7 }).text(268, y, r.ref!, { size: 7 }).text(338, y, dmyShort(r.date));
    pdf.text(r.in ? 508 : 441, y, western(paise((r.in ?? r.out)!)), right()).text(590, y, western(r.balance), right());
  };
  let y = 245;
  printed.slice(0, 5).forEach((r, n) => {
    line(r, y);
    r.lines.slice(1).forEach((text, i) => {
      // The last row's final lines spill onto page 2
      if (n < 4) pdf.text(68, y + (i + 1) * 16, text, { size: 7 });
    });
    y += r.lines.length * 16 + 1;
  });
  block(pdf, 30, 740, HDFC_FOOTER);
  pdf.addPage();
  hdfcLetterhead(pdf, 2);
  y = 230;
  printed[4]?.lines.slice(1).forEach(text => { pdf.text(68, y, text, { size: 7 }); y += 16; });
  y += 1;
  printed.slice(5).forEach(r => {
    line(r, y);
    r.lines.slice(1).forEach((text, i) => pdf.text(68, y + (i + 1) * 16, text, { size: 7 }));
    y += r.lines.length * 16 + 1;
  });
  hdfcSummary(pdf, y + 20, opening, rows);
  block(pdf, 30, 740, HDFC_FOOTER);
  return {
    id: change?.id ?? 'hdfc-net-banking', title: change?.title ?? 'HDFC net banking: headings on page 1 only, narration runs over the page break', pdf: pdf.bytes(),
    bank: 'hdfc', layout: 'net-banking', expected: expect(printed, '400000.00', true, ['2026-04-01', '2026-04-30']), mustReject: change?.mustReject,
  };
}

/** The newer drawing of the same columns: narration centred around the date line, 0.00 in empty cells, figures left-aligned. */
function hdfcNetBankingCentred(): StatementSample {
  const entries: Entry[] = [
    { date: '2026-04-09', lines: ['ACH C- SAMPLE POWER LTD-3310050'], payee: 'SAMPLE POWER LTD', in: '132.00', ref: 'DIV0000012' },
    { date: '2026-04-09', lines: ['UPI-SAMPLE BAKERS-BAKERS@', 'YESBANK-YESB0000001-60680001-CAKE'], payee: 'SAMPLE BAKERS', out: '45.00', ref: '0000606800012345' },
    { date: '2026-04-12', lines: ['IMPS-607112345678-ASHA RAO-', 'HDFC-XXXXXXXXXX1234-', 'RENT SHARE'], payee: 'ASHA RAO', in: '9,000.00', ref: '0000607112345678' },
    { date: '2026-04-30', lines: ['ATW-416021XXXXXX1234-', 'S1ANCN32-SAMPLE NAGAR'], payee: 'ATM withdrawal', out: '2,000.00', ref: '0000000000007253' },
  ];
  const rows = withBalances('1,000.00', entries);
  const pdf = new PdfWriter(612, 792).addPage();
  hdfcLetterhead(pdf, 1);
  const xs = [8, 60, 226, 320, 395, 462, 536];
  ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'].forEach((h, i) => pdf.text(xs[i], 225, h));
  let y = 245;
  for (const r of rows) {
    const mid = y + (r.lines.length - 1) * 4;
    r.lines.forEach((text, i) => pdf.text(60, y + i * 8, text, { size: 7 }));
    [dmy(r.date), null, r.ref!, dmy(r.date), r.out ?? '0.00', r.in ?? '0.00', western(r.balance)].forEach((v, i) => v && pdf.text(xs[i], mid, v));
    y += (r.lines.length - 1) * 8 + 12;
  }
  hdfcSummary(pdf, y + 20, paise('1,000.00'), rows);
  block(pdf, 30, 740, HDFC_FOOTER);
  return {
    id: 'hdfc-net-banking-centred', title: 'HDFC net banking: narration centred around the date line', pdf: pdf.bytes(),
    bank: 'hdfc', layout: 'net-banking', expected: expect(rows, '1000.00', true, ['2026-04-01', '2026-04-30']),
  };
}

/** Five columns, amounts centred beside a taller narration, and the bank's own "Value Dt ... Ref ..." inside it. */
function hdfcEmailed(): StatementSample {
  const entries: Entry[] = [
    { date: '2026-04-01', lines: ['00487230005612 NET BANKING SI', '-SAMPLE TRUST Value Dt 01/04/2026'], text: '00487230005612 NET BANKING SI -SAMPLE TRUST', payee: 'NET BANKING SI -SAMPLE TRUST', out: '12,000.00' },
    { date: '2026-04-03', lines: ['UPI-SAMPLE MUNICIPAL CORP-', 'municipal@hdfcbank-HDFC0000001-', '609355512344-Upi Transaction Value Dt', '03/04/2026 Ref 609355512344'], text: 'UPI-SAMPLE MUNICIPAL CORP- municipal@hdfcbank-HDFC0000001- 609355512344-Upi Transaction', payee: 'SAMPLE MUNICIPAL CORP', out: '4,850.00' },
    { date: '2026-04-28', lines: ['NEFT Cr-CITI0000004-ACME WIDGETS-', 'SALARY-CITIN26600045678 Value Dt', '28/04/2026 Ref CITIN26600045678'], text: 'NEFT Cr-CITI0000004-ACME WIDGETS- SALARY-CITIN26600045678', payee: 'ACME WIDGETS', in: '1,75,000.00' },
  ];
  const rows = withBalances('14,25,000.00', entries);
  const pdf = new PdfWriter().addPage();
  block(pdf, 40, 60, ['Account Relationship Summary', 'Statement as on : 30/04/2026', 'INR SAVINGS ACCOUNTS 1583150.00 CR 0.00 0.00 0.00 1583150.00', 'INR TERM DEPOSITS 0.00 CR']);
  pdf.text(280, 810, 'Page 1 of 2').addPage();
  block(pdf, 40, 60, ['Account Number', 'Statement From', 'Account Branch', 'RTGS/NEFT IFSC']);
  block(pdf, 170, 60, [': 50100000000000', ': 01/04/2026 To 30/04/2026', ': SAMPLE NAGAR', ': HDFC0000000']);
  pdf.text(40, 120, 'Opening Balance').text(300, 120, 'Limit').text(170, 120, ': 14,25,000.00').text(360, 120, ': 0.00');
  pdf.text(40, 160, 'Txn Date').text(190, 160, 'Narration').text(390, 160, 'Withdrawals', right()).text(470, 160, 'Deposits', right()).text(555, 160, 'Closing Balance', right());
  let y = 180;
  for (const r of rows) {
    const mid = y + ((r.lines.length - 1) * 10) / 2;
    pdf.text(40, y, dmy(r.date));
    r.lines.forEach((text, i) => pdf.text(110, y + i * 10, text));
    pdf.text(390, mid, r.out ?? '0.00', right()).text(470, mid, r.in ?? '0.00', right()).text(555, mid, indian(r.balance), right());
    y += r.lines.length * 10 + 8;
  }
  pdf.text(280, 810, 'Page 2 of 2');
  return {
    id: 'hdfc-emailed', title: 'HDFC emailed statement: amounts on a different line from the date', pdf: pdf.bytes(),
    bank: 'hdfc', layout: 'emailed', expected: expect(rows, '1425000.00', false, ['2026-04-01', '2026-04-30']),
  };
}

// --- ICICI -----------------------------------------------------------------

/** Deposits come before withdrawals; the balance brought forward and the totals are rows of the table. */
function iciciOlder(): StatementSample {
  const entries: Entry[] = [
    { date: '2019-04-02', lines: ['UPI/909112345678/NA/sample.kirana@payt/State', 'Bank Of India'], payee: 'sample.kirana@payt', out: '100.00' },
    { date: '2019-04-02', lines: ['BIL/ONL/001676500000/IRCTC/ChgRs10 GSTRs1.80'], payee: 'IRCTC', out: '1,722.29' },
    { date: '2019-04-08', lines: ['BIL/INFT/001681100000/NA/ASHA RAO/ICICI BANK'], payee: 'ASHA RAO', in: '1,105.00' },
    { date: '2019-04-18', lines: ['NEFT-N108190000000000-ACME WIDGETS LTD-', '53110304'], payee: 'ACME WIDGETS LTD', in: '19,432.59' },
  ];
  const rows = withBalances('2,04,759.22', entries);
  const pdf = new PdfWriter().addPage();
  pdf.text(30, 60, 'Statement of Transactions in Savings Account XXXXXXXX1234 in INR for the period April 01, 2019 - April 30, 2019');
  pdf.text(30, 90, 'DATE').text(95, 90, 'MODE').text(170, 90, 'PARTICULARS').text(425, 90, 'DEPOSITS', right()).text(498, 90, 'WITHDRAWALS', right()).text(565, 90, 'BALANCE', right());
  pdf.text(30, 106, '01-04-2019').text(170, 106, 'B/F').text(565, 106, '2,04,759.22', right());
  let y = 122;
  rows.forEach((r, n) => {
    pdf.text(30, y, dmy(r.date, '-'));
    if (n === 1) pdf.text(95, y, 'NET BANKING');
    r.lines.forEach((text, i) => pdf.text(170, y + i * 10, text));
    pdf.text(r.in ? 425 : 498, y, (r.in ?? r.out)!, right()).text(565, y, indian(r.balance), right());
    y += r.lines.length * 10 + 6;
  });
  pdf.text(30, y, 'Total:').text(425, y, '20,537.59', right()).text(498, y, '1,822.29', right()).text(565, y, indian(rows[rows.length - 1].balance), right());
  pdf.text(300, 810, 'Page 1 of 1', centre());
  return {
    id: 'icici-older', title: 'ICICI older statement: Deposits before Withdrawals, opening balance as a B/F row', pdf: pdf.bytes(),
    bank: 'icici', layout: 'older', expected: expect(rows, '204759.22', true, ['2019-04-01', '2019-04-30']),
  };
}

/** Headings over three lines, plain figures, and remarks that start above their own date line. */
function iciciCurrent(): StatementSample {
  const entries: Entry[] = [
    { date: '2026-04-02', lines: ['BIL/NUCL/001182500000/Recharge/SAMPLE', 'TELECOM Bil Payment'], payee: 'Recharge', out: '199.00' },
    { date: '2026-04-02', lines: ['UPI/SAMPLE GROCER/grocer1@okhdfc/Payment', 'fr/AXIS BANK/559200000000/IBL295d7716800000 Debit trxn'], text: 'UPI/SAMPLE GROCER/grocer1@okhdfc/Payment fr/AXIS BANK/559200000000/IBL295d7716800000', payee: 'SAMPLE GROCER', out: '1,250.00' },
    { date: '2026-04-05', lines: ['NFS/CASH WDL/609500000000/SAMPLE1/05-04-26'], payee: 'ATM withdrawal', out: '10,000.00' },
    { date: '2026-04-09', lines: ['NEFT-HDFCH01022900000-ACME WIDGETS LLP-', '0001SALARY MAR 2026-50200000000000-', 'HDFC00000 Debit trxn'], text: 'NEFT-HDFCH01022900000-ACME WIDGETS LLP- 0001SALARY MAR 2026-50200000000000- HDFC00000', payee: 'ACME WIDGETS LLP', in: '50,567.00' },
  ];
  const rows = withBalances('40,917.24', entries);
  const pdf = new PdfWriter().addPage();
  pdf.text(20, 60, 'Statement of Transactions in Saving Account no. 000000000000 in INR for the period April 1, 2026 - April 30, 2026');
  const heads: Array<[number, string[]]> = [[30, ['S No.']], [70, ['Transaction', 'Date']], [122, ['Cheque', 'Number']], [250, ['Transaction Remarks']], [395, ['Withdrawal', 'Amount', '(INR)']], [465, ['Deposit', 'Amount', '(INR)']], [540, ['Balance', '(INR)']]];
  heads.forEach(([x, lines]) => lines.forEach((h, i) => pdf.text(x, 95 + (i - (lines.length - 1) / 2) * 9, h, centre())));
  let y = 125;
  rows.forEach((r, n) => {
    const mid = y + (r.lines.length - 1) * 5;
    r.lines.forEach((text, i) => pdf.text(155, y + i * 10, text, { size: 7 }));
    pdf.text(30, mid, String(n + 1), centre()).text(70, mid, dmy(r.date, '.'), centre());
    pdf.text(r.in ? 498 : 428, mid, plain(paise((r.in ?? r.out)!)), right()).text(575, mid, plain(r.balance), right());
    y += r.lines.length * 10 + 9;
  });
  return {
    id: 'icici-current', title: 'ICICI current statement: headings over three lines, remarks start above the date line', pdf: pdf.bytes(),
    bank: 'icici', layout: 'current', expected: expect(rows, null, false, ['2026-04-01', '2026-04-30']),
  };
}

// --- Axis ------------------------------------------------------------------

function axis(): StatementSample {
  const entries: Entry[] = [
    { date: '2026-04-02', lines: ['UPI/P2A/626100000000/ASHA RAO /UTIB/Payment/'], payee: 'ASHA RAO', in: '20,000.00' },
    { date: '2026-04-03', lines: ['UPI/P2M/645900000000/Sample Services Indi/UPI/AXIS', 'BANK'], payee: 'Sample Services Indi', out: '124.90' },
    { date: '2026-04-06', lines: ['CreditCard Payment XX 1184 Ref#O2S96OJ4SZUMI8'], payee: 'CreditCard Payment XX 1184', out: '162.00' },
    { date: '2026-04-14', lines: ['ACH-DR-SampleClearingLimited-3267100000-', '14-04-2026 UTIB70220000'], payee: 'SampleClearingLimited', out: '3,000.00' },
    { date: '2026-04-20', lines: ['NEFT/010704700000/ACME ENTERPRISES/UNION BANK OF', 'INDIA/SALARY//NA'], payee: 'ACME ENTERPRISES', in: '1,628.00' },
  ];
  const rows = withBalances('9,249.73', entries);
  const pdf = new PdfWriter().addPage();
  block(pdf, 30, 50, ['SAMPLE USER', 'IFSC Code : UTIB0000000', 'Scheme : SAVINGS-EASYACCESS']);
  pdf.text(297, 100, 'Statement of Axis Account No :910000000000000 for the period (From : 01-04-2026 To : 30-04-2026)', centre());
  pdf.text(30, 130, 'Tran Date').text(90, 130, 'Chq No').text(135, 130, 'Particulars').text(388, 130, 'Debit', right()).text(455, 130, 'Credit', right()).text(525, 130, 'Balance', right()).text(540, 126, 'Init.').text(540, 135, 'Br');
  pdf.text(135, 150, 'OPENING BALANCE').text(525, 150, '9,249.73', right());
  let y = 166;
  for (const r of rows) {
    pdf.text(30, y, dmy(r.date, '-'));
    r.lines.forEach((text, i) => pdf.text(135, y + i * 10, text));
    pdf.text(r.in ? 455 : 388, y, plain(paise((r.in ?? r.out)!)), right()).text(525, y, plain(r.balance), right()).text(540, y, '3693');
    y += r.lines.length * 10 + 6;
  }
  pdf.text(135, y, 'TRANSACTION TOTAL').text(388, y, '3,286.90', right()).text(455, y, '21,628.00', right());
  pdf.text(135, y + 14, 'CLOSING BALANCE').text(525, y + 14, '27,590.83', right());
  pdf.text(30, y + 40, 'Unless the constituent notifies the bank immediately of any discrepancy, the statement will be taken as correct.');
  return {
    id: 'axis', title: 'Axis: opening and closing balances inside the table, branch number in the last column', pdf: pdf.bytes(),
    bank: 'axis', layout: 'statement', expected: expect(rows, '9249.73', true, ['2026-04-01', '2026-04-30']),
  };
}

// --- Kotak -----------------------------------------------------------------

const KOTAK_ROWS: Entry[] = [
  { date: '2025-07-01', lines: ['UPI/DR/426700000000/SAMPLE FOODS/FOODS@ICICI/', 'FOOD ORDER 01JUL'], payee: 'SAMPLE FOODS', out: '347.00' },
  { date: '2025-07-02', lines: ['NEFT/INWARD/CR-HDFC/ACME WIDGETS LTD/SAL JUL25'], payee: 'ACME WIDGETS LTD', in: '35,000.00' },
  { date: '2025-07-08', lines: ['ATM-WDL 987654 SAMPLE NAGAR'], payee: 'ATM withdrawal', out: '1,250.00' },
  { date: '2025-07-31', lines: ['UPI/DR/987600000000/ASHA RAO/PAYMENT 31JUL'], payee: 'ASHA RAO', out: '205.00' },
];

function kotak(separate: boolean): StatementSample {
  const rows = withBalances('10,000.00', KOTAK_ROWS);
  const pdf = new PdfWriter().addPage();
  block(pdf, 30, 50, ['KOTAK MAHINDRA BANK LTD', 'A/C No. : 1000000000', 'IFSC : KKBK0000000', 'Statement Period : 01-Jul-2025 to 31-Jul-2025', 'Opening Balance : 10,000.00']);
  pdf.text(30, 130, 'Date').text(100, 130, 'Narration').text(325, 130, 'Chq/Ref No.').text(565, 130, 'Balance', right());
  if (separate) pdf.text(450, 130, 'Withdrawal (Dr.)', right()).text(515, 130, 'Deposit (Cr.)', right());
  else pdf.text(470, 126, 'Withdrawal (Dr) /', right()).text(470, 135, 'Deposit (Cr)', right());
  let y = 152;
  for (const r of rows) {
    pdf.text(30, y, ddMonYyyy(r.date));
    r.lines.forEach((text, i) => pdf.text(100, y + i * 10, text));
    const amount = (r.in ?? r.out)!;
    if (separate) pdf.text(r.in ? 515 : 450, y, amount, right()).text(565, y, `${western(r.balance)}(Cr)`, right(7));
    else pdf.text(470, y, `${amount} ${r.in ? 'Cr' : 'Dr'}`, right()).text(565, y, western(r.balance), right());
    y += r.lines.length * 10 + 7;
  }
  if (!separate) pdf.text(100, y + 6, 'Sub Total :').text(395, y + 6, '1,802.00 Dr', right()).text(470, y + 6, '35,000.00 Cr', right()).text(565, y + 6, '43,198.00', right());
  pdf.text(30, y + 22, 'Closing Balance : 43,198.00');
  return {
    id: separate ? 'kotak-two-amounts' : 'kotak-one-amount', title: separate ? 'Kotak: separate Withdrawal and Deposit columns' : 'Kotak: one amount column marked Dr or Cr', pdf: pdf.bytes(),
    bank: 'kotak', layout: separate ? 'two-amounts' : 'one-amount', expected: expect(rows, '10000.00', true, ['2025-07-01', '2025-07-31']),
  };
}

// --- A bank without a profile ----------------------------------------------

const OTHER_ROWS: Entry[] = [
  { date: '2025-12-28', lines: ['UPI/SAMPLE DAIRY/dairy@upi'], payee: 'SAMPLE DAIRY', out: '64.00' },
  { date: '2025-12-31', lines: ['SB INTEREST'], payee: 'SB INTEREST', in: '118.00' },
  { date: '2026-01-02', lines: ['SAMPLE HARDWARE STORES'], payee: 'SAMPLE HARDWARE STORES', out: '1,540.00' },
  { date: '2026-01-15', lines: ['CASH DEPOSIT'], payee: 'CASH DEPOSIT', in: '5,000.00' },
];

/** Printed by a bank we have no profile for, optionally without any year or with the newest row first. */
export function unknownBank({ years = true, newestFirst = false } = {}): StatementSample {
  const rows = withBalances('3,200.00', OTHER_ROWS);
  const pdf = new PdfWriter().addPage();
  block(pdf, 40, 50, ['SAHYADRI SAMPLE CO-OPERATIVE BANK', 'IFSC : SSCB0000001', 'Opening Balance 3,200.00', `Closing Balance ${western(rows[rows.length - 1].balance)}`]);
  if (years) pdf.text(40, 100, 'Statement for 28/12/2025 to 27/01/2026');
  pdf.text(40, 130, 'Date').text(110, 130, 'Particulars').text(380, 130, 'Withdrawal', right()).text(460, 130, 'Deposit', right()).text(550, 130, 'Balance', right());
  (newestFirst ? [...rows].reverse() : rows).forEach((r, i) => {
    const y = 150 + i * 16;
    pdf.text(40, y, years ? dmy(r.date) : dmy(r.date).slice(0, 5)).text(110, y, r.lines[0]);
    pdf.text(r.in ? 460 : 380, y, (r.in ?? r.out)!, right()).text(550, y, western(r.balance), right());
  });
  const printed = newestFirst ? [...rows].reverse() : rows;
  return {
    id: `other-bank${years ? '' : '-no-year'}${newestFirst ? '-newest-first' : ''}`, title: `A bank without a profile${newestFirst ? ', newest row first' : ''}`, pdf: pdf.bytes(),
    bank: 'other', layout: 'debit-credit', expected: { ...expect(printed, '3200.00', false, years ? ['2025-12-28', '2026-01-27'] : null), closing: plain(rows[rows.length - 1].balance) },
  };
}

/** Closes every page with a balance that the next page opens with. It is one account all the same. */
function carriedForward(): StatementSample {
  const rows = withBalances('3,200.00', OTHER_ROWS);
  const pdf = new PdfWriter();
  const balance = (y: number, label: string, value: number) => pdf.text(110, y, label).text(550, y, western(value), right());
  let carried = paise('3,200.00');
  for (const page of [rows.slice(0, 2), rows.slice(2)]) {
    pdf.addPage();
    block(pdf, 40, 50, ['SAHYADRI SAMPLE CO-OPERATIVE BANK', 'Account No : 000100200300', 'Statement for 28/12/2025 to 27/01/2026']);
    pdf.text(40, 130, 'Date').text(110, 130, 'Particulars').text(380, 130, 'Withdrawal', right()).text(460, 130, 'Deposit', right()).text(550, 130, 'Balance', right());
    balance(150, 'BALANCE B/F', carried);
    page.forEach((r, i) => {
      const y = 166 + i * 16;
      pdf.text(40, y, dmy(r.date)).text(110, y, r.lines[0]).text(r.in ? 460 : 380, y, (r.in ?? r.out)!, right()).text(550, y, western(r.balance), right());
    });
    carried = page[page.length - 1].balance;
    balance(198, 'BALANCE C/F', carried);
  }
  return {
    id: 'other-bank-carried-forward', title: 'A bank without a profile, balances carried from page to page', pdf: pdf.bytes(),
    bank: 'other', layout: 'debit-credit', expected: expect(rows, '3200.00', true, ['2025-12-28', '2026-01-27']),
  };
}

/** Pages without any text, which is what a scan looks like to a parser. */
export function scan(): Uint8Array {
  return new PdfWriter().addPage().addPage().bytes();
}

/** Text, but no statement table. */
export function letter(): Uint8Array {
  const pdf = new PdfWriter().addPage();
  block(pdf, 40, 60, ['Dear customer,', 'Your new debit card was posted on 12/04/2026.', 'The annual fee of 250.00 will be charged next month.']);
  return pdf.bytes();
}

export function lockedStatement(password: string): Uint8Array {
  const pdf = new PdfWriter().addPage();
  block(pdf, 30, 50, ['KOTAK MAHINDRA BANK LTD', 'IFSC : KKBK0000000', 'Opening Balance : 500.00']);
  pdf.text(30, 130, 'Date').text(100, 130, 'Narration').text(450, 130, 'Withdrawal (Dr.)', right()).text(515, 130, 'Deposit (Cr.)', right()).text(565, 130, 'Balance', right());
  pdf.text(30, 150, '05-Jul-2025').text(100, 150, 'INTEREST CREDIT').text(515, 150, '12.00', right()).text(565, 150, '512.00', right());
  return pdf.bytes({ password });
}

export const SAMPLES: StatementSample[] = [
  sbiNetBanking(),
  sbiYono(),
  sbiYonoZeros(),
  hdfcNetBanking(),
  hdfcNetBankingCentred(),
  hdfcEmailed(),
  iciciOlder(),
  iciciCurrent(),
  axis(),
  kotak(false),
  kotak(true),
  unknownBank(),
  unknownBank({ newestFirst: true }),
  carriedForward(),
];

/** Read correctly, but wrong on paper: the balance check has to stop them. */
export const BAD_SAMPLES: StatementSample[] = [
  hdfcNetBanking({ id: 'hdfc-misprinted-balance', title: 'One running balance is misprinted', mustReject: 'balance_chain_break', print: (r, i) => (i === 2 ? { ...r, balance: r.balance + 9000 } : r) }),
  hdfcNetBanking({ id: 'hdfc-missing-row', title: 'One transaction is missing', mustReject: 'statement_unreconciled', print: (r, i) => (i === 3 ? null : r) }),
  hdfcNetBanking({ id: 'hdfc-swapped-column', title: 'A withdrawal is printed in the deposit column', mustReject: 'statement_unreconciled', print: (r, i) => (i === 1 ? { ...r, in: r.out, out: undefined } : r) }),
];
