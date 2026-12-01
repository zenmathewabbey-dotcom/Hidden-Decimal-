import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyArchetype } from '@/lib/archetypes';
import { assessDataQuality } from '@/lib/data-quality';

test('investment-banking SIC codes use the equity-based financial archetype', () => {
  const result = classifyArchetype({
    sic: '6211',
    sicDescription: 'Security Brokers, Dealers & Flotation Companies',
    financialClass: 'mature',
    operatingMarginPct: Number.NaN,
    financialsAvailable: true,
  });
  assert.equal(result.primary.archetype, 'bank');
});

test('commodity-contract SIC is not mistaken for a bank or lender', () => {
  const result = classifyArchetype({
    sic: '6221',
    sicDescription: 'Commodity Contracts Brokers & Dealers',
    financialClass: 'mature',
    operatingMarginPct: Number.NaN,
    financialsAvailable: false,
  });
  assert.notEqual(result.primary.archetype, 'bank');
});

test('Kodiak gas-compression services are not routed to the regulated-utility model', () => {
  const result = classifyArchetype({
    companyName: 'Kodiak Gas Services, Inc.',
    sic: '4922',
    sicDescription: 'Natural Gas Transmission',
    financialClass: 'mature',
    operatingMarginPct: 12,
    financialsAvailable: true,
  });
  assert.equal(result.primary.archetype, 'industrial');
  assert.match(result.primary.reason, /not a regulated/i);
});

test('equity-model businesses are not downgraded for having no operating-margin history', () => {
  const result = assessDataQuality({
    loaded: true,
    price: 20,
    revenueB: null,
    sharesB: 0.02,
    cashB: 0.1,
    debtB: 0.6,
    sources: [
      { field: 'Diluted shares' },
      { field: 'Cash + short-term investments' },
      { field: 'Total debt' },
    ],
    warnings: [],
    historyYears: 10,
    marginHistoryYears: 0,
    revenueOptional: true,
    debtOptional: true,
    marginHistoryOptional: true,
  });
  assert.equal(result.grade, 'A');
  assert.equal(result.checks.some((check) => check.label === 'Operating-margin history'), false);
});

test('share-count scale sanity blocks implausibly low or high market-value-to-revenue ratios', () => {
  const base = {
    loaded: true,
    price: 10,
    revenueB: 1,
    sharesB: 1,
    cashB: 0.1,
    debtB: 0.2,
    sources: [{ field: 'Revenue (TTM)' }, { field: 'Diluted shares' }, { field: 'Cash + short-term investments' }, { field: 'Total debt' }],
    warnings: [],
    historyYears: 10,
  };
  const low = assessDataQuality({ ...base, sharesB: 0.000001 });
  const high = assessDataQuality({ ...base, price: 1000, sharesB: 1000 });
  for (const result of [low, high]) {
    assert.equal(result.grade, 'D');
    assert.equal(result.checks.find((check) => check.label === 'Consistency')?.status, 'missing');
  }
});

test('estimated operating margins are disclosed and prevent an A data grade', () => {
  const result = assessDataQuality({
    loaded: true,
    price: 20,
    revenueB: 10,
    sharesB: 0.5,
    cashB: 1,
    debtB: 2,
    sources: [{ field: 'Revenue (TTM)' }, { field: 'Diluted shares' }, { field: 'Cash + short-term investments' }, { field: 'Total debt' }],
    warnings: [],
    historyYears: 10,
    marginHistoryYears: 10,
    marginEstimated: true,
  });
  assert.equal(result.grade, 'B');
  assert.equal(result.checks.find((check) => check.label === 'Operating-margin source')?.status, 'warn');
});

test('unverified debt tags cap data quality at C unless the model does not use debt', () => {
  const base = {
    loaded: true,
    price: 20,
    revenueB: 10,
    sharesB: 0.5,
    cashB: 1,
    debtB: 0.1,
    sources: [{ field: 'Revenue (TTM)' }, { field: 'Diluted shares' }, { field: 'Cash + short-term investments' }, { field: 'Total debt' }],
    warnings: [],
    historyYears: 10,
    marginHistoryYears: 10,
    debtUnverified: true,
  };
  assert.equal(assessDataQuality(base).grade, 'C');
  assert.equal(assessDataQuality({ ...base, debtOptional: true }).grade, 'A');
});
