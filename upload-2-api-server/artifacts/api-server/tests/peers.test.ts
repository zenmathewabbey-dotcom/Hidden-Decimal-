import { test } from 'node:test';
import assert from 'node:assert/strict';
import { businessModel, MIN_BUSINESS_SIMILARITY, scoreCandidates } from '../src/lib/stock-valuation/peers';

test('automatic peer text matching requires a stronger description overlap', () => {
  assert.equal(MIN_BUSINESS_SIMILARITY, 0.08);
  const own = {
    sic: '7374', revenue: 445.9e9, marginPct: 32, growthPct: 17,
    text: 'Search advertising cloud platform subscriptions online video advertising network cloud infrastructure.',
  };
  const scored = scoreCandidates(own, [
    { cik: '1', ticker: 'META', title: 'Advertising platform', sic: '7370', revenue: 201e9, marginPct: 41, growthPct: 20, text: 'Social media advertising platform serves users through online video applications and advertising network.' },
    { cik: '2', ticker: 'QCOM', title: 'Semiconductor company', sic: '3663', revenue: 44e9, marginPct: 28, growthPct: 1, text: 'Wireless semiconductor processing chips for mobile devices, automotive, video, cloud, and connected systems.' },
    { cik: '3', ticker: 'TMUS', title: 'Telecommunications carrier', sic: '4812', revenue: 80e9, marginPct: 22, growthPct: 5, text: 'Wireless network carrier provides mobile internet, video, cloud services and advertising to consumers.' },
  ], 10);
  assert.equal(scored.find((x) => x.ticker === 'META')?.selected, true);
  assert.equal(scored.find((x) => x.ticker === 'QCOM')?.selected, false);
  assert.match(scored.find((x) => x.ticker === 'QCOM')?.reason ?? '', /hardware|little overlap|Much smaller/);
  assert.equal(scored.find((x) => x.ticker === 'TMUS')?.selected, false);
  assert.match(scored.find((x) => x.ticker === 'TMUS')?.reason ?? '', /telecommunications carrier/);
});

test('classifies claims administrators separately from risk-bearing insurers', () => {
  assert.equal(businessModel('Independent provider of claims management and outsourcing solutions to carriers. We provide claims management services to insurance carriers.'), 'claims-services');
  assert.equal(businessModel('A leading private mortgage insurer. We also provide claims management services to policyholders.'), 'mortgage-insurance');
  assert.equal(businessModel('The company underwrites property insurance and collects premiums.'), 'insurance-carrier');
});

test('online travel companies are only compared with other travel platforms', () => {
  assert.equal(businessModel('We operate a leading online travel platform for hotel and accommodation bookings.'), 'travel-platform');
  const scored = scoreCandidates(
    { sic: '4700', revenue: 10e9, marginPct: 25, growthPct: 15, text: 'We operate an online travel platform for hotel and accommodation bookings.' },
    [
      { cik: '1', ticker: 'TRAVEL', title: 'Travel Marketplace', sic: '4700', revenue: 9e9, marginPct: 24, growthPct: 14, text: 'A digital travel marketplace for online hotel bookings and reservations.' },
      { cik: '2', ticker: 'TRANSIT', title: 'Transportation Services', sic: '4700', revenue: 10e9, marginPct: 25, growthPct: 15, text: 'We operate passenger buses and scheduled ground transportation services.' },
      { cik: '3', ticker: 'HOTEL', title: 'Hotel Operator', sic: '4700', revenue: 11e9, marginPct: 23, growthPct: 13, text: 'We own and operate hotels, resorts and lodging properties.' },
    ],
    5,
  );
  assert.equal(scored.find((x) => x.ticker === 'TRAVEL')?.selected, true);
  assert.match(scored.find((x) => x.ticker === 'TRANSIT')?.reason ?? '', /Different business model/);
  assert.match(scored.find((x) => x.ticker === 'HOTEL')?.reason ?? '', /Different business model/);
});

test('peer selection excludes unrelated businesses even when they have similar margins', () => {
  const own = {
    sic: '6411', revenue: 1.3e9, marginPct: 8.8, growthPct: 5.2,
    text: 'We provide claims management, loss adjusting, appraisal and insurance administration services for property and casualty insurers.',
  };
  const scored = scoreCandidates(own, [
    {
      cik: '1', ticker: 'ADJ', title: 'Claims Services', sic: '6411', revenue: 1.2e9,
      marginPct: 18, growthPct: 6,
      text: 'The company provides independent loss adjusting, claims management, property appraisal and insurance claim administration services.',
    },
    {
      cik: '2', ticker: 'CARRIER', title: 'Insurance Carrier', sic: '6411', revenue: 1.1e9,
      marginPct: 9, growthPct: 5,
      text: 'The company underwrites property and casualty insurance policies, collects premiums and pays claims for insured customers.',
    },
    {
      cik: '3', ticker: 'TECH', title: 'Software Corp', sic: '6411', revenue: 1.4e9,
      marginPct: 8, growthPct: 5,
      text: 'The company develops software platforms, cloud hosting, cybersecurity and subscription analytics products.',
    },
    {
      cik: '4', ticker: 'NODESC', title: 'No Description', sic: '6411', revenue: 1e9,
      marginPct: 10, growthPct: 5, text: null,
    },
    {
      cik: '5', ticker: 'LIFE', title: 'Life Financial', sic: '6411', revenue: 1.2e9,
      marginPct: 10, growthPct: 5,
      text: 'The company provides life insurance and annuity products to policyholders.',
    },
    {
      cik: '6', ticker: 'SMALL', title: 'Small No Description', sic: '6411', revenue: 70e6,
      marginPct: 10, growthPct: 5, text: null,
    },
  ], 10);

  assert.equal(scored.find((x) => x.ticker === 'ADJ')?.selected, true);
  assert.match(scored.find((x) => x.ticker === 'CARRIER')?.reason ?? '', /Different business model/);
  assert.equal(scored.find((x) => x.ticker === 'TECH')?.selected, false);
  assert.match(scored.find((x) => x.ticker === 'NODESC')?.reason ?? '', /description unavailable/);
  assert.match(scored.find((x) => x.ticker === 'LIFE')?.reason ?? '', /Insurance risk-bearing/);
  assert.equal(scored.find((x) => x.ticker === 'SMALL')?.selected, false);
  assert.equal(scored.find((x) => x.ticker === 'ADJ')?.similarityPct! <= 100, true);
});

