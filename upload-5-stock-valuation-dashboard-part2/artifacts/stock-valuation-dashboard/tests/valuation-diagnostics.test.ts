import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatValuationAssumptions, valuationIssues } from '../src/lib/valuation-diagnostics.ts';
const ready = { loaded: true, grade: 'A', checks: [], industry: 'growth', specialKind: null, special: null, value: 100, price: 80 };
test('valid output has no blocker', () => assert.deepEqual(valuationIssues(ready), []));
test('grade A does not imply pipeline readiness', () => {
 const issues=valuationIssues({...ready,industry:'biotech',specialKind:'pipeline',special:{ok:false,missing:['peak sales','probability of success']},value:null});
 assert.equal(issues[0].code,'MODEL_INPUTS_REQUIRED');assert.match(issues[0].message,/peak sales, probability of success/);
});
test('grade D preserves exact missing-field detail', () => {
 const issues=valuationIssues({...ready,grade:'D',checks:[{label:'Share count',status:'missing',detail:'Not found in filings.'}],value:null});
 assert.match(issues[0].message,/Share count: Not found in filings/);
});
test('missing price does not imply missing valuation', () => assert.deepEqual(valuationIssues({...ready,price:null}).map(x=>x.code),['INVALID_PRICE']));
test('nonfinite formula output identified', () => assert.equal(valuationIssues({...ready,value:NaN})[0].code,'INVALID_MODEL_OUTPUT'));
test('zero and negative values are computed, not missing', () => {
 for(const value of [0,-10])assert.equal(valuationIssues({...ready,value})[0].code,'NONPOSITIVE_VALUE');
});
test('withheld finite DCF outputs are distinguished from calculation failures', () => {
 assert.equal(valuationIssues({...ready,value:null,modelValue:-12})[0].code,'NONPOSITIVE_VALUE');
 assert.equal(valuationIssues({...ready,value:null,modelValue:12})[0].code,'NO_USABLE_VALUATION');
});
test('unsupported classification identified', () => assert.equal(valuationIssues({...ready,industry:null,value:null})[0].code,'UNSUPPORTED_MODEL'));
test('multiple blockers survive serialization', () => {
 const x=valuationIssues({...ready,grade:'D',price:Infinity,value:null,specialKind:'pipeline',special:{ok:false,missing:['peak sales']}});
 assert.equal(x.length,3);assert.deepEqual(JSON.parse(JSON.stringify(x)),x);
});
test('missing cash-flow inputs replace derivative DCF validation errors with one clear review reason', () => {
 const issues=valuationIssues({...ready,value:null,missingDcfInputs:['sales-to-capital'],modelErrors:['Sales-to-capital ratios must be positive and finite.','Model did not produce a finite equity value.']});
 assert.deepEqual(issues.map(x=>x.code),['MODEL_INPUTS_REQUIRED']);
 assert.match(issues[0].message,/sales-to-capital/);
});
test('independent model blockers remain visible when a cash-flow input is missing', () => {
 const issues=valuationIssues({...ready,value:null,missingDcfInputs:['sales-to-capital'],modelErrors:['Sales-to-capital ratios must be positive and finite.','Funding commitments require review.']});
 assert.deepEqual(issues.map(x=>x.code),['INVALID_MODEL_INPUT','MODEL_INPUTS_REQUIRED']);
 assert.match(issues[0].message,/Funding commitments/);
});
test('scanner assumption summary lists the forecast drivers', () => {
 assert.equal(formatValuationAssumptions({growthPct:8.2,marginNowPct:6,marginTargetPct:12,salesToCapital:0.5,salesToCapitalTarget:0.8,forecastYears:10,waccPct:9.4,stableGrowthPct:2.5}), 'growth 8.2%; operating margin 6.0% → 12.0%; sales-to-capital 0.50× → 0.80×; 10-year forecast; required return 9.4%; long-run growth 2.5%');
});
