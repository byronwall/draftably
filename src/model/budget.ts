/**
 * A limit on one kind of costly work (routing steps, label steps, decoded pixels) for one request
 * or export run. Every costly step charges the budget it was given, so no step runs outside the
 * limit and two paths that do the same work count it the same way. Make one per request or run and
 * pass it down; never make a fresh one part-way through.
 */
export class Budget {
  spent = 0;
  /** Some work was skipped for want of budget: the result is not the unlimited one. */
  cut = false;
  constructor(readonly limit: number) {}

  /** What is left; below zero once the budget is overdrawn. */
  get left() {
    return this.limit - this.spent;
  }

  /** True once the budget is overdrawn. */
  get over() {
    return this.spent > this.limit;
  }

  /**
   * Charge `n`. The answer says whether this left the budget overdrawn: on `'over'` the caller
   * stops the work it was about to do (and calls `skip`), or refuses it.
   */
  charge(n: number): 'ok' | 'over' {
    this.spent += n;
    return this.over ? 'over' : 'ok';
  }

  /** Mark that work was skipped for want of budget. */
  skip() {
    this.cut = true;
  }
}
