import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runDcf,dcfDefaults} from '../src/lib/valuation-engine';
import {runSpecial,emptySpecialForm,excessReturnValue,twoStageValue,productValue} from '../src/lib/special-models';
const base={price:20,revenueB:100,sharesB:10,cashB:20,debtB:30,years:5,growthPct:0,exitMultiple:2};
const form={...dcfDefaults,riskFreePct:'4',erpPct:'5',beta:'1',taxPct:'25',marginNowPct:'20',marginTargetPct:'20',salesToCapital:'2',stableGrowthPct:'0',stableRocPct:'10',minCashPctRevenue:'0'};
const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-8*Math.max(1,Math.abs(b)),`${a} != ${b}`);
test('invalid optional assumptions never become defaults or clamped fair values',()=>{
  const cases=[{salesToCapitalTarget:'garbage'},{yearsToTargetMargin:'7'},{yearsToTargetMargin:'1.5'},{minCashPctRevenue:'-1'},{equityFundingPct:'150'},{maintenanceCapexRatio:'0.5'},{maintenanceCapexRatio:'4'},{economicLifeYears:'bad'},{terminalMultipleWeightPct:'101'},{terminalExitEbitda:'-2'},{erpPct:'-1'},{preTaxDebtPct:'-1'}];
  for(const c of cases){const r=runDcf(base,{...form,...c});assert.ok(r.validationErrors.length,JSON.stringify(c));assert.ok(Number.isNaN(r.perShare));}
});
test('unsupported asset adjustments and unreconciled debt fail closed',()=>{
  for(const r of [runDcf(base,{...form,economicLifeYears:'4'}),runDcf(base,{...form,maintenanceCapexRatio:'1.2'}),runDcf(base,{...form,terminalMultipleWeightPct:'100'}),runDcf({...base,nonRecourseDebtB:31},form)])assert.ok(Number.isNaN(r.perShare));
  assert.ok(Number.isFinite(runDcf({...base,depreciationPctRevenue:0},{...form,terminalMultipleWeightPct:'100'}).perShare));
});
test('cash-flow units scale consistently and per-share value is invariant',()=>{
  const a=runDcf(base,form),k=1000;
  const b=runDcf({...base,revenueB:base.revenueB*k,cashB:base.cashB*k,debtB:base.debtB*k,sharesB:base.sharesB*k},form);
  near(a.perShare,b.perShare);near(a.operatingValue*k,b.operatingValue);
});
test('continuing perpetual losses require a separate recovery model',()=>{
  const r=runDcf(base,{...form,marginNowPct:'-10',marginTargetPct:'-10'});assert.ok(Number.isNaN(r.perShare));assert.match(r.validationErrors.join(' '),/positive sustainable/);
});
const context={fin:null,sharesB:1,cashB:0,debtB:0,price:100,costEquityPct:10,stableGrowthPct:2,taxPct:25};
const equity=()=>({...emptySpecialForm(),equity:{bookPerShare:'100',roeNowPct:'12',roeLongPct:'12',years:'5',payoutPct:'50',costEquityPct:'10',stableGrowthPct:'2',dpsNow:'3'}});
test('bank missing payout or invalid terminal growth cannot be silently substituted',()=>{
  for(const c of [{payoutPct:''},{payoutPct:'150'},{stableGrowthPct:''},{stableGrowthPct:'11'},{years:'2.5'}]){const f=equity();Object.assign(f.equity,c);assert.equal(runSpecial('equity',f,context).ok,false);}
});
test('bank headline uses residual income alone; payout cross-check has zero weight',()=>{
  const r=runSpecial('equity',equity(),context);assert.equal(r.ok,true);
  near(r.base,excessReturnValue({bv0:100,roeNow:.12,roeLong:.12,years:5,payout:.5,ke:.1,g:.02}).value);
  assert.equal(r.methods[1].weight,0);
});
test('REIT headline is AFFO with explicit growth; dividend cross-check cannot move it',()=>{
  const f=emptySpecialForm();f.reit={affoPerShare:'5',growthPct:'2',stableGrowthPct:'2',years:'5',costEquityPct:'10',dpsNow:'1'};
  const r=runSpecial('reit',f,context);assert.equal(r.ok,true);near(r.base,5*1.02/(.1-.02));assert.equal(r.methods[1].weight,0);
  f.reit.growthPct='';assert.equal(runSpecial('reit',f,context).ok,false);
});

test('unbounded or invalid specialist inputs return missing value without unbounded loops',()=>{
  assert.ok(Number.isNaN(productValue({peakB:1,prob:.5,launch:Infinity,margin:.3,atPeak:5,k:.1,tax:.25})));
  assert.ok(Number.isNaN(productValue({peakB:1,prob:.5,launch:2,margin:1.5,atPeak:5,k:.1,tax:.25})));
  assert.ok(Number.isNaN(twoStageValue({cf0:1,g1:.02,g:.02,years:Infinity,k:.1}).value));
  assert.ok(Number.isNaN(excessReturnValue({bv0:100,roeNow:.1,roeLong:.1,years:Infinity,payout:.5,ke:.1,g:.02}).value));
});
