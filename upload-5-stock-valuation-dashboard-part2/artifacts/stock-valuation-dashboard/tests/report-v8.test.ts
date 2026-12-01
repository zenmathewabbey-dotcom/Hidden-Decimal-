import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { safetyDefaults, safetyFormFromProfile, runSafetyLens } from '../src/components/safety-lens-panel';
import { reportIntegrity } from '../src/lib/report-integrity';
import { reinvestmentSensitivity } from '../src/lib/reinvestment-sensitivity';
import { dcfDefaults, runDcf } from '../src/lib/valuation-engine';
import { buildSummary, type SummaryInputs } from '../src/components/valuation-summary';
import AtAGlance, { modelCall } from '../src/components/at-a-glance';
import ValueCard from '../src/components/value-card';
const safetyBase={price:336.91,sharesB:12.309,debtB:118.201,growthPct:16.1,riskFreePct:5.09,revenueMultiplePv:544.02,cashFlowPv:219.77};
test('missing historical EPS clears demo/prior-company data and cannot produce -31% growth',()=>{
 const prior={...safetyDefaults(0),eps3yrTenYearsAgo:'12',bookValuePerShare:'110',marginOfSafetyPct:'20'};
 const current=safetyFormFromProfile({eps3yrAvg:8.22,eps3yrAvgTenYearsAgo:null},prior.marginOfSafetyPct);
 assert.equal(current.eps3yrTenYearsAgo,'');assert.equal(current.bookValuePerShare,'');assert.equal(current.marginOfSafetyPct,'20');
 const g=runSafetyLens(safetyBase,current);assert.ok(Number.isNaN(g.histCagr));assert.equal(g.defensive.find(t=>t.label==='Earnings growth')!.pass,null);
 assert.equal(runSafetyLens(safetyBase,safetyFormFromProfile(null)).earningsGrowthValue.toString(),'NaN');
});
test('unavailable balance-sheet checks are unknown, while a real zero stays a zero',()=>{
 const missing=runSafetyLens(safetyBase,safetyFormFromProfile(null));
 assert.equal(missing.defensive.find(t=>t.label==='Debt covered by working capital')!.pass,null);
 assert.equal(missing.defensive.find(t=>t.label==='Dividend record')!.pass,null);
 const zero=runSafetyLens(safetyBase,safetyFormFromProfile({longTermDebtB:0,currentAssetsB:100,currentLiabilitiesB:50,dividendYears:0}));
 assert.equal(zero.defensive.find(t=>t.label==='Debt covered by working capital')!.pass,true);
 assert.equal(zero.defensive.find(t=>t.label==='Dividend record')!.pass,false);
});
test('report integrity detects the actual Oct16 weighted-value and threshold discrepancies',()=>{
 const s={base:219.77,conservative:134.47,bull:281.98,buyBelow:175.816,methods:[{value:214,weight:1}]};
 assert.ok(reportIntegrity(s,219.77,{action:'Hold',buyBelow:153.84,sellAbove:327}).length>=2);
 assert.deepEqual(reportIntegrity({...s,methods:[{value:219.77,weight:1}]},219.77,{action:'Hold',buyBelow:175.816,sellAbove:281.98}),[]);
});
const base={price:336.91,revenueB:445.866,sharesB:12.309,cashB:242.474,debtB:118.201,years:7,growthPct:16.1,exitMultiple:9};
const form={...dcfDefaults,riskFreePct:'5.09',erpPct:'4.23',beta:'1.12',preTaxDebtPct:'6',taxPct:'15.7',marginNowPct:'32.2',marginTargetPct:'31.5',salesToCapital:'0.65',stableRocPct:'18.7'};
test('capital-efficiency stress changes reinvestment but leaves base inputs unchanged',()=>{
 const before=JSON.stringify({base,form});const cases=reinvestmentSensitivity(base,form,{holdYears:6});const r=runDcf(base,form,{holdYears:6});
 assert.equal(cases.length,3);assert.equal(cases[1].perShare,r.perShare);
 const expected=445.866*.161/.65;assert.ok(Math.abs(cases[1].firstYearReinvestmentB-expected)<1e-8);
 assert.ok(Math.abs(cases[0].firstYearReinvestmentB-expected*2)<1e-8);
 assert.ok(Math.abs(cases[2].firstYearReinvestmentB-expected/2)<1e-8);
 assert.equal(JSON.stringify({base,form}),before);
 assert.deepEqual(reinvestmentSensitivity(base,{...form,salesToCapital:''}),[]);
});
const input:SummaryInputs={price:336.91,dcf:{perShare:214,baseCaseValue:219.77,low:134.47,high:281.98,terminalShare:.9,impliedExitMultiple:3.7,evToFcf:135.7,stableRocPct:18.7,reliability:{score:.8,level:'High',checks:[]},runwayYears:null,capitalRaisedB:0,dilutionPct:0,breakevenYear:1,horizon:7},safety:{earningsGrowthValue:335,earningsBookCeiling:79,marginOfSafety:.2,priceToBook:9.99},revenueMultipleBase:544.02,revenueMultipleWeighted:570.19,revenueMultipleBear:311.11,revenueMultipleBull:881.59,priceImpliedGrowthPct:7.8,startingGrowthPct:16.1,exitMultiple:9,currentEvRevenue:9,company:{cls:'growth',label:'Growth',framework:'DCF',reasons:[],auto:true,confidence:'High',archetype:'software',archetypeLabel:'Software',support:'full',method:'DCF',cautions:[],drivers:[],tags:[]},dataQuality:{grade:'A',label:'Filings',mode:'Full valuation',checks:[]},marketMultipleWeighted:570.19,peerEvRevenue:null,sotp:null,impliedMargin:null,targetMarginPct:31.5,provenance:{loaded:true,symbol:'GOOG'}};
test('Oct16 GOOG report surfaces share the DCF range and one buy threshold',()=>{
 const s=buildSummary(input),c=modelCall(input);assert.deepEqual(reportIntegrity(s,s.base,c),[]);
 assert.equal(s.base,219.77);assert.equal(s.bull,281.98);assert.equal(s.conservative,134.47);assert.equal(c.action,'Hold');
  assert.equal(s.methods.find((m)=>m.label==='Weighted market-multiple cross-check')?.value,570.19);
  assert.ok(s.explain.some((line)=>line.includes('weighted market-multiple cross-check')&&line.includes('single base-case exit-multiple comparison')));
 const html=renderToStaticMarkup(createElement(AtAGlance,input));
 assert.ok(html.includes('Upper scenario'));assert.ok(!html.includes('Sell above'));assert.ok(html.includes('$282'));assert.ok(!html.includes('$327'));
 const card=renderToStaticMarkup(createElement(ValueCard,{symbol:'GOOG',name:'Alphabet',asOf:null,industry:'growth',value:s.base,price:input.price,call:c,inputs:[],warnings:[],trust:'na',showWorkings:true,onToggleWorkings:()=>{}}));
 assert.ok(card.includes('$175.82'));assert.ok(!card.includes('$153.84'));assert.ok(card.includes('$219.77'));
});
