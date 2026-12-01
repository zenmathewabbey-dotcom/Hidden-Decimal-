import {test} from 'node:test';
import assert from 'node:assert/strict';
import {extractFundamentals,secJson,secText,unverifiedListedShareBasis,type CompanyFacts} from '../src/lib/stock-valuation/sec';
import {extractProfile} from '../src/lib/stock-valuation/profile';
const cf=(values:Record<string,number>,form='10-Q',end='2026-06-30'):CompanyFacts=>({cik:1,entityName:'Test',facts:{'us-gaap':Object.fromEntries(Object.entries(values).map(([k,val])=>[k,{units:{[k.includes('Shares')?'shares':'USD']:[{val,end,form,filed:'2026-08-01',accn:'test'}]}}]))}});
test('total long-term debt does not add overlapping current aggregates; separate short-term borrowings still count',()=>{
  for(const current of [{DebtCurrent:20},{LongTermDebtCurrent:20},{LongTermDebtCurrent:20,LongTermDebtNoncurrent:80}]){
    const f=extractFundamentals(cf({CashAndCashEquivalentsAtCarryingValue:50,LongTermDebt:100,...current,ShortTermBorrowings:7}));
    assert.equal(f.debt?.value,107);
  }
});
test('a zero current maturity is not replaced by a broader current-debt aggregate',()=>{
  const f=extractFundamentals(cf({CashAndCashEquivalentsAtCarryingValue:50,LongTermDebtNoncurrent:100,LongTermDebtCurrent:0,DebtCurrent:7,ShortTermBorrowings:7}));
  assert.equal(f.debt?.value,107);
});
test('foreign reporting forms withhold unverified listed-share counts',()=>{
  for(const form of ['20-F','40-F','20-F/A']){
    const data=cf({CashAndCashEquivalentsAtCarryingValue:50,CommonStockSharesOutstanding:130},form);
    assert.equal(unverifiedListedShareBasis(data),true);assert.equal(extractFundamentals(data).shares,null);
    assert.match(extractFundamentals(data).warnings.join(' '),/Listed share basis unverified/);
  }
  assert.equal(unverifiedListedShareBasis(cf({Assets:1})),false);
});
test('Alphabet future filing requires reconciliation even when the investment tag disappears',()=>{
  const data=cf({Assets:1e12},'10-Q','2026-09-30');data.cik=1652044;
  const p=extractProfile(data,12e9);
  assert.equal(p.equityInvestmentsB,null);assert.match(p.notes.join(' '),/Common-equity fair value is withheld/);
});
test('Alphabet June verification cannot bless an older investment balance',()=>{
  const data=cf({Assets:1e12,OtherLongTermInvestments:131.461e9});data.cik=1652044;
  data.facts['us-gaap'].OtherLongTermInvestments.units.USD[0].end='2026-03-31';
  assert.equal(extractProfile(data,12e9).equityInvestmentsB,null);
});
test('expired JSON and text caches reject repeated refresh failures and recover on fresh fetch',async()=>{
  const original=globalThis.fetch;const oldAgent=process.env.SEC_USER_AGENT;process.env.SEC_USER_AGENT="Regression Test tests@example.com";let fail=false;let calls=0;
  globalThis.fetch=(async(url:any)=>{calls++;if(fail)return new Response('unavailable',{status:404});return new Response(String(url).endsWith('json')?'{"generation":2}':'fresh');}) as typeof fetch;
  try{
    for(const [url,load] of [['https://test.invalid/r13-json',secJson],['https://test.invalid/r13-text',(url:string,ttl:number)=>secText(url,'text/html',ttl)]] as const){
      fail=false;await load(url,1);await new Promise(r=>setTimeout(r,5));fail=true;
      await assert.rejects(load(url,1),/cache expired/);
      const before=calls;await assert.rejects(load(url,1),/cache expired/);assert.ok(calls>before);
      fail=false;assert.ok(await load(url,1));
    }
  }finally{globalThis.fetch=original;if(oldAgent===undefined)delete process.env.SEC_USER_AGENT;else process.env.SEC_USER_AGENT=oldAgent;}
});
