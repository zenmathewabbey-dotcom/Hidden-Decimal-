import { test } from 'node:test';
import assert from 'node:assert/strict';
import { corroborateRevenue } from '../src/lib/stock-valuation/peer-validation';
const fact={val:103_500_000,start:'2025-01-01',end:'2025-12-31',filed:'2026-02-24',frame:'CY2025',form:'10-K'};
const facts={facts:{'us-gaap':{Revenues:{units:{USD:[fact]}}}}};
test('TYGO-scale regression: rejects 103.5bn against 103.5m; never repairs silently',()=>{
 const r=corroborateRevenue(103_500_000_000,facts,2025);assert.equal(r.ok,false);assert.match(r.reason,/1000.000x/);
 assert.equal(corroborateRevenue(103_500_000,facts,2025).ok,true);
});
test('peer evidence requires USD, annual duration and matching calendar frame',()=>{
 assert.equal(corroborateRevenue(fact.val,{facts:{'us-gaap':{Revenues:{units:{EUR:[fact]}}}}},2025).ok,false);
 assert.equal(corroborateRevenue(fact.val,facts,2024).ok,false);
 assert.equal(corroborateRevenue(fact.val,{facts:{'us-gaap':{Revenues:{units:{USD:[{...fact,start:'2025-10-01'}]}}}}},2025).ok,false);
});
test('future company-facts evidence cannot verify historical peer',()=>{
 assert.equal(corroborateRevenue(fact.val,facts,2025,'2026-01-01').ok,false);
});
test('conflicting revenue tags are rejected instead of selecting largest',()=>{
 assert.equal(corroborateRevenue(fact.val,{facts:{'us-gaap':{...facts.facts['us-gaap'],SalesRevenueNet:{units:{USD:[{...fact,val:fact.val*1000}]}}}}},2025).ok,false);
});
