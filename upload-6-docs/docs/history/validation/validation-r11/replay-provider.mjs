// Test-only outbound provider replay. No external requests are allowed.
import fs from 'node:fs';
const root=new URL('./sources/',import.meta.url);
const meta=JSON.parse(fs.readFileSync(new URL('filings.json',root),'utf8'));
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json'}});
const kept={};
for(const m of meta){const cf=JSON.parse(fs.readFileSync(new URL(`${m.symbol}-facts.json`,root),'utf8'));for(const tax of Object.values(cf.facts))for(const concept of Object.values(tax))for(const u of Object.keys(concept.units??{}))concept.units[u]=concept.units[u].filter(x=>x.filed<=m.filed);kept[m.symbol]=cf;}
globalThis.fetch=async(input)=>{
 const url=String(input instanceof Request?input.url:input);const u=new URL(url);
 if(u.pathname==='/files/company_tickers.json')return json(Object.fromEntries(meta.map((m,i)=>[i,{cik_str:m.cik,ticker:m.symbol,title:kept[m.symbol].entityName}])));
 const cik=u.pathname.match(/CIK(\d+)\.json/);const m=cik?meta.find(m=>m.cik===Number(cik[1])):null;
 if(m&&u.pathname.includes('companyfacts'))return json(kept[m.symbol]);
 if(m&&u.pathname.includes('submissions')){
  const sub=JSON.parse(fs.readFileSync(new URL(`${m.symbol}-submissions.json`,root),'utf8'));
  return json({...sub,filings:{recent:{form:['10-K'],filingDate:[m.filed],accessionNumber:[m.accession],primaryDocument:[m.url.split('/').at(-1)]},files:[]}});
 }
 const filing=meta.find(m=>url===m.url);if(filing)return new Response(fs.readFileSync(new URL(`${filing.symbol}-filing.htm`,root)),{headers:{'content-type':'text/html'}});
 if(u.pathname.includes('/finance/chart/')){const s=decodeURIComponent(u.pathname.split('/').at(-1));if(!kept[s]&&s!=='SPY')return json({error:'Missing security fixture'},404);
  // Price path is synthetic and used ONLY to exercise browser/HTTP flow, never performance claims.
  const timestamp=[Date.parse('2025-02-27T21:00:00Z')/1000,Date.parse('2025-02-28T21:00:00Z')/1000];return json({chart:{result:[{meta:{regularMarketPrice:100,currency:'USD',regularMarketTime:timestamp[1],longName:kept[s]?.entityName??'Benchmark fixture'},timestamp,indicators:{quote:[{close:[99,100]}],adjclose:[{adjclose:[99,100]}]}}]}});
 }
 return json({error:'Not recorded in validation fixture',url},404);
};