test('telecom peer selection excludes high-overlap technology vendors outside carrier SICs', () => {
  const scored = scoreCandidates(
    { sic: '4813', revenue: 138e9, marginPct: 22, growthPct: 1.5, text: 'Wireless and wireline telecommunications carrier serving consumer and business customers.' },
    [
      { cik: '1', ticker: 'T', title: 'Telecom Carrier', sic: '4813', revenue: 125e9, marginPct: 20, growthPct: 1, text: 'Wireless and wireline telecommunications carrier serving consumer and business customers.' },
      { cik: '2', ticker: 'TMUS', title: 'Wireless Carrier', sic: '4812', revenue: 88e9, marginPct: 20, growthPct: 4, text: 'Wireless telecommunications carrier serving mobile consumer and business customers.' },
      { cik: '3', ticker: 'CSCO', title: 'Network Equipment', sic: '3576', revenue: 56e9, marginPct: 28, growthPct: 3, text: 'Telecommunications networking equipment and software provider serving business customers.' },
    ],
    10,
  );
  assert.equal(scored.find((x) => x.ticker === 'T')?.selected, true);
  assert.equal(scored.find((x) => x.ticker === 'TMUS')?.selected, true);
  assert.match(scored.find((x) => x.ticker === 'CSCO')?.reason ?? '', /telecom carrier comparables only/);
});

test('same-industry candidates above the calibrated overlap floor are not marked weak', () => {
  const own = { sic: '7370', revenue: 400e9, marginPct: 32, growthPct: 14, text: 'Our search engine, video platform and advertising network serve billions of users. Cloud computing services, artificial intelligence models, devices and autonomous driving ventures. Advertising revenue from search and video; subscriptions; hardware.' };
  const c = (ticker: string, sic: string, rev: number, text: string) => ({ cik: ticker, ticker, title: ticker, sic, revenue: rev, marginPct: 30, growthPct: 12, text });
  const cands = [
    c('SOCIAL', '7370', 190e9, 'Social networking applications and messaging connect people; advertising placements in our apps; virtual reality headsets; artificial intelligence research.'),
    c('SOFT', '7372', 280e9, 'Productivity software, operating systems and gaming consoles sold to enterprises and consumers; cloud computing infrastructure; artificial intelligence services.'),
    c('CHIPS', '3674', 180e9, 'Graphics processors and accelerated computing platforms for data centers, gaming and automotive markets.'),
    c('PAY', '7374', 20e9, 'Payroll processing and human capital management outsourcing for employers.'),
  ];
  const scored = scoreCandidates(own, cands, 10);
  for (const t of ['SOCIAL', 'SOFT']) {
    const x = scored.find((y) => y.ticker === t)!;
    assert.ok(x.similarityPct! < 18 && x.similarityPct! >= MIN_BUSINESS_SIMILARITY * 100, `${t} ${x.similarityPct}`);
    assert.equal(x.selected, true);
    assert.equal(x.weak, undefined);
  }
  assert.equal(scored.find((y) => y.ticker === 'CHIPS')!.selected, false, 'another industry group is never admitted as a weak match');
  assert.equal(scored.find((y) => y.ticker === 'PAY')!.selected, false, 'size rules still apply');
  // One company that passes the description test: no weak matches are added.
  const search = c('SEARCH', '7370', 300e9, 'Our search engine, video platform and advertising network serve billions of users. Cloud computing services, artificial intelligence models and devices. Advertising revenue from search and video.');
  const withMatch = scoreCandidates(own, [...cands, search], 10);
  assert.equal(withMatch.find((y) => y.ticker === 'SEARCH')!.selected, true);
  assert.ok(withMatch.every((x) => !x.weak), 'not padded with weak matches');
  assert.equal(withMatch.find((y) => y.ticker === 'SOCIAL')!.selected, false);
  // Guard: a list the user chose is never relabelled.
  assert.ok(scoreCandidates(own, cands, 10, true).every((x) => !x.weak));
});
