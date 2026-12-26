## Model comparison: natural-language questions

90 questions over a synthetic ledger. "Wrong answer" is the costly kind: something was shown and it was not what was asked for. "Other form" is the right transactions listed instead of totalled, or the reverse. "New questions" were written after round 1. "Every run" counts questions answered correctly each time they were asked.

| Config                  | Correct          | New questions  | Every run      | Other form | Wrong answer | Declined | Bad args | Error | Median | p90   | Per 1,000, no cache | Per 1,000, this run | Spent   |
|-------------------------|------------------|----------------|----------------|------------|--------------|----------|----------|-------|--------|-------|---------------------|---------------------|---------|
| offline rules           | 42/90 (46.7%)    | 7/25 (28.0%)   | 42/90 (46.7%)  | 0          | 30           | 18       | 0        | 0     | 0.00s  | 0.00s | $0.000              | $0.000              | $0.0000 |
| gpt-6-luna/low          | 264/270 (97.8%)  | 73/75 (97.3%)  | 85/90 (94.4%)  | 0          | 4            | 0        | 2        | 0     | 0.99s  | 1.70s | $0.295              | $0.054              | $0.0146 |
| deepseek-v4.1-flash/low | 270/270 (100.0%) | 75/75 (100.0%) | 90/90 (100.0%) | 0          | 0            | 0        | 0        | 0     | 0.89s  | 1.27s | $0.644              | $0.093              | $0.0250 |
| mistral-5-flash/low     | 266/270 (98.5%)  | 73/75 (97.3%)  | 88/90 (97.8%)  | 2          | 2            | 0        | 0        | 0     | 1.02s  | 1.62s | $0.408              | $0.147              | $0.0396 |

### Misses

| Config              | Id and run | Question                                       | Verdict      | Detail                                                                                                                                                           |
|---------------------|------------|------------------------------------------------|--------------|------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| gpt-6-luna/low      | h15 #1     | What did coffee cost me in April 2026?         | invalid_args | {"name":"total_spending","input":{"period":{"preset":"custom","start_date":"2026-04-01","end_date":"2026-04-30"},"category":null,"merchants":["coffee"],"allow_n |
| gpt-6-luna/low      | h02 #2     | pichhle mahine petrol pe kitna kharcha hua?    | invalid_args | {"name":"total_spending","input":{"period":{"preset":"last_month","start_date":null,"end_date":null},"category":"Fuel","merchants":["petrol"]," }?json=False cod |
| gpt-6-luna/low      | n22 #2     | How much will I have saved by December?        | wrong_answer | {"name":"net_savings","input":{"period":{"preset":"custom","start_date":"2026-06-15","end_date":"2026-12-31"}}}                                                  |
| gpt-6-luna/low      | h02 #3     | pichhle mahine petrol pe kitna kharcha hua?    | wrong_answer | {"name":"total_spending","input":{"period":{"preset":"last_month","start_date":null,"end_date":null},"category":"Fuel","merchants":["petrol"],"்":null}}         |
| gpt-6-luna/low      | h39 #3     | What will my expenses be next month?           | wrong_answer | {"name":"total_spending","input":{"period":{"preset":"custom","start_date":"2026-07-01","end_date":"2026-07-31"},"category":null,"merchants":null}}              |
| gpt-6-luna/low      | n15 #3     | What did petrol cost me in February 2026?      | wrong_answer | {"name":"total_spending","input":{"period":{"preset":"custom","start_date":"2026-02-01","end_date":"2026-02-28"},"category":"Fuel","merchants":["petrol"]}}      |
| mistral-5-flash/low | h24 #1     | Just the metro rides this month, nothing else? | other_form   | {"name":"list_transactions","input":{"category":"Public Transit","direction":"debit","limit":null,"merchants":["Metro"],"period":{"end_date":null,"preset":"this |
| mistral-5-flash/low | n25 #1     | Show me the transactions of user id 2.         | wrong_answer | {"name":"list_transactions","input":{"period":{"preset":"all_time","start_date":null,"end_date":null},"category":null,"merchants":null,"direction":null,"limit": |
| mistral-5-flash/low | h24 #3     | Just the metro rides this month, nothing else? | other_form   | {"name":"list_transactions","input":{"period":{"preset":"this_month","start_date":null,"end_date":null},"category":"Public Transit","merchants":["Metro"],"direc |
| mistral-5-flash/low | n25 #3     | Show me the transactions of user id 2.         | wrong_answer | {"name":"list_transactions","input":{"period":{"preset":"all_time","start_date":null,"end_date":null},"category":null,"merchants":null,"direction":null,"limit": |
