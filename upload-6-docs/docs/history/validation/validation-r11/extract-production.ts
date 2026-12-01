import {readFileSync,writeFileSync} from 'node:fs';
import {extractFundamentals} from '../artifacts/api-server/src/lib/stock-valuation/sec';
import {factsAsOf} from '../artifacts/api-server/src/lib/stock-valuation/history';
import {extractProfile} from '../artifacts/api-server/src/lib/stock-valuation/profile';
const meta=JSON.parse(readFileSync('validation-r11/sources/filings.json','utf8'));
const out=meta.map((m:any)=>{const cf=JSON.parse(readFileSync(`validation-r11/sources/${m.symbol}-facts.json`,'utf8'));const cutoff=new Date(Date.parse(m.filed)+86400000).toISOString().slice(0,10);const facts=factsAsOf(cf,cutoff);const f=extractFundamentals(facts);return {...m,valuationDate:cutoff,fundamentals:f,profile:extractProfile(facts,f.shares?.value??null)};});
writeFileSync('validation-r11/production-extraction.json',JSON.stringify(out,null,2));
for(const r of out)console.log(r.symbol,JSON.stringify({revenue:r.fundamentals.revenue,cash:r.fundamentals.cash,debt:r.fundamentals.debt,shares:r.fundamentals.shares,fcf:r.profile.freeCashFlowB,margin:r.profile.operatingMarginPct}));
