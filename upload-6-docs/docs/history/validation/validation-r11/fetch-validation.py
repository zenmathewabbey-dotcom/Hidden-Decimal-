import urllib.request,json,hashlib,time
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
root=Path(__file__).parent/'sources'
companies={'AAPL':'320193','NKE':'320187','JPM':'19617','O':'726728','XOM':'34088','BBBY':'886158','SIVB':'719739'}
def fetch(item):
 symbol,cik=item;url=f'https://data.sec.gov/api/xbrl/companyfacts/CIK{int(cik):010}.json'
 try:
  with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'HiddenDecimal validation research'}),timeout=30) as r:b=r.read()
  (root/f'{symbol}-facts.json').write_bytes(b)
  return {'symbol':symbol,'cik':cik,'url':url,'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest(),'status':'retrieved'}
 except Exception as e:return {'symbol':symbol,'url':url,'status':'failed','error':str(e)}
with ThreadPoolExecutor(max_workers=2) as ex: rows=list(ex.map(fetch,companies.items()))
(root/'retrieval.json').write_text(json.dumps(rows,indent=2));print(json.dumps(rows,indent=2))
