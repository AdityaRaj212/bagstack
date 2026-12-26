import { describe, it, expect } from 'vitest';
import { runEval } from './eval/run-eval';
import { runStress } from './eval/stress';

/**
 * CI guard over the labelled eval set, using the offline provider (no API key).
 * The headline invariant: no posting that fails to match a labelled, postable
 * row may reach the ledger, even with simulated model errors injected.
 */
describe('AI import eval (offline provider)', () => {
  it('posts nothing unreconciled on the clean eval set and answers every NL question', async () => {
    const { summary } = await runEval({ provider: 'offline', faults: false });
    expect(summary.samples).toBeGreaterThanOrEqual(30);
    expect(summary.errors).toBe(0);
    expect(summary.unreconciledPostings).toBe(0);
    expect(summary.nl.questions).toBe(20);
    expect(summary.nl.resultAccuracy).toBe('100.0%');
  }, 60_000);

  it('posts nothing unreconciled when model errors are injected', async () => {
    const { summary } = await runEval({ provider: 'offline', faults: true, skipNl: true });
    expect(summary.faultsInjected).toBeGreaterThan(40);
    expect(summary.unreconciledPostings).toBe(0);
  }, 60_000);
});

/** A small part of `npm run eval:stress`. What the checks can't catch is in tests/eval/results/stress.md. */
describe('stress test of the import checks', () => {
  it('lets no wrong amount through where a running balance is printed, and never loses a row silently', async () => {
    const { byKind } = await runStress(0, 1000, true);
    const tallies = Object.entries(byKind);
    expect(tallies).toHaveLength(10);
    for (const [kind, tally] of tallies) {
      expect(tally.silentlyMissing, kind).toBe(0);
      if (kind.startsWith('bank_running_balance')) expect([tally.wrongAmount, tally.wrongPaise], kind).toEqual([0, 0]);
    }
  }, 60_000);

  it('posts undamaged documents as they are, rounded totals included', async () => {
    const { clean } = await runStress(5_000, 5_200, false);
    expect(clean.wrong).toBe(0);
    expect(clean.posted / clean.rows).toBeGreaterThan(0.99);
  }, 60_000);
});
