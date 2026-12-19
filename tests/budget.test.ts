import { describe, expect, it } from 'vitest';
import { Budget } from '../src/model/budget';

describe('Budget', () => {
  it('is over only past its limit, and keeps counting', () => {
    const b = new Budget(10);
    expect(b.charge(10)).toBe('ok');
    expect(b.left).toBe(0);
    expect(b.charge(1)).toBe('over');
    expect(b.left).toBe(-1);
    expect(b.cut).toBe(false);
    b.skip();
    expect(b.cut).toBe(true);
  });
});
