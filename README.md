# Bagstack — Personal Financial Command Center

> **A production-grade, local-first personal financial command center built with deterministic financial math, multi-account ledgering, automated recurring obligations, deep analytics, and PWA mobile support.**

🌐 **Live Production App**: [https://bagstack.tech](https://bagstack.tech)

---

## Highlights & Features

### 🏦 Multi-Account & Multi-Profile Ledger
- **Financial Account Diversity**: Seamlessly track Savings, Checking, Credit Cards (with credit limits and billing cycle dates), Cash, Investments, and Loans.
- **Email-Scoped Workspaces**: One master verified email account with unlimited compartmentalized profiles (e.g., Personal, Business, Side-Hustle).
- **First-Class Transfers**: Move money between accounts without artificially inflating income or expense metrics.

### 🤖 AI Statement Import & Natural-Language Questions
- Import bank statements (PDF, CSV or text) with our own parser (SBI, HDFC, ICICI, Axis and Kotak, no AI involved). See [Bank Statement Parser](#bank-statement-parser).
- Import receipts and photos with a model. Every extracted row passes schema, integer-amount, date, source-grounding, running-balance and reconciliation checks before you can post it.
- Ask questions in plain English. The model can only pick from typed, read-only, profile-scoped queries. See [AI Assistant](#ai-assistant-the-llm-proposes-deterministic-code-decides).

### 💰 Deterministic Financial Math
- **Zero Floating-Point Drift**: All currency calculations are executed strictly in integer minor units (paise/cents). No `0.1 + 0.2 = 0.30000000000000004` rounding bugs.
- **Deterministic Insights**: Real-time savings rates, burn-rate metrics, and net-worth calculations derived directly from the immutable transaction ledger.

### 🔁 Subscriptions & Recurring Obligations
- **Auto-Deductions**: Subscriptions automatically log their payments into the account ledger when reaching their renewal date.
- **Flexible Controls**:
  - **"Mark as Paid"**: Manually log an early payment and automatically roll the renewal date forward to the next cycle.
  - **"Pay Late" / Snooze**: Postpone upcoming renewal reminders using the custom date picker without triggering premature deductions.
  - **"Already Paid" on Creation**: Checkbox allowing new subscriptions to record their initial payment and compute the true next billing cycle.

### 🎯 Savings Goals & Milestone Tracking
- **Direct Account Funding**: Contribute directly to savings goals with automatic account balance deduction and linked expense logging under the **Savings & Goals** category.
- **Goal Editing & Target Tracking**: Set target dates, modify opening balances, and track progress percentage.

### 📊 Deep Analytics & Month-over-Month Comparisons
- **Interactive Reports**: Category spend breakdowns, top merchant volume, daily spending distribution, and 90-day forecast projections.
- **Side-by-Side Comparison**: Compare any two months to inspect variance in income, expenses, net savings, and category-by-category shifts.

### 📱 Progressive Web App (PWA) Mobile Support
- **Add to Home Screen**: Installable as a standalone app on iOS Safari and Android Chrome with custom app icons, zero browser address-bar distraction, and native mobile viewport handling.

### 🎨 Light and Dark Interface
- **Pure Vanilla CSS Design System**: Lightweight, responsive interface using CSS tokens (`--bg-surface`, `--text-primary`, `--border-default`, etc.), with no animation library. Shared motion lives in `src/components/motion.tsx`.
- **Self-playing demos**: The scenes on the landing page (`src/components/LandingDemo.tsx`) are drawn in code from the app's own parts, with made-up figures. They pause off screen, and don't start by themselves when the system asks for reduced motion.
- **System Theme Adaptation**: Built-in `@media (prefers-color-scheme: dark)` and pre-hydration initialization to seamlessly adapt to system light or dark preferences without white flashes.
- **Shared Components**: Dialogs, fields, menus, meters and page structure live in `src/components/ui.tsx`, charts in `src/components/charts.tsx`. New pages should use these.
- **Date Picker**: Calendar with keyboard support and quick choices (*Today*, *Yesterday*, *In a week*, *In a month*).
- **Confirmation Dialogs**: Deleting an account, profile, goal, budget, category, tag or subscription, and signing out, asks first.
- **Help**: A form in the sidebar, the mobile menu, search and the homepage emails a problem, feature idea or question to `SUPPORT_EMAIL` (default: `SMTP_USER`), through the same mail settings as sign-in codes. It is rate limited and attaches no financial data.

### 🔐 Passwordless Authentication & Instant Demo Sandbox
- **Email OTP Verification**: Cryptographic 6-digit one-time code sent via Gmail SMTP, stored as SHA-256 hashes with 10-minute expiration and rate limiting.
- **Instant Sandbox Demo**: New visitors can immediately explore preloaded sample data in demo mode with one click from the public landing page.

---

## AI Assistant: the LLM proposes, deterministic code decides

Bagstack can read bank statements and receipts and answer questions like *"how much did I spend on food last month?"*. The model is never trusted with money: it only **proposes** structured data or picks a **read-only query**, and integer-only code decides what, if anything, reaches the ledger.

Bank statement PDFs skip the model: [our own parser](#bank-statement-parser) makes the proposal, and everything from validation down applies in the same way.

```
 receipt or photo (bank statements are read by our own parser instead)
        │
        ▼
 ┌──────────────────┐   zod schema: { date, amount: "1245.50", merchant, direction, balance_after }
 │ LLM extraction   │── structured output, re-validated with zod on arrival
 └──────────────────┘
        │ proposal
        ▼
 ┌──────────────────────────────────────────────────────────────┐
 │ Deterministic validation (src/lib/ai/validation.ts)          │
 │  • decimal string → integer paise with BigInt, no floats;   │
 │    excess precision rejected, never rounded                  │
 │  • date sanity: real calendar date, not future, < 10 years,  │
 │    inside the printed statement period                       │
 │  • grounding: every amount and date must appear in the       │
 │    source text (catches hallucinated / mistyped values)      │
 │  • running-balance chain: prev balance ± amount = printed    │
 │    balance, row by row (either print order)                  │
 │  • reconciliation: opening + Σ rows = closing, or receipt    │
 │    total; a mismatch blocks the *whole* document             │
 │    (credit cards: balance = amount owed, so signs reverse)   │
 │  • duplicates: within the document and against the ledger   │
 │  • currency must match the target account                    │
 └──────────────────────────────────────────────────────────────┘
        │ validated rows            │ rows with reasons
        ▼                           ▼
   user confirms             review queue (edit / approve soft
        │                    reasons / skip / remove / add row),
        ▼                    re-validated after every change
 FinanceService.createTransaction  ◄── the only write path; the batch is
                                       re-validated server-side right before posting
```

**Auto-categorisation**: existing rules and merchant history run first. The model fills gaps, choosing only from the profile's own category list. Any answer that isn't one of those categories, or has the wrong income/expense type, is dropped, and the row stays uncategorised.

**Natural-language queries**: the model picks one of 9 typed, read-only query functions (`total_spending`, `total_income`, `net_savings`, `spending_by_category`, `top_merchants`, `account_balances`, `list_transactions`, `compare_spending`, `average_monthly_spending`) via strict tool use. It never writes SQL. Arguments are re-validated with zod (category names are an enum of the user's categories; periods are presets resolved by code). The profile id comes from the authenticated session when the executor is built and is never a tool argument. All SQL is static and parameterised. The answer sentence is formatted by code from the query result, so the model never produces the numbers shown to the user.

**Provider adapter** (`src/lib/ai/provider.ts`): a two-method interface (`generateStructured`, `chooseTool`) with four implementations:
- **Google Gemini** (`gemini-3.8-flash` by default, free tier). Uses schema-constrained JSON and function calling, and reads PDFs and images natively. Schemas are normalized to Gemini's documented JSON Schema subset.
- **Anthropic** (Claude Opus 5.5 by default, server-side refusal fallback enabled).
- **OpenRouter**: one prepaid key for many vendors' models. Requests go only to endpoints with zero data retention, and spend is logged from the cost OpenRouter reports for each call. It is never selected automatically; name it in one of the settings below.
- **Offline**: a deterministic rules engine.

The provider is picked by `AI_PROVIDER`, or by whichever key is set (Gemini first). Questions and files can each have their own: `AI_QUESTIONS_PROVIDER` / `AI_QUESTIONS_MODEL` and `AI_IMPORTS_PROVIDER` / `AI_IMPORTS_MODEL`. All of them feed the same zod re-validation and the same deterministic checks, so switching provider only changes how well rows are transcribed, never what is allowed to post. Both are wrapped in `ResilientProvider`, which adds a per-attempt timeout, a limit on the total time (so the user gets a reason before the route is cut off), bounded exponential backoff on retryable errors (429/5xx/timeouts), and one `ai_usage_log` row per call (tokens, integer micro-USD cost, latency, attempts). Free-tier 429s are retried after the server-suggested delay. There are also per-profile rate limits and a daily per-profile and global cost budget. A model missing from the price table is charged at a high fallback rate, so it trips the budget early rather than bypassing it; set `AI_PRICE_INPUT_MICRO_USD_PER_MTOK` and `AI_PRICE_OUTPUT_MICRO_USD_PER_MTOK` to give its real price. With no API key, the app falls back to the offline engine, which reads text and CSV only; bank statement PDFs still work, because our own parser reads them.

> **Data use on Gemini's free tier:** Google's pricing page states that free-tier content is used to improve Google's products. That is fine for the synthetic eval set. For real users' bank statements, use a paid tier (Gemini or Anthropic).

> **Demo sandbox:** all visitors share one profile, so it always uses the offline engine and imports only the built-in sample documents. Sign in to use a model or your own files.

### Eval

`tests/eval/` holds **33 labelled synthetic documents** (21 statements across 7 bank layouts, 5 receipts, 7 adversarial cases: misprinted closing balance, future-dated row, overlap with existing ledger rows, identical twin rows, prompt injection in a narration, a USD receipt into an INR account, and a wrong running balance). It also holds **20 NL questions** whose answers were computed by an independent reference implementation over a fixture ledger (763 transactions over 18 months, varied so that a wrong month, category or merchant gives a different figure), including two that must not map to any tool (a delete request and an off-topic question).

```bash
npm run eval                                  # offline provider
npm run eval:faults                           # + 2 simulated LLM errors per document
npm run eval:stress                           # 50,000 random documents with ~100,000 simulated errors, about 30 s
GEMINI_API_KEY=... npm run eval -- --provider gemini        # free tier, paced to 8 req/min
ANTHROPIC_API_KEY=... npm run eval -- --provider anthropic
```

Live model responses are recorded under `tests/eval/cache/<model>/`. A run cut off by a free-tier daily quota resumes where it stopped, and anyone can re-score a committed recording without a key. Pass `--no-cache` for fresh calls and `--rpm N` to change pacing.

**Comparing models on questions.** `npm run eval:models` compares OpenRouter models on the 20 questions, 45 harder ones (typos, Hinglish and Hindi, custom date ranges, category-or-merchant traps, and requests that must be declined) and 25 written after the first comparison, which are scored separately to show whether its fixes generalise. `--runs 3` asks each question three times. By default it only prints a cost estimate. Paid calls need both flags, and the run stops before any call that could cross the cap:

```bash
npx tsx --env-file=.env tests/eval/compare-models.ts --live --max-usd 0.50
```

The headline metric is **unreconciled postings**: postings that reach the ledger but don't match a labelled, postable row. The target is 0, and CI enforces it in `tests/ai-eval.test.ts`.

Fault injection simulates typical extraction errors on top of the provider output: decimal shift, digit typo, flipped debit/credit, swapped day/month, dropped row, hallucinated row, fabricated credit, and misread balance.

| Metric | Offline baseline | Offline + 55 injected faults |
|---|---|---|
| Labelled rows / extracted | 274 / 274 | 274 / 279 |
| Field accuracy: date / amount / direction / merchant | 99.6% / 100% / 100% / 100% | 94.5% / 89.8% / 94.9% / 96.0% |
| Category accuracy | 96.0% | 95.1% |
| Rows held for review by validation | 51 | 171 |
| Postings after confirm (all correct) | 223 | 108 |
| **Unreconciled postings reaching ledger** | **0** | **0** |
| NL: correct tool / correct result (20 q) | 100% / 100% | n/a |

Full tables (per sample, per reason, per question) are in `tests/eval/results/`.

**Stress test.** `npm run eval:stress` makes up 50,000 bank statements, card statements and receipts, damages what "the model" read with 1-3 random errors each (15 kinds, 100,149 in all), and runs them through the real import service into an in-memory ledger. Half are treated as pictures, where there is no text to look the figures up in. No model is called.

| Result | Postings (of 66,377) |
|---|---|
| Wrong amount or direction, by a rupee or more | 7 |
| of these, on statements with a running balance (10,000 documents) | **0** |
| Wrong by paise only | 147 |
| Right amount, but with another row's date or merchant | 1,940 |
| Rows lost without the user being told | 0 |

What gets through is what the document gives no evidence for: a misread date that still fits the order of the rows, two amounts swapped with each other when there is no running balance, a misread paise digit when the printed total is rounded, and two errors that cancel out. Misread merchant names are not checked, and not part of this test. That is why the user reviews the rows before posting.

How to read these numbers:
- The offline engine is a rules-based baseline written alongside these synthetic layouts. Its extraction accuracy is an upper bound for familiar formats, not a claim about real-world statements.
- The fault-injection column measures the validation layer itself: 55 realistic model errors, and none produced a wrong ledger entry.
- The price is recall. On a tampered statement, correct rows are held too, because reconciliation is a document-level gate.
- Gemini and Claude results are not included yet. Run the commands above to produce `tests/eval/results/<provider>.md`, including token usage and list-price cost.

---

## Bank Statement Parser

Bank statements (PDF, CSV or text) are read by our own code in `src/lib/statements/`. A CSV or text file is first laid out as a page (`delimited-text.ts`), so one engine reads them all. It is free, and the file stays on the server.

1. **Read the words** and where they stand on the page (`pdf-text.ts`). A locked PDF asks for its password, which is used once and never stored.
2. **Recognise the bank and the layout**: the bank by its IFSC code or letterhead, the layout by its column headings (`statement-parser.ts`, `header.ts`). The bank alone is not enough: SBI's net banking prints Debit then Credit, its YONO app Credit then Debit.
3. **Read the rows** under those headings, and the opening and closing balance (`columns.ts`, `rows.ts`, `summary.ts`).
4. **Check the maths**: previous balance ± transaction = next printed balance, all the way to the closing balance (`src/lib/ai/validation.ts`). Then the user reviews and confirms.

| Bank | Layouts |
|---|---|
| State Bank of India | net banking, YONO app |
| HDFC Bank | net banking, emailed |
| ICICI Bank | older, current |
| Axis Bank | one |
| Kotak Mahindra Bank | one amount column, two amount columns |
| Any other bank | tried by its column headings |

If the statement prints no year, or covers several accounts, the page asks instead of guessing. A scan, or a table the parser doesn't recognise, can go to the configured model, but only after the user confirms. A file that reads like a receipt or an invoice is offered to be read as one.

**Scans, and other statement PDFs the parser can't read,** go to the model page by page (up to 20 pages). The browser draws each page as a picture (`src/lib/scan-pages.ts`), so a password never leaves it, and sends one page per request. The model copies out what that page prints, dates included. Our code then joins the pages and settles the day and month order and the year for the whole statement (`src/lib/ai/scan-reader.ts`), and the usual checks follow. If a page fails, nothing is imported, and trying again only reads the missing pages.

### Adding a bank

A bank is described as data. The parsing code does not change.

1. Describe it in `src/lib/statements/banks/<bank>.ts`, with the headings as printed (only their letters are compared):

   ```ts
   import type { BankProfile } from '../types';

   export const sample: BankProfile = {
     id: 'sample',
     name: 'Sample Bank',
     ifscPrefix: 'SMPL', // first four letters of its IFSC codes
     letterheads: ['Sample Bank'],
     layouts: [
       {
         id: 'net-banking',
         name: 'net banking statement',
         columns: [
           { role: 'date', headings: ['Txn Date'] },
           { role: 'narration', headings: ['Particulars', 'Description'] },
           { role: 'reference', headings: ['Cheque No.'], optional: true },
           { role: 'debit', headings: ['Withdrawal'] },
           { role: 'credit', headings: ['Deposit'] },
           { role: 'balance', headings: ['Balance'] },
         ],
       },
     ],
   };
   ```

2. Add it to `BANKS` in `banks/index.ts`. The import page lists it from there.
3. Add a made-up statement in that layout to `tests/eval/statements/samples.ts`, and one that must be rejected. `npm test` also prints random statements for every layout in `BANKS` and checks that each is read exactly.

A bank that changes its design gets another entry in `layouts`, next to the old one. `StatementLayout` in `types.ts` lists the optional settings, such as other labels for the opening balance.

`npm run eval:statements -- <folder>` writes the made-up statements as PDFs, to try the import page with.

### Limits

- Tested only with made-up statements, in the layouts these banks are known to print. A bank can change its layout at any time. Never commit a real statement.
- Bank accounts only. Credit card statements are not supported yet.
- If a bank prints no closing balance, nothing can prove that the last rows are there, so the page asks the user to check.

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Framework** | Next.js 16 (App Router + Turbopack) |
| **Language** | TypeScript / React 19 |
| **Database** | SQLite via native Node.js 22 `node:sqlite` (`DatabaseSync` + WAL mode) |
| **Styling** | Vanilla CSS with design tokens (Zero Tailwind overhead) |
| **Mobile / PWA** | Web App Manifest (`manifest.json`), Apple touch icons, standalone display |
| **Icons** | Lucide React |
| **Email / SMTP** | Nodemailer (Gmail App Password support) |
| **Testing** | Vitest (23 domain & integration tests) |
| **Containerization** | Multi-stage Alpine Dockerfile with standalone Next.js build |

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js**: `v22.0.0` or higher (required for native `node:sqlite`).
- **npm** / **yarn** / **pnpm**

### 1. Clone the repository
```bash
git clone https://github.com/AdityaRaj212/bagstack.git
cd bagstack
```

### 2. Install dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Copy the template file to `.env.local`:
```bash
cp .env.example .env.local
```

Edit `.env.local`:
```env
# Optional: Set port (defaults to 3000)
PORT=3000

# Nodemailer / SMTP Configuration for Passwordless Email OTP
# Generate a Google App Password at: https://myaccount.google.com/apppasswords
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-16-char-app-password
```
> *Note: If SMTP credentials are omitted, OTP codes are logged directly to the server terminal console for local development.*

### 4. Start the development server
```bash
npm run dev
```
Open **[http://localhost:3000](http://localhost:3000)** in your browser.

---

## Testing & Quality Assurance

Run the Vitest test suite:
```bash
npm test
```
Run the AI eval (see [Eval](#eval)):
```bash
npm run eval && npm run eval:faults
```
Build for production verification:
```bash
npm run build
```

---

## Production Deployment (Render + Turso Cloud SQLite)

Bagstack supports **zero-cost 24/7 cloud deployment** using Render for compute and Turso for distributed SQLite cloud persistence. Even when the free container sleeps or rebuilds, all user accounts, transactions, and settings remain permanently saved.

### 1. Database Setup (Turso)
1. Sign up for free at [turso.tech](https://turso.tech) (using GitHub).
2. Create a database: `bagstack` in region `sin` (Singapore) or `aws-ap-south-1` (Mumbai).
3. Copy your **Database URL** (`libsql://...`) and **Auth Token**.

### 2. Deploy to Render (No Credit Card Required)
1. Go to [dashboard.render.com](https://dashboard.render.com) and click **New +** → **Web Service**.
2. Connect your GitHub repository `AdityaRaj212/bagstack`.
3. Choose runtime: **Docker** on the **Free ($0)** instance plan.
4. Add Environment Variables:
   - `PORT` = `3000`
   - `NODE_ENV` = `production`
   - `SMTP_USER` = `your-email@gmail.com`
   - `SMTP_PASS` = `your-google-app-password`
   - `TURSO_DATABASE_URL` = `libsql://bagstack-yourname.turso.io`
   - `TURSO_AUTH_TOKEN` = `your-turso-token`
5. Click **Deploy Web Service**.

Your app is now live with automatic SSL at `https://bagstack.onrender.com`!

---

## Local Docker Setup

To run the production container locally with Docker Compose:
```bash
docker compose up -d --build
```
Your SQLite database will be persisted in the local Docker volume `bagstack_data`.

---

## Architecture & Project Structure

```
bagstack/
├── src/
│   ├── app/                    # Next.js App Router pages & API routes
│   │   ├── assistant/          # AI import review queue & NL questions
│   │   ├── accounts/           # Financial accounts management
│   │   ├── budgets/            # Envelope budgeting & limits
│   │   ├── goals/              # Savings goals & account contributions
│   │   ├── investments/        # Investment tracking & asset allocation
│   │   ├── loans/              # EMI & loan amortization schedule
│   │   ├── reports/            # Analytics, trends & month-over-month diffs
│   │   ├── subscriptions/      # Recurring subscriptions & auto-deductions
│   │   ├── transactions/       # Ledger feed with search, filters & tags
│   │   └── api/                # REST endpoints
│   ├── components/             # Reusable UI components
│   │   ├── AppShell.tsx        # Responsive layout shell & demo banner
│   │   ├── ModernDatePicker.tsx# Custom theme-adaptive calendar dropdown
│   │   ├── ConfirmDialog.tsx   # Universal confirmation modal
│   │   ├── LandingPage.tsx     # High-converting public landing page
│   │   └── ...
│   ├── context/                # Global AppContext & theme state
│   ├── lib/                    # Domain logic & services
│   │   ├── ai/                 # Provider adapter, validation, review queue, query tools
│   │   ├── statements/         # Bank statement PDF parser, one data file per bank
│   │   ├── db.ts               # SQLite schema, pragmas & migrations
│   │   ├── finance-service.ts  # Financial engine & deterministic calculations
│   │   ├── auth.ts             # Session & multi-profile management
│   │   ├── mailer.ts           # Branded email templates & SMTP delivery
│   │   └── money.ts            # Integer minor-unit currency utilities
│   └── styles/                 # Global styles & design tokens
├── public/
│   ├── manifest.json           # Web App Manifest for mobile installation
│   └── icon.svg                # Vector brand app icon
├── tests/                      # Automated test suite (Vitest)
│   └── eval/                   # Labelled AI eval set, fault injection & results
├── Dockerfile                  # Multi-stage production container
├── docker-compose.yml          # Persistent container orchestration
└── README.md
```

---

## License

MIT License. Designed and engineered for private, personal financial independence.
