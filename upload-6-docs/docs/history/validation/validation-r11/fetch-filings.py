import urllib.request,json,hashlib
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
root=Path(__file__).parent/'sources'
def get(url):
 with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'HiddenDecimal validation research'}),timeout=30) as r:return r.read()
def run(p):
 symbol=p.stem.split('-')[0];d=json.loads(p.read_text());cutoff='2023-03-01' if symbol in ['BBBY','SIVB'] else '2025-04-01'
 rows=d['facts']['us-gaap']['Assets']['units']['USD'];v=sorted([r for r in rows if r['filed']<=cutoff and r['form']=='10-K'],key=lambda x:(x['end'],x['filed']))[-1]
 cik=int(d['cik']);acc=v['accn'];base=f'https://www.sec.gov/Archives/edgar/data/{cik}/{acc.replace("-","")}/'
 out={'symbol':symbol,'cik':cik,'accession':acc,'filed':v['filed'],'period_end':v['end'],'cutoff':v['filed'],'url':base}
 try:
  idx=json.loads(get(base+'index.json'));candidates=[a['name'] for a in idx['directory']['item'] if a['name'].endswith('.htm') and not a['name'].startswith(('R','Filing')) and not any(t in a['name'] for t in ['exhibit','ex10','ex21','ex23','ex31','ex32','ex4'])];candidates.sort(key=lambda n:0 if n.startswith(symbol.lower()) else 1)
  # Primary document selected from submission metadata, not file size.
  sub=json.loads(get(f'https://data.sec.gov/submissions/CIK{cik:010}.json'))
  (root/f'{symbol}-submissions.json').write_text(json.dumps(sub))
  tables=[sub['filings']['recent']]
  match=None
  for f in sub['filings'].get('files',[]):
   if f['filingFrom']<=v['filed']<=f['filingTo']:tables.append(json.loads(get('https://data.sec.gov/submissions/'+f['name'])))
  for t in tables:
   if acc in t['accessionNumber']:match=t['primaryDocument'][t['accessionNumber'].index(acc)];out['accepted_at']=t.get('acceptanceDateTime',[None]*len(t['accessionNumber']))[t['accessionNumber'].index(acc)];break
  if not match: raise ValueError('Primary filing not located')
  b=get(base+match);(root/f'{symbol}-filing.htm').write_bytes(b);out.update(url=base+match,bytes=len(b),sha256=hashlib.sha256(b).hexdigest(),status='retrieved')
 except Exception as e:out.update(status='failed',error=str(e))
 return out
with ThreadPoolExecutor(max_workers=2) as ex:out=list(ex.map(run,root.glob('*-facts.json')))
(root/'filings.json').write_text(json.dumps(out,indent=2));print(json.dumps(out,indent=2))
