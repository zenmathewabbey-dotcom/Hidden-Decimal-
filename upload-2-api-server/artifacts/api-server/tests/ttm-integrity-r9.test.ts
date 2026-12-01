import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ttmFromFacts, type Fact } from '../src/lib/stock-valuation/sec';
const fact = (start: string, end: string, val = 10): Fact => ({ start, end, val, accn: 'fixture', filed: '2025-02-01', form: '10-Q' });
const quarters = [fact('2024-01-01', '2024-03-31'), fact('2024-04-01', '2024-06-30'), fact('2024-07-01', '2024-09-30'), fact('2024-10-01', '2024-12-31')];
test('four contiguous quarters produce actual TTM revenue', () => {
  assert.equal(ttmFromFacts(quarters, 'Revenues', 'USD', false)?.value, 40);
});
test('overlapping or gapped quarters cannot be added into a claimed TTM', () => {
  const overlap = [...quarters]; overlap[1] = fact('2024-03-30', '2024-06-28');
  const gap = [...quarters]; gap[1] = fact('2024-04-03', '2024-06-30');
  assert.equal(ttmFromFacts(overlap, 'Revenues', 'USD', false), null);
  assert.equal(ttmFromFacts(gap, 'Revenues', 'USD', false), null);
});
