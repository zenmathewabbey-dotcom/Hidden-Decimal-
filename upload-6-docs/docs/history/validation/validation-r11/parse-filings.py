"""Independent inline-XBRL parsing of archived original filings (no production extraction code)."""
from html.parser import HTMLParser
from pathlib import Path
import json,re
ROOT=Path(__file__).parent/'sources'
class Inline(HTMLParser):
 def __init__(self):super().__init__();self.contexts={};self.records=[];self.ctx=None;self.field=None;self.fact=None
 def handle_starttag(self,t,attrs):
  a=dict(attrs);local=t.split(':')[-1]
  if local=='context':self.ctx={'id':a['id'],'dimensional':False}
  if self.ctx is not None:
   if local in ['instant','startdate','enddate']:self.field=local
   if local in ['segment','scenario']:self.ctx['dimensional']=True
  if t=='ix:nonfraction':self.fact={**a,'text':''}
 def handle_data(self,d):
  if self.ctx is not None and self.field:self.ctx[self.field]=self.ctx.get(self.field,'')+d
  if self.fact is not None:self.fact['text']+=d
 def handle_endtag(self,t):
  local=t.split(':')[-1]
  if local in ['instant','startdate','enddate']:self.field=None
  if local=='context' and self.ctx is not None:self.contexts[self.ctx['id']]=self.ctx;self.ctx=None
  if t=='ix:nonfraction' and self.fact is not None:
   f=self.fact;self.fact=None
   try:
    raw=f['text'].replace(',','').strip();value=0 if raw in ['—','–','-'] else float(raw.replace('(','').replace(')',''))
    f['value']=value*10**int(f.get('scale','0'))*(-1 if f.get('sign')=='-' or '(' in raw else 1);self.records.append(f)
   except ValueError:pass
out=[]
for meta in json.loads((ROOT/'filings.json').read_text()):
 p=Inline();p.feed((ROOT/f"{meta['symbol']}-filing.htm").read_text());end=meta['period_end'];rows=[]
 for f in p.records:
  c=p.contexts.get(f.get('contextref'),{})
  if c.get('dimensional') or (c.get('instant') or c.get('enddate'))!=end:continue
  if c.get('startdate') and not 330<=(__import__('datetime').date.fromisoformat(end)-__import__('datetime').date.fromisoformat(c['startdate'])).days<=380:continue
  rows.append({'tag':f['name'],'value':f['value'],'unit':f.get('unitref'),'context':c,'id':f.get('id')})
 out.append({**meta,'facts':rows})
(ROOT/'independent-inline.json').write_text(json.dumps(out,indent=2))
for company in out:
 print(company['symbol'],len(company['facts']))
 for tag in ['Assets','Liabilities','StockholdersEquity','StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest','RevenueFromContractWithCustomerExcludingAssessedTax','Revenues','SalesRevenueNet','CashAndCashEquivalentsAtCarryingValue','NetCashProvidedByUsedInOperatingActivities','PaymentsToAcquirePropertyPlantAndEquipment']:
  vals=sorted(set(f['value'] for f in company['facts'] if f['tag'].split(':')[-1]==tag));
  if vals:print(' ',tag,vals)
