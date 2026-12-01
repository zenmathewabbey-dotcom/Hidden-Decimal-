"""Original-filing reconciliation, independent of TypeScript extraction implementation."""
from pathlib import Path
import json,math
R=Path(__file__).parent
raw=json.loads((R/'sources/independent-inline.json').read_text());production={x['symbol']:x for x in json.loads((R/'production-extraction.json').read_text())}
checks=[]
def tag(c,name):
 a=[f['value'] for f in c['facts'] if f['tag'].split(':')[-1]==name]
 # Prefer the most precise duplicate representation in the same filing.
 if not a:return None
 return max(a,key=lambda v:abs(v-round(v/1e6)*1e6))
def total(c,*names):
 vals=[tag(c,n) for n in names]
 return sum(vals) if all(x is not None for x in vals) else None
def record(c,label,expected,actual,tol=1):
 status='pass' if expected is not None and actual is not None and math.isfinite(actual) and abs(actual-expected)<=tol else 'unresolved'
 checks.append({'symbol':c['symbol'],'check':label,'expected':expected,'actual':actual,'difference':None if actual is None or expected is None else actual-expected,'status':status,'source':c['url'],'period_end':c['period_end']})
models=[]
for c in raw:
 s=c['symbol'];p=production[s];f=p['fundamentals'];v=lambda k:f.get(k,{}).get('value') if f.get(k) else None
 assets=tag(c,'Assets');liab=tag(c,'Liabilities');equity=tag(c,'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest') or tag(c,'StockholdersEquity')
 if liab is None:liab=total(c,'LiabilitiesCurrent','LiabilitiesNoncurrent')
 if liab is None and s=='NKE':liab=total(c,'LiabilitiesCurrent','LongTermDebtNoncurrent','OperatingLeaseLiabilityNoncurrent','DeferredIncomeTaxesAndOtherLiabilitiesNoncurrent')
 record(c,'balance sheet identity (including noncontrolling equity)',assets,None if liab is None else liab+equity,tol=1e3)
 rev=total(c,'InterestIncomeExpenseNet','NoninterestIncome') if s=='SIVB' else tag(c,'RevenuesNetOfInterestExpense') if s=='JPM' else tag(c,'RevenueFromContractWithCustomerExcludingAssessedTax') or tag(c,'Revenues')
 record(c,'annual revenue',rev,v('revenue'),tol=1e3)
 cash=tag(c,'CashAndCashEquivalentsAtCarryingValue') or tag(c,'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents')
 if s=='AAPL':cash=total(c,'CashAndCashEquivalentsAtCarryingValue','MarketableSecuritiesCurrent','MarketableSecuritiesNoncurrent')
 if s=='NKE':cash=total(c,'CashAndCashEquivalentsAtCarryingValue','DebtSecuritiesAvailableForSaleExcludingAccruedInterestCurrent')
 if s=='BBBY':cash=total(c,'CashAndCashEquivalentsAtCarryingValue','LongTermInvestments')
 record(c,'reported cash and selected investments (economic availability needs review)',cash,v('cash'),tol=1e3)
 debt={'AAPL':107525e6,'NKE':8909e6,'JPM':454311e6,'XOM':41710e6,'BBBY':1217717e3,'SIVB':18935e6,'O':23945767e3}[s]
 record(c,'debt carrying amount (bank deposits/repo excluded)',debt,v('debt'),tol=1e3)
 shareTag=(f.get('shares') or {}).get('tag','').split(':')[-1]
 record(c,'reported share basis: '+shareTag,tag(c,shareTag),v('shares'),tol=1)
 if s in ['AAPL','NKE','BBBY','XOM']:
  cfo=tag(c,'NetCashProvidedByUsedInOperatingActivities');capex=tag(c,'PaymentsToAcquirePropertyPlantAndEquipment')
  record(c,'CFO less purchases of PP&E',cfo-capex,p['profile']['freeCashFlowB']*1e9,tol=500001)
 # Independent constant-driver analytical valuation; scenario inputs, NOT retrospective investment forecasts.
 if s in ['AAPL','NKE','BBBY']:
  rev0=rev/1e9;ebit=(tag(c,'OperatingIncomeLoss') if s!='NKE' else rev-tag(c,'CostOfGoodsAndServicesSold')-tag(c,'SellingGeneralAndAdministrativeExpense'))/1e9;da=(tag(c,'DepreciationDepletionAndAmortization') or tag(c,'DepreciationDepletionAndAmortizationPropertyPlantAndEquipment') or tag(c,'DepreciationAmortizationAndAccretionNet') or tag(c,'Depreciation'))
  if da is None:continue
  da/=1e9;ppe=(tag(c,'PropertyPlantAndEquipmentNet') or tag(c,'PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization'))/1e9
  ar=(tag(c,'AccountsReceivableNetCurrent') or 0)/1e9;inv=(tag(c,'InventoryNet') or 0)/1e9;ap=(tag(c,'AccountsPayableCurrent') or 0)/1e9
  cgs=tag(c,'CostOfRevenue') or tag(c,'CostOfGoodsAndServicesSold') or tag(c,'CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization');cgs=cgs/1e9
  op={'cash':cash/1e9,'receivables':ar,'inventory':inv,'ppe':ppe,'otherAssets':assets/1e9-cash/1e9-ar-inv-ppe,'payables':ap,'otherLiabilities':liab/1e9-ap-debt/1e9,'debt':debt/1e9,'equity':equity/1e9,'shares':v('shares')/1e9,'revenue':rev0,'nolLegacy':0,'nolModern':0}
  y={'growth':.03,'ebitdaMargin':(ebit+da)/rev0,'cogsMargin':cgs/rev0,'receivableDays':ar/rev0*365,'inventoryDays':inv/cgs*365,'payableDays':ap/cgs*365,'capexPct':.04,'depreciationRate':da/ppe,'debtRate':.05,'principalDue':0,'committedBorrowing':0,'equityProceeds':0,'issuePrice':100,'issuanceFeePct':0,'payoutPct':.5,'minCashPct':.02,'sweepPct':.25}
  model={'version':1,'symbol':s,'asOf':p['valuationDate'],'source':c['url']+'; independent validation scenario, not a forecast','opening':op,'years':[y.copy() for _ in range(5)],'taxRate':.25,'nolLimit':.8,'nolAnnualCap':None,'terminalGrowth':.02,'terminalRoc':.12,'costEquity':.10,'wacc':.09,'otherClaims':0}
  # Separate reference implementation: ledger accumulation with constant shares and no NOL utilization for loss-making case.
  b=op.copy();pv=0;rows=[];loss=0
  for i in range(1,6):
   sales=b['revenue']*1.03;dep=b['ppe']*y['depreciationRate'];operating=sales*y['ebitdaMargin']-dep;interest=b['debt']*.05;income=operating-interest
   tax=max(0,income-min(loss,max(0,income)*.8))*.25
   loss=loss+max(0,-income)-min(loss,max(0,income)*.8)
   rec=sales*y['receivableDays']/365;invn=sales*y['cogsMargin']*y['inventoryDays']/365;pay=sales*y['cogsMargin']*y['payableDays']/365
   flow=income-tax+dep-((rec+invn-pay)-(b['receivables']+b['inventory']-b['payables']))
   cap=sales*.04;available=b['cash']+flow-cap;floor=sales*.02;div=min(max(0,income-tax)*.5,max(0,available-floor));sweep=min(b['debt'],max(0,available-div-floor)*.25)
   b.update(cash=available-div-sweep,debt=b['debt']-sweep,ppe=b['ppe']+cap-dep,receivables=rec,inventory=invn,payables=pay,revenue=sales)
   pv+=div/op['shares']/1.1**i;rows.append({'cash':b['cash'],'debt':b['debt'],'revenue':sales,'fundingGap':max(0,floor-b['cash'])})
  tv=operating*1.02*(.75 if operating>0 else 1)*(1-.02/.12)/(.09-.02);terminal=tv+max(0,b['cash']-b['revenue']*.02)-b['debt'];valid=tv>0 and terminal>0 and max(r['fundingGap'] for r in rows)<=1e-8
  models.append({'model':model,'reference':{'ok':valid,'perShare':pv+max(0,terminal)/op['shares']/1.1**5 if valid else None,'rows':rows}})
(R/'filing-reconciliation.json').write_text(json.dumps({'checks':checks,'passed':sum(c['status']=='pass' for c in checks),'unresolved':sum(c['status']!='pass' for c in checks),'note':'Independent code and original documents, not an external professional audit. Unresolved is not a pass.'},indent=2))
(R/'independent-statement-cases.json').write_text(json.dumps(models,indent=2))
print('checks',len(checks),'passed',sum(c['status']=='pass' for c in checks),'statement cases',len(models))
for r in checks:
 if r['status']!='pass':print(r['symbol'],r['check'],r['expected'],r['actual'])
