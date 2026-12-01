import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ValuationSummary, { buildSummary, type SummaryInputs } from '../src/components/valuation-summary';
import AtAGlance, { modelCall } from '../src/components/at-a-glance';
import ValueCard from '../src/components/value-card';
import MoatScorePanel from '../src/components/moat-score-panel';
import { runDcf, sumOfParts, dcfDefaults } from '../src/lib/valuation-engine';
const input: SummaryInputs = {
 price:343.65, dcf:{perShare:210,baseCaseValue:215.72,low:140,high:277,terminalShare:.9,impliedExitMultiple:3.6,evToFcf:138.5,stableRocPct:19.3,reliability:{score:.8,level:'High',checks:[]},runwayYears:null,capitalRaisedB:0,dilutionPct:0,breakevenYear:1,horizon:7},
 safety:{earningsGrowthValue:335,earningsBookCeiling:79,marginOfSafety:.33,priceToBook:10.19},
 revenueMultipleBase:552,revenueMultipleWeighted:577.13,revenueMultipleBear:400,revenueMultipleBull:800,priceImpliedGrowthPct:7.8,startingGrowthPct:16.1,exitMultiple:9.2,currentEvRevenue:9.2,
 company:{cls:'growth',label:'Growth',framework:'DCF',reasons:[],auto:true,confidence:'High',archetype:'software',archetypeLabel:'Software',support:'full',method:'DCF',cautions:[],drivers:[],tags:[]},
 dataQuality:{grade:'A',label:'Filings',mode:'Full valuation',checks:[]},marketMultipleWeighted:577.13,peerEvRevenue:null,sotp:{perShare:169.65,reconciled:true,count:3},impliedMargin:null,targetMarginPct:31.5,provenance:{loaded:true,symbol:'GOOG'}
};
test('GOOG: decision weights reconcile to displayed base; diagnostics cannot change it',()=>{
 const s=buildSummary(input); assert.equal(s.base,215.72);assert.equal(s.bull,277);assert.equal(s.conservative,140);
 assert.ok(Math.abs(s.methods.reduce((a,m)=>a+(m.weight>0?m.value*m.weight:0),0)-s.base)<1e-10);
 assert.equal(s.methods.find(m=>m.label.startsWith('Sum'))!.weight,0);
 const changed=buildSummary({...input,revenueMultipleWeighted:10000,sotp:{perShare:1000,reconciled:true,count:3}});
 assert.equal(changed.base,s.base);assert.equal(changed.bull,s.bull);
 assert.ok(s.methods.every(m=>!m.note.includes('0% to 0%')));
});
test('GOOG: decision card and recommendation share thresholds',()=>{
 const s=buildSummary(input);const c=modelCall(input);
 assert.equal(c.buyBelow,s.buyBelow);assert.equal(c.sellAbove,s.bull);
 const html=renderToStaticMarkup(createElement(ValueCard,{symbol:'GOOG',name:'Alphabet',asOf:null,industry:'growth',value:s.base,price:input.price,call:c,inputs:[],warnings:[],trust:'na'}));
 assert.ok(html.includes('$144.53'));assert.ok(html.includes('$277.00'));assert.ok(!html.includes('$151.00'));
});
test('one-page valuation card shows the decision, its reason and the workings without a toggle',()=>{
 const c=modelCall(input);
 const html=renderToStaticMarkup(createElement(ValueCard,{symbol:'GOOG',name:'Alphabet',asOf:null,industry:'growth',value:215.72,price:input.price,call:c,inputs:[{label:'Revenue',value:'403'}],warnings:[],trust:'na'}));
 assert.ok(html.includes('GOOG'));
 assert.ok(html.includes('Model value'));
 assert.ok(html.includes('Buy below'));
 assert.ok(html.includes('Strong-case value'));
 assert.ok(html.includes('Formula'));
 assert.ok(html.includes('Revenue'));
 assert.ok(c.why.length>0 && html.includes('value-call-why'));
 assert.ok(!html.includes('toggle-workings'),'no button to open the full view');
});
test('evidence-only moat proxy is not presented as a moat rating',()=>{
 const html=renderToStaticMarkup(createElement(MoatScorePanel,{
  exitMultiple:9,currentMultiple:9,
  evidence:{source:'filings',incrementalRocPct:30,roicHistoryAvgPct:30,waccPct:9,operatingMarginPct:32,marginStabilityPts:2.6,grossMarginPct:57,rdIntensityPct:15,years:5}
 }));
 assert.ok(html.includes('Financial evidence'));
 assert.ok(html.includes('Filing proxies only · not a moat rating'));
 assert.ok(!html.includes('Wide moat'));
 assert.ok(!html.includes('moat-multiple-check'));
});
const base={price:343.65,revenueB:403,sharesB:12.31,cashB:100,debtB:48.5,years:7,growthPct:16.1,exitMultiple:9.2};
const form={...dcfDefaults,riskFreePct:'5.19',erpPct:'4.23',beta:'1.12',taxPct:'15.7',salesToCapital:'0.65',stableRocPct:'19.3'};
const seg=[{key:'one',name:'one',revenueB:403,growthPct:16.1,marginNowPct:32,marginTargetPct:31.5}];
test('corporate overhead has no threshold discontinuity and is linear in cost',()=>{
 const a=sumOfParts(base,form,{},seg,-.049),b=sumOfParts(base,form,{},seg,-.051);
 assert.ok(Math.abs(b.corporateValueB/a.corporateValueB-.051/.049)<1e-10);
 assert.ok(Math.abs(b.corporateValueB-a.corporateValueB)<1);
 assert.equal(sumOfParts(base,form,{},seg,0).corporateValueB,0);
 assert.ok(Math.abs(sumOfParts(base,form,{},seg,-1.2).corporateValueB/ sumOfParts(base,form,{},seg,-.6).corporateValueB-2)<1e-10);
});
test('overhead equals discounted cost cash flows, with no second reinvestment charge',()=>{
 const s=sumOfParts(base,form,{},seg,-.6);const r=runDcf(base,form,{});
 const rs=runDcf(base,{...form,marginNowPct:'32',marginTargetPct:'31.5'},{});
 const half=r.midYear?0.5:0;
 const explicit=rs.rows.reduce((a,row)=>a+row.revenue*(-.006)/(1+r.wacc)**(row.year-half),0);
 const terminal=rs.revN*(1+r.gs)*(-.006)/(r.stableWacc-r.gs)*(r.midYear?Math.sqrt(1+r.stableWacc):1)/(1+r.wacc)**r.N;
 assert.ok(Math.abs(s.corporateValueB-explicit-terminal)<1e-8);
 assert.ok(Math.abs(s.operatingValueB-s.rows.reduce((a,row)=>a+row.operatingValueB,0)-s.corporateValueB)<1e-8);
});
test('GOOG under the version 5 rule: above the bull case but not 1.5x it is Hold (expensive), and the default buy level is $172.58', () => {
 const c = modelCall(input);
 assert.equal(c.action, 'Hold');
 assert.match(c.lean ?? '', /^expensive/);
 const s = buildSummary({ ...input, safety: null });
 assert.equal(s.buyBelow.toFixed(2), '172.58');
});

test('one page states the call once: the plain-terms and summary sections do not repeat it',()=>{
 const c=modelCall(input);
 const glance=renderToStaticMarkup(createElement(AtAGlance,{...input,decision:{...c,changed:null},hideCall:true}));
 assert.ok(!glance.includes('glance-call'));
 assert.ok(glance.includes('glance-title'),'the plain-terms explanation is still there');
 const shown=renderToStaticMarkup(createElement(AtAGlance,{...input,decision:{...c,changed:null}}));
 assert.ok(shown.includes('glance-call'),'other uses keep the call block');
 const sum=renderToStaticMarkup(createElement(ValuationSummary,{...input,decision:c,hideVerdict:true}));
 assert.ok(!sum.includes('summary-verdict') && !sum.includes('summary-decision-why'));
 assert.ok(sum.includes('sum-conf'),'confidence detail is still there');
});
