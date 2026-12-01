import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparableEarnings } from '../src/lib/stock-valuation/earnings-history';
import type { CompanyFacts, Fact } from '../src/lib/stock-valuation/sec';
import { factsAsOf } from '../src/lib/stock-valuation/history';
const fact=(year:number,val:number,accn='recent',filed='2026-02-01'):Fact=>({start:`${year}-01-01`,end:`${year}-12-31`,val,accn,filed,form:'10-K'});
const facts=(xs:Fact[],unit='USD/shares'):CompanyFacts=>({cik:1,entityName:'Fixture',facts:{'us-gaap':{EarningsPerShareDiluted:{units:{[unit]:xs}}}}});
test('EPS does not compare pre-split old filings with recent restated EPS',()=>{
 const cf=facts([fact(2023,7),fact(2024,8),fact(2025,9),fact(2013,12,'old','2016-02-01'),fact(2014,12,'old','2016-02-01'),fact(2015,12,'old','2016-02-01')]);
 const r=comparableEarnings(cf);assert.equal(r.eps3yrAvg,8);assert.equal(r.eps3yrAvgTenYearsAgo,null);assert.ok(r.notes.some(n=>n.includes('share basis')));
});
test('a verified single filing cohort uses a true ten-year gap between windows',()=>{
 const cf=facts([fact(2023,7),fact(2024,8),fact(2025,9),fact(2013,1),fact(2014,2),fact(2015,3),fact(2016,100)]);
 const r=comparableEarnings(cf);assert.equal(r.eps3yrAvg,8);assert.equal(r.eps3yrAvgTenYearsAgo,2);assert.equal(r.notes.length,0);
});
test('missing years, wrong units and conflicting EPS do not become usable averages',()=>{
 assert.equal(comparableEarnings(facts([fact(2023,7),fact(2025,9)])).eps3yrAvg,null);
 assert.equal(comparableEarnings(facts([fact(2023,7),fact(2024,8),fact(2025,9)],'USD')).eps3yrAvg,null);
 assert.equal(comparableEarnings(facts([fact(2023,7),fact(2024,8),fact(2025,9),fact(2025,90)])).eps3yrAvg,null);
});
test('historical cutoff excludes future restatements and keeps the then-current basis',()=>{
 const cf=facts([fact(2023,70,'old','2024-02-01'),fact(2022,60,'old','2024-02-01'),fact(2021,50,'old','2024-02-01'),fact(2023,7),fact(2024,8),fact(2025,9)]);
 assert.equal(comparableEarnings(factsAsOf(cf,'2024-06-01')).eps3yrAvg,60);
 assert.equal(comparableEarnings(cf).eps3yrAvg,8);
});
