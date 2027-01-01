import type { FinanceService } from './finance-service';

type Db = {
  prepare: (sql: string) => { run: (...args: any[]) => any; get: (...args: any[]) => any; all: (...args: any[]) => any[] };
};

// Deterministic PRNG so every re-seed produces the same sandbox.
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n: number) => String(n).padStart(2, '0');
const isoLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const rupees = (r: number) => Math.round(r * 100);

/**
 * Populates the demo user with six months of history plus one example of every
 * state the UI renders: over/near/under budgets, overdue/paused/cancelled
 * subscriptions, completed/paused/overdue goals, gains and losses, an overdrawn
 * account, a maxed-out card, an empty card, pending/reconciled rows, splits,
 * refunds, long names, paisa amounts and uncategorised rows.
 *
 * All amounts are integer minor units (paise).
 */
export function populateDemoData(svc: FinanceService, db: Db, userId: string) {
  const rand = mulberry32(20261031);
  const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)];
  const rupeeBetween = (lo: number, hi: number) => rupees(Math.round(between(lo, hi)));

  const now = new Date();
  const todayIso = isoLocal(now);
  const addDays = (n: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
    return isoLocal(d);
  };
  const dayOf = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n).getDate();

  // ---- Accounts -----------------------------------------------------------
  const hdfc = svc.createAccount({
    userId, name: 'HDFC Savings', institution: 'HDFC Bank', type: 'savings',
    openingBalance: rupees(60000), icon: 'landmark', color: '#1E40AF', isDefault: true,
  });
  const sbi = svc.createAccount({
    userId, name: 'SBI Salary Account', institution: 'State Bank of India', type: 'savings',
    openingBalance: rupees(64000), icon: 'landmark', color: '#0284C7',
  });
  const kotak = svc.createAccount({
    userId, name: 'Kotak 811', institution: 'Kotak Mahindra Bank', type: 'savings',
    openingBalance: rupees(2000), icon: 'landmark', color: '#DC2626',
    notes: 'Deliberately overdrawn to show the negative-balance state',
  });
  const joint = svc.createAccount({
    userId, name: 'Joint Household (excluded)', institution: 'Axis Bank', type: 'savings',
    openingBalance: rupees(85000), icon: 'landmark', color: '#7C3AED', includeInNetWorth: false,
    notes: 'Excluded from net worth',
  });
  const hdfcCard = svc.createAccount({
    userId, name: 'HDFC Millennia Credit Card', institution: 'HDFC Bank', type: 'credit_card',
    openingBalance: 0, creditLimit: rupees(100000), billingCycleDay: 1, dueDateDay: dayOf(4),
    icon: 'credit-card', color: '#DC2626',
  });
  const iciciCard = svc.createAccount({
    userId, name: 'ICICI Amazon Pay Card', institution: 'ICICI Bank', type: 'credit_card',
    openingBalance: 0, creditLimit: rupees(200000), billingCycleDay: 5, dueDateDay: dayOf(12),
    icon: 'credit-card', color: '#F97316',
  });
  svc.createAccount({
    userId, name: 'Axis Ace (new, unused)', institution: 'Axis Bank', type: 'credit_card',
    openingBalance: 0, creditLimit: rupees(50000), billingCycleDay: 10, dueDateDay: 28,
    icon: 'credit-card', color: '#9333EA',
  });
  const cash = svc.createAccount({
    userId, name: 'Physical Cash', institution: 'Cash in Hand', type: 'cash',
    openingBalance: rupees(6000), icon: 'coins', color: '#10B981',
  });
  const zerodha = svc.createAccount({
    userId, name: 'Zerodha Kite', institution: 'Zerodha', type: 'investment',
    openingBalance: rupees(10000), icon: 'trending-up', color: '#F97316',
  });
  const fd = svc.createAccount({
    userId, name: 'HDFC Fixed Deposit', institution: 'HDFC Bank', type: 'fixed_deposit',
    openingBalance: rupees(250000), interestRate: 7.1, icon: 'shield-check', color: '#8B5CF6',
  });

  // ---- Loans (before transactions so EMIs can reference them) -------------
  const mkLoan = (o: Parameters<FinanceService['createLoan']>[0]) => {
    svc.createLoan(o);
    return db.prepare('SELECT id, emi_amount FROM loans WHERE user_id = ? ORDER BY rowid DESC LIMIT 1').get(userId) as { id: string; emi_amount: number };
  };
  const homeLoan = mkLoan({
    userId, accountId: hdfc.id, name: 'Home Loan, Whitefield 2BHK',
    principal: rupees(4500000), outstandingPrincipal: rupees(4180000),
    interestRate: 8.5, tenureMonths: 240, startDate: '2023-04-05', emiDay: 5,
  });
  const carLoan = mkLoan({
    userId, accountId: hdfc.id, name: 'Car Loan (EV)',
    principal: rupees(800000), outstandingPrincipal: rupees(520000),
    interestRate: 8.75, tenureMonths: 60, startDate: '2024-01-10', emiDay: 10,
  });
  mkLoan({
    userId, accountId: sbi.id, name: 'Personal Loan, nearly closed',
    principal: rupees(100000), outstandingPrincipal: rupees(9000),
    interestRate: 11.5, tenureMonths: 12, startDate: '2025-12-15', emiDay: 15,
  });
  mkLoan({
    userId, accountId: iciciCard.id, name: 'iPhone 16 No-Cost EMI',
    principal: rupees(72000), outstandingPrincipal: rupees(48000),
    interestRate: 0, tenureMonths: 12, startDate: '2026-04-20', emiDay: 20, type: 'emi',
  });

  // ---- Ledger -------------------------------------------------------------
  const tx = (o: Omit<Parameters<FinanceService['createTransaction']>[0], 'userId'>) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        // Posted out of date order, and one account is overdrawn on purpose
        return svc.createTransaction({ userId, ...o, skipBalanceCheck: true });
      } catch (e: any) {
        if (!/UNIQUE/i.test(e?.message || '') || attempt === 2) throw e;
      }
    }
  };

  const cardOwed: Record<string, number> = { [hdfcCard.id]: 0, [iciciCard.id]: 0 };
  const spendOnCard = (cardId: string, amt: number) => { cardOwed[cardId] += amt; };

  const MONTHS = 6;
  for (let k = MONTHS - 1; k >= 0; k--) {
    const first = new Date(now.getFullYear(), now.getMonth() - k, 1);
    const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const isCurrent = k === 0;
    const day = (d: number) => Math.min(d, lastDay);
    const dateOf = (d: number) => isoLocal(new Date(first.getFullYear(), first.getMonth(), day(d)));
    const reached = (d: number) => !isCurrent || day(d) <= now.getDate();
    const monthIdx = MONTHS - 1 - k; // 0 = oldest

    // Income
    if (reached(1)) {
      tx({
        accountId: hdfc.id, type: 'income', amount: rupees(monthIdx < 3 ? 130000 : 142000),
        date: dateOf(1), merchantName: 'TechCorp Solutions', categoryId: 'cat-inc-fulltime',
        notes: monthIdx === 3 ? 'Salary credit, includes annual increment' : 'Monthly salary credit',
      });
    }
    if (monthIdx === 4 && reached(15)) {
      tx({ accountId: hdfc.id, type: 'income', amount: rupees(60000), date: dateOf(15), merchantName: 'TechCorp Solutions', categoryId: 'cat-inc-bonus', notes: 'Performance bonus' });
    }
    if ([1, 3, 5].includes(monthIdx) && reached(12)) {
      tx({ accountId: sbi.id, type: 'income', amount: rupeeBetween(12000, 28000), date: dateOf(12), merchantName: 'Pixel & Co (freelance)', categoryId: 'cat-inc-freelance', notes: 'Invoice settled', tags: ['#work'] });
    }
    if (monthIdx % 3 === 2 && reached(28)) {
      tx({ accountId: sbi.id, type: 'income', amount: 129950, date: dateOf(28), merchantName: 'SBI', categoryId: 'cat-inc-interest', notes: 'Quarterly savings interest' });
    }
    if ([2, 5].includes(monthIdx) && reached(20)) {
      tx({ accountId: zerodha.id, type: 'income', amount: 438075, date: dateOf(20), merchantName: 'NIFTYBEES dividend', categoryId: 'cat-inc-dividend', notes: 'Dividend credit' });
    }
    if (monthIdx === 0 && reached(14)) {
      tx({ accountId: fd.id, type: 'income', amount: rupees(4437.5), date: dateOf(14), merchantName: 'HDFC Bank', categoryId: 'cat-inc-interest', notes: 'FD interest payout' });
    }

    // Fixed outgoings
    if (reached(5)) {
      tx({ accountId: hdfc.id, type: 'expense', amount: rupees(28000), date: dateOf(5), merchantName: 'Landlord Apartment', categoryId: 'cat-house-rent', notes: 'Monthly rent' });
      tx({ accountId: hdfc.id, type: 'expense', amount: homeLoan.emi_amount, date: dateOf(5), merchantName: 'HDFC Home Loan', categoryId: 'cat-fin-emi', notes: 'Home loan EMI', loanId: homeLoan.id });
    }
    if (reached(7)) {
      tx({ accountId: hdfc.id, type: 'transfer', amount: rupees(15000), destinationAccountId: zerodha.id, date: dateOf(7), notes: 'Monthly SIP, Parag Parikh Flexi Cap', tags: ['#invest'] });
    }
    if (reached(8)) {
      tx({ accountId: hdfc.id, type: 'expense', amount: rupeeBetween(1100, 2600) + 37, date: dateOf(8), merchantName: 'BESCOM', categoryId: 'cat-house-elec', notes: 'Electricity bill' });
    }
    if (reached(10)) {
      tx({ accountId: hdfc.id, type: 'expense', amount: carLoan.emi_amount, date: dateOf(10), merchantName: 'HDFC Auto Loan', categoryId: 'cat-fin-emi', notes: 'Car loan EMI', loanId: carLoan.id });
      tx({ accountId: hdfc.id, type: 'expense', amount: rupees(999), date: dateOf(10), merchantName: 'Jio Fiber', categoryId: 'cat-house-net', notes: 'Broadband' });
    }
    if (reached(11)) {
      tx({ accountId: sbi.id, type: 'transfer', amount: rupees(20000), destinationAccountId: hdfc.id, date: dateOf(11), notes: 'Top-up from salary account' });
    }
    if (reached(2) && monthIdx < MONTHS) {
      tx({ accountId: hdfc.id, type: 'transfer', amount: rupees(1500), destinationAccountId: cash.id, date: dateOf(2), notes: 'ATM withdrawal' });
    }

    // Variable spending, split between the two cards, UPI and cash.
    const groceries = ['BigBasket', 'DMart', 'Nature Basket', 'Zepto'];
    const delivery = ['Swiggy', 'Zomato', 'Blinkit'];
    const eats = ['Third Wave Coffee', 'Truffles', 'Toit Brewpub', 'Meghana Foods'];
    const cabs = ['Uber', 'Ola', 'Namma Yatri'];
    const swipe = (accId: string, amt: number, date: string, merchant: string, cat: string | undefined, notes?: string, tags?: string[]) => {
      tx({ accountId: accId, type: 'expense', amount: amt, date, merchantName: merchant, categoryId: cat, notes, tags });
      if (accId in cardOwed) spendOnCard(accId, amt);
    };

    for (const d of [3, 9, 15, 21, 27]) {
      if (reached(d)) swipe(pick([hdfc.id, iciciCard.id]), rupeeBetween(900, 4200) + Math.round(rand() * 99), dateOf(d), pick(groceries), 'cat-food-groceries');
    }
    for (let i = 0; i < 7; i++) {
      const d = 2 + i * 4;
      if (reached(d)) swipe(pick([iciciCard.id, hdfc.id]), rupeeBetween(180, 900), dateOf(d), pick(delivery), 'cat-food-delivery', undefined, rand() > 0.7 ? ['#personal'] : undefined);
    }
    for (const d of [6, 17, 24]) {
      if (reached(d)) swipe(pick([hdfcCard.id, iciciCard.id]), rupeeBetween(450, 2400), dateOf(d), pick(eats), 'cat-food-restaurants');
    }
    for (const d of [4, 13, 19, 26]) {
      if (reached(d)) swipe(cash.id, rupeeBetween(60, 240), dateOf(d), 'Chai Point', 'cat-food-coffee');
    }
    for (let i = 0; i < 6; i++) {
      const d = 1 + i * 5;
      if (reached(d)) swipe(hdfc.id, rupeeBetween(120, 620), dateOf(d), pick(cabs), 'cat-trans-cab');
    }
    for (const d of [8, 22]) {
      if (reached(d)) swipe(hdfcCard.id, rupeeBetween(1800, 3200), dateOf(d), 'Indian Oil', 'cat-trans-fuel', 'Fuel fill-up');
    }
    if (reached(16)) swipe(iciciCard.id, rupeeBetween(1500, 7500), dateOf(16), pick(['Myntra', 'Zara', 'Decathlon']), 'cat-shop-clothes');
    if (reached(23) && monthIdx !== 5) swipe(iciciCard.id, rupeeBetween(2000, 9000), dateOf(23), 'Amazon India', 'cat-shop-gadgets');
    if (reached(18) && !isCurrent) swipe(hdfc.id, rupeeBetween(350, 1800), dateOf(18), 'Apollo Pharmacy', 'cat-hlth-meds');
    if (monthIdx === 1 && reached(14)) swipe(hdfc.id, rupees(1200), dateOf(14), 'Dr. Mehta Clinic', 'cat-hlth-doctor', 'Consultation');
    if (reached(12)) swipe(hdfcCard.id, rupees(1500), dateOf(12), 'Cult.fit', 'cat-hlth-fitness', 'Gym membership');
    if (reached(20)) swipe(iciciCard.id, rupeeBetween(500, 1400), dateOf(20), 'PVR Cinemas', 'cat-ent-movies', 'Weekend movie');
    if (reached(14) && monthIdx % 2 === 0) swipe(iciciCard.id, rupeeBetween(1800, 4200), dateOf(14), 'Steam', 'cat-ent-games');

    // Card settlement on the 22nd; the current month stays open so utilisation shows.
    if (!isCurrent && reached(22)) {
      for (const [card, name] of [[hdfcCard, 'HDFC Millennia'], [iciciCard, 'ICICI Amazon Pay']] as const) {
        const owed = cardOwed[card.id];
        if (owed <= 0) continue;
        const pay = card.id === hdfcCard.id && k === 1 ? Math.round(owed * 0.6) : owed;
        tx({ accountId: hdfc.id, type: 'transfer', amount: pay, destinationAccountId: card.id, date: dateOf(22), notes: `${name} bill payment` });
        cardOwed[card.id] -= pay;
      }
    }
  }

  // Current-month highlights: big card spend (drives utilisation), refund, split,
  // pending rows, and every awkward-data case.
  const t0 = (n: number) => addDays(-n);
  tx({ accountId: hdfcCard.id, type: 'expense', amount: rupees(42800), date: t0(9), merchantName: 'MakeMyTrip', categoryId: 'cat-entertainment', notes: 'Goa flights, December', tags: ['#trip'] });
  tx({ accountId: hdfcCard.id, type: 'expense', amount: rupees(18400), date: t0(6), merchantName: 'Croma', categoryId: 'cat-shop-gadgets', notes: 'Monitor arm and keyboard' });
  tx({
    accountId: hdfc.id, type: 'expense', amount: rupees(5000), date: t0(3), merchantName: 'Amazon India',
    splits: [
      { categoryId: 'cat-shop-gadgets', amount: rupees(3500), notes: 'Noise-cancelling headphones' },
      { categoryId: 'cat-shop-home', amount: rupees(1000), notes: 'Desk lamp' },
      { categoryId: 'cat-food-coffee', amount: rupees(500), notes: 'Blue Tokai coffee' },
    ],
    tags: ['#amazon', '#setup'],
  });
  tx({
    accountId: iciciCard.id, type: 'expense', amount: rupees(9640.5), date: t0(2), merchantName: 'Reliance Digital',
    splits: [
      { categoryId: 'cat-shop-gadgets', amount: rupees(6400.5), notes: 'Smart speaker' },
      { categoryId: 'cat-shop-home', amount: rupees(3240), notes: 'Air purifier filter' },
    ],
  });
  spendOnCard(iciciCard.id, rupees(9640.5));
  tx({ accountId: iciciCard.id, type: 'income', amount: 129950, date: t0(4), merchantName: 'Myntra refund', categoryId: 'cat-inc-refund', notes: 'Returned jacket' });
  tx({ accountId: hdfc.id, type: 'income', amount: rupees(2500), date: t0(5), merchantName: 'Priya', categoryId: 'cat-inc-gifts', notes: 'Birthday gift' });

  // Edge cases
  tx({ accountId: hdfc.id, type: 'expense', amount: 100, date: t0(1), merchantName: 'UPI test', categoryId: 'cat-fin-charges', notes: '₹1 verification' });
  tx({ accountId: hdfc.id, type: 'expense', amount: rupees(3849), date: t0(1), merchantName: 'Bharat Petroleum Corporation Ltd, Indiranagar Outlet 4471', categoryId: 'cat-trans-fuel', notes: 'Unusually long merchant name to test truncation across the ledger table and mobile rows' });
  tx({ accountId: hdfc.id, type: 'expense', amount: rupees(640), date: t0(0), merchantName: 'Local kirana' });
  tx({ accountId: hdfc.id, type: 'expense', amount: rupees(2150), date: t0(7), categoryId: 'cat-food-restaurants', notes: 'No merchant recorded' });
  tx({ accountId: cash.id, type: 'expense', amount: rupees(1850), date: t0(8), merchantName: 'Society maintenance', categoryId: 'cat-house-maint', tags: ['#home', '#recurring', '#reimbursable', '#society'] });
  tx({ accountId: hdfc.id, type: 'expense', amount: rupees(1799), date: t0(0), merchantName: 'IndiGo seat selection', categoryId: 'cat-entertainment', status: 'pending', tags: ['#trip'] });
  tx({ accountId: hdfc.id, type: 'expense', amount: rupees(12400), date: addDays(1), merchantName: 'Insurance premium (scheduled)', categoryId: 'cat-fin-insurance', status: 'pending', notes: 'Future-dated, awaiting debit' });
  tx({ accountId: iciciCard.id, type: 'expense', amount: rupees(2299), date: t0(1), merchantName: 'Apple Services', categoryId: 'cat-ent-streaming', status: 'pending', notes: 'Authorised, not yet settled' });
  tx({ accountId: kotak.id, type: 'expense', amount: rupees(3450), date: t0(10), merchantName: 'Decathlon', categoryId: 'cat-shop-clothes', notes: 'Overdrew the account' });
  tx({ accountId: joint.id, type: 'expense', amount: rupees(11200), date: t0(12), merchantName: 'Spencer’s', categoryId: 'cat-food-groceries', notes: 'Excluded account spend' });
  tx({ accountId: hdfc.id, type: 'income', amount: rupees(240000), date: t0(20), merchantName: 'ESOP liquidity event', categoryId: 'cat-income-other', notes: 'Very large amount, tests wide figures' });

  // Older rows are reconciled with the bank statement.
  const cutoff = isoLocal(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  db.prepare("UPDATE transactions SET status = 'reconciled' WHERE user_id = ? AND date < ? AND status = 'cleared' AND account_id IN (?, ?)").run(userId, cutoff, hdfc.id, sbi.id);

  // ---- Budgets ---------------------------------------------------------------
  // Sized from the seeded spend so each lands in a chosen state. Budgets sit on the
  // categories transactions are booked against (spend does not roll up to parents).
  const spentThisMonth = (categoryId: string): number => {
    const row = db.prepare(
      "SELECT COALESCE(SUM(amount), 0) AS s FROM transactions WHERE user_id = ? AND category_id = ? AND type = 'expense' AND is_deleted = 0 AND date LIKE ?"
    ).get(userId, categoryId, `${todayIso.substring(0, 7)}%`) as { s: number };
    return row?.s || 0;
  };
  // usedRatio = spent / budget, so 0.6 is comfortably under and 1.35 is over.
  const budget = (categoryId: string, usedRatio: number, fallbackRupees: number, periodType = 'monthly', rollover = false) => {
    const spent = spentThisMonth(categoryId);
    const amount = spent > 0 ? Math.round(spent / usedRatio / 50000) * 50000 || 50000 : rupees(fallbackRupees);
    svc.createBudget({ userId, categoryId, amount, periodType, rollover });
  };
  budget('cat-food-groceries', 0.62, 15000, 'monthly', true);
  budget('cat-food-delivery', 0.9, 4000);
  budget('cat-food-restaurants', 0.97, 5000);
  budget('cat-trans-cab', 1.4, 3000);
  budget('cat-trans-fuel', 0.5, 6000);
  budget('cat-shop-clothes', 1.3, 4000);
  budget('cat-hlth-meds', 1, 3000);
  budget('cat-hlth-fitness', 1, 1500);
  budget('cat-house-rent', 1, 28000);
  svc.createBudget({ userId, categoryId: 'cat-entertainment', amount: rupees(45000), periodType: 'monthly' });
  svc.createBudget({ userId, categoryId: 'cat-fin-insurance', amount: rupees(15000), periodType: 'yearly' });

  // ---- Goals ----------------------------------------------------------------
  const setGoalStatus = (name: string, status: string) =>
    db.prepare('UPDATE goals SET status = ? WHERE user_id = ? AND name = ?').run(status, userId, name);
  svc.createGoal({ userId, name: 'MacBook Pro M-Series', targetAmount: rupees(150000), currentAmount: rupees(75000), targetDate: '2027-06-30', notes: '16-inch for development' });
  svc.createGoal({ userId, name: 'Emergency Fund (6 months)', targetAmount: rupees(600000), currentAmount: rupees(360000), targetDate: addDays(75), notes: 'Behind pace, needs a bigger monthly top-up' });
  svc.createGoal({ userId, name: 'Goa trip, December', targetAmount: rupees(80000), currentAmount: rupees(6400), targetDate: addDays(40), notes: 'Just started' });
  svc.createGoal({ userId, name: 'Sister’s wedding gift', targetAmount: rupees(50000), currentAmount: rupees(46000), targetDate: addDays(120), notes: 'Almost there' });
  svc.createGoal({ userId, name: 'New phone', targetAmount: rupees(72000), currentAmount: rupees(72000), targetDate: addDays(-60), notes: 'Done' });
  setGoalStatus('New phone', 'completed');
  svc.createGoal({ userId, name: 'Europe trip 2028', targetAmount: rupees(450000), currentAmount: rupees(12000), targetDate: '2028-05-01', notes: 'On hold while the loan runs' });
  setGoalStatus('Europe trip 2028', 'paused');
  svc.createGoal({ userId, name: 'Car down-payment fund', targetAmount: rupees(300000), currentAmount: rupees(120000), targetDate: addDays(-20), notes: 'Target date already passed' });

  // ---- Subscriptions ----------------------------------------------------------
  const sub = (name: string, amount: number, freq: string, dueIn: number, accountId: string, extra: Record<string, any> = {}) =>
    svc.createSubscription({
      userId, name, amount, billingFrequency: freq, nextBillingDate: addDays(dueIn), accountId,
      categoryId: extra.categoryId ?? 'cat-ent-streaming', autoDeduct: extra.autoDeduct, alreadyPaid: extra.alreadyPaid,
      lastPaidDate: extra.lastPaidDate, notes: extra.notes ?? '',
    });
  const setSub = (name: string, cols: Record<string, any>) => {
    const keys = Object.keys(cols);
    db.prepare(`UPDATE subscriptions SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE user_id = ? AND name = ?`).run(...keys.map(k => cols[k]), userId, name);
  };
  sub('Spotify Premium Family', rupees(179), 'monthly', 0, iciciCard.id, { notes: 'Due today' });
  sub('iCloud+ 200 GB', rupees(219), 'monthly', 1, iciciCard.id, { notes: 'Due tomorrow' });
  sub('Netflix Premium (4K)', rupees(649), 'monthly', 2, iciciCard.id);
  sub('The Hindu Digital', rupees(99), 'weekly', 3, hdfc.id, { categoryId: 'cat-entertainment' });
  sub('Jio Fiber Broadband', rupees(999), 'monthly', 5, hdfc.id, { categoryId: 'cat-house-net', autoDeduct: false, notes: 'Manual: pay from the UPI app' });
  sub('YouTube Premium', rupees(189), 'monthly', 6, hdfcCard.id);
  sub('Amazon Prime (yearly)', rupees(1499), 'yearly', 23, iciciCard.id, { categoryId: 'cat-shop-gadgets' });
  sub('Cult.fit Pro Quarterly Membership with Personal Training Add-on', rupees(7499), 'quarterly', 40, hdfcCard.id, { categoryId: 'cat-hlth-fitness' });
  sub('Notion Plus', rupees(850), 'monthly', -3, hdfcCard.id, { categoryId: 'cat-fin-charges', autoDeduct: false, notes: 'Payment missed' });
  setSub('Notion Plus', { payment_status: 'overdue' });
  sub('Google One 2 TB', rupees(650), 'monthly', 10, hdfcCard.id, { categoryId: 'cat-fin-charges', alreadyPaid: true, lastPaidDate: t0(2) });
  sub('Audible', rupees(199), 'monthly', 14, hdfcCard.id);
  setSub('Audible', { status: 'paused' });
  sub('Disney+ Hotstar', rupees(299), 'monthly', 18, hdfcCard.id);
  setSub('Disney+ Hotstar', { status: 'cancelled' });

  // ---- Recurring ---------------------------------------------------------------
  svc.createRecurring({ userId, accountId: hdfc.id, type: 'income', amount: rupees(142000), frequency: 'monthly', nextDate: addDays(1), merchant: 'TechCorp Solutions', categoryId: 'cat-inc-fulltime', notes: 'Salary' });
  svc.createRecurring({ userId, accountId: hdfc.id, type: 'expense', amount: rupees(28000), frequency: 'monthly', nextDate: addDays(5), merchant: 'Landlord Apartment', categoryId: 'cat-house-rent', notes: 'Rent' });
  svc.createRecurring({ userId, accountId: hdfc.id, type: 'expense', amount: rupees(15000), frequency: 'monthly', nextDate: addDays(7), merchant: 'Parag Parikh Flexi Cap SIP', categoryId: 'cat-sav-invest', notes: 'SIP' });
  svc.createRecurring({ userId, accountId: hdfc.id, type: 'expense', amount: rupees(12400), frequency: 'yearly', nextDate: addDays(1), merchant: 'LIC Jeevan', categoryId: 'cat-fin-insurance', notes: 'Annual premium' });
  svc.createRecurring({ userId, accountId: sbi.id, type: 'expense', amount: rupees(6500), frequency: 'monthly', nextDate: addDays(9), endDate: addDays(70), merchant: 'Coaching Institute', categoryId: 'cat-fin-charges', notes: 'Ends soon' });

  // ---- Investments (gain, loss, flat, every asset type) ----------------------
  const inv = (symbol: string, name: string, assetType: string, quantity: number, cost: number, price: number, notes = '') =>
    svc.createInvestment({ userId, accountId: zerodha.id, symbol, name, assetType, quantity, costBasis: rupees(cost), currentPrice: rupees(price), notes });
  inv('NIFTYBEES', 'Nippon India Nifty 50 ETF', 'etf', 500, 120000, 265, 'Core index holding');
  inv('GOLDBEES', 'Nippon India Gold ETF', 'gold', 800, 50000, 72, 'Hedge');
  inv('RELIANCE', 'Reliance Industries', 'stock', 40, 98000, 2890.4);
  inv('TCS', 'Tata Consultancy Services', 'stock', 25, 105000, 3610.75, 'Down from purchase');
  inv('HDFCBANK', 'HDFC Bank', 'stock', 60, 96000, 1600, 'Flat');
  inv('PPFAS', 'Parag Parikh Flexi Cap Fund', 'mutual_fund', 1250, 150000, 118.6);
  inv('AXISBLUE', 'Axis Bluechip Fund', 'mutual_fund', 900, 62000, 61.2, 'Underperforming');
  inv('BTC', 'Bitcoin', 'crypto', 0.02, 60000, 2200000, 'Small satellite position');

  return { seeded: true };
}
