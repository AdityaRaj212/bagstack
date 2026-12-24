/**
 * Synthetic documents behind the "Try sample" buttons. They are also the only
 * documents the demo sandbox may import: every demo visitor shares one profile,
 * so anything a visitor uploaded there would be readable by the next one.
 */
export const SAMPLE_STATEMENT = `DEMO BANK - SAVINGS ACCOUNT STATEMENT
Statement Period: 01/05/2026 to 31/05/2026
Opening Balance: 42,180.00

Date        Description                                   Withdrawals      Deposits         Balance
----------------------------------------------------------------------------------------------------
01/05/2026  NEFT CR-SALARY ACME TECHNOLOGIES                             95,000.00     1,37,180.00
03/05/2026  UPI-HOUSE RENT NOBROKER-412398712311          28,000.00                    1,09,180.00
06/05/2026  UPI-SWIGGY-512398712399                           486.50                   1,08,693.50
09/05/2026  UPI-BIGBASKET-612398712377                      2,341.20                   1,06,352.30
14/05/2026  UPI-UBER INDIA-712398712344                       312.00                   1,06,040.30
18/05/2026  UPI-NETFLIX-812398712322                          649.00                   1,05,391.30
22/05/2026  UPI-APOLLO PHARMACY-912398712300                  918.75                   1,04,472.55
27/05/2026  UPI-ZERODHA SIP-112398712388                   10,000.00                      94,472.55
----------------------------------------------------------------------------------------------------
Closing Balance: 94,472.55`;

// Same statement with a misprinted closing balance: nothing may post until it is fixed
export const SAMPLE_TAMPERED = SAMPLE_STATEMENT.replace('Closing Balance: 94,472.55', 'Closing Balance: 95,472.55');

export const SAMPLE_RECEIPT = `CAFE MOCHA INDIRANAGAR
12th Main, Indiranagar, Bengaluru
GSTIN: 29ABCDE4529F1Z5
Bill No: 6099    Date: 02/06/2026    Time: 20:24
----------------------------------------
Cappuccino x2                     360.00
Veg Club Sandwich x1              260.00
----------------------------------------
Sub Total                         620.00
CGST 2.5%                          15.50
SGST 2.5%                          15.50
Grand Total                       651.00
Paid via UPI`;

const SAMPLES: ReadonlySet<string> = new Set([SAMPLE_STATEMENT, SAMPLE_TAMPERED, SAMPLE_RECEIPT]);

export function isSampleDocument(text: unknown): boolean {
  return typeof text === 'string' && SAMPLES.has(text);
}
