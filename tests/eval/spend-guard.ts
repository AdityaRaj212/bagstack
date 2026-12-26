/**
 * Hard ceiling for paid eval runs, in integer micro-USD. The worst case of a call is
 * reserved before it is sent, so calls in flight at the same time cannot cross the cap
 * together. Calls that fail without reporting a cost are assumed to have cost the worst case.
 * If any call costs more than its worst case, the estimate cannot be trusted and the guard
 * refuses everything after it.
 */
export class SpendGuard {
  private spent = 0;
  private reserved = 0;
  private halted = false;

  constructor(readonly capMicroUsd: number) {
    if (!Number.isInteger(capMicroUsd) || capMicroUsd <= 0) throw new Error('Spend cap must be a positive whole number of micro-USD');
  }

  get spentMicroUsd() {
    return this.spent;
  }

  /** True once a call has cost more than its worst case. */
  get isHalted() {
    return this.halted;
  }

  /** False when the call could cross the cap; it must then not be sent. */
  reserve(worstCase: number): boolean {
    if (this.halted || this.spent + this.reserved + worstCase > this.capMicroUsd) return false;
    this.reserved += worstCase;
    return true;
  }

  settle(worstCase: number, actual: number | undefined) {
    this.reserved -= worstCase;
    this.spent += actual ?? worstCase;
    if (actual !== undefined && actual > worstCase) this.halted = true;
  }
}
