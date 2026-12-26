# Stress test of the import checks

Made-up documents, simulated reading mistakes, no model called. Seed 2. Rerun with `npm run eval:stress`.

|  | With mistakes | Without |
| --- | --- | --- |
| Documents | 50,000 | 10,000 |
| Mistakes injected | 100,149 | 0 |
| Transactions posted | 66,377 | 181,817 of 181,818 |
| **Wrong amount or direction, by a rupee or more** | **7** | 0 |
| Wrong by paise only | 147 |  |
| Right amount, but with the wrong date or merchant | 1,940 |  |
| Lost without the user being told | 0 |  |

## By document

| Document / source | Documents | Mistakes | Posted | Wrong amount | Paise only | Date or merchant | Lost |
| --- | --- | --- | --- | --- | --- | --- | --- |
| bank_running_balance / picture | 5,000 | 10,032 | 9,192 | 0 | 0 | 45 | 0 |
| bank_running_balance / text | 5,000 | 10,011 | 9,510 | 0 | 0 | 20 | 0 |
| bank_totals_only / picture | 5,000 | 10,048 | 7,120 | 0 | 2 | 285 | 0 |
| bank_totals_only / text | 5,000 | 9,938 | 6,382 | 0 | 0 | 229 | 0 |
| card_exact_total / picture | 5,000 | 9,945 | 7,508 | 0 | 7 | 278 | 0 |
| card_exact_total / text | 5,000 | 10,009 | 6,763 | 0 | 0 | 252 | 0 |
| card_rounded_total / picture | 5,000 | 10,015 | 9,125 | 1 | 138 | 284 | 0 |
| card_rounded_total / text | 5,000 | 10,013 | 10,289 | 0 | 0 | 277 | 0 |
| receipt / picture | 5,000 | 10,099 | 385 | 4 | 0 | 270 | 0 |
| receipt / text | 5,000 | 10,039 | 103 | 2 | 0 | 0 | 0 |

## By mistake (documents with exactly one)

| Mistake | Documents | Got into the ledger |
| --- | --- | --- |
| all_directions_flipped | 1,273 | 0 |
| day_month_swapped | 465 | 39 |
| decimal_shift | 1,352 | 0 |
| dropped_page | 1,008 | 0 |
| dropped_row | 962 | 0 |
| flipped_direction | 1,310 | 0 |
| invented_row | 1,284 | 0 |
| misread_balance | 225 | 0 |
| misread_total | 1,325 | 0 |
| repeated_row | 1,340 | 0 |
| swapped_amounts | 950 | 523 |
| transposed_digits | 1,163 | 0 |
| wrong_day | 1,300 | 349 |
| wrong_paise_digit | 1,346 | 93 |
| wrong_rupee_digit | 1,347 | 0 |
