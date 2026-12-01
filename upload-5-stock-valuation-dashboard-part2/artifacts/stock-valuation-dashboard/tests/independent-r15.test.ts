import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runDcf,dcfDefaults} from '../src/lib/valuation-engine';
import {excessReturnValue,twoStageValue} from '../src/lib/special-models';
const cases=JSON.parse(readFileSync('tests/fixtures/independent-cases.json','utf8'));
const near=(a:number,b:number,label:string)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)),`${label}: ${a} != ${b}`);
test('250 DCF cases match independent high-precision growing-perpetuity equity bridges (end-of-year timing)',()=>{
 for(const [i,c] of cases.dcf.entries()){
  const r=runDcf(c.base,{...dcfDefaults,...c.form,discounting:'end-year'});assert.deepEqual(r.validationErrors,[]);
  for(const key of ['wacc','operatingValue','equityValue','perShare'] as const)near(r[key],c.reference[key],`DCF ${i} ${key}`);
  for(const row of r.rows)near(row.fcff,row.nopat-row.reinvestment,`DCF ${i} annual FCFF`);
 }
});
test('R16: the same 250 DCF cases under the mid-year convention equal the end-of-year value times (1+WACC)^0.5',()=>{
 for(const [i,c] of cases.dcf.entries()){
  const r=runDcf(c.base,{...dcfDefaults,...c.form});assert.deepEqual(r.validationErrors,[]);assert.equal(r.midYear,true);
  for(const key of ['wacc','operatingValue','equityValue','perShare'] as const)near(r[key],c.referenceMid[key],`DCF mid-year ${i} ${key}`);
 }
});
test('250 residual-income cases match independent price/book closed forms',()=>{
 for(const [i,c] of cases.equity.entries())near(excessReturnValue(c.inputs).value,c.reference,`RI ${i}`);
});
test('250 AFFO cases match independent perpetuities across forecast horizons',()=>{
 for(const [i,c] of cases.reit.entries())near(twoStageValue(c.inputs).value,c.reference,`AFFO ${i}`);
});
