"""Independent Decimal closed-form references; imports no application code."""
from decimal import Decimal as D, getcontext
from random import Random
from pathlib import Path
import json
getcontext().prec=40
rng=Random(150021)
def sample(a,b):return D(str(round(rng.uniform(a,b),6)))
def plain(x):
 if isinstance(x,D):return float(x)
 if isinstance(x,dict):return {k:plain(v) for k,v in x.items()}
 if isinstance(x,list):return [plain(v) for v in x]
 return x
out={'seed':150021,'purpose':'Analytical software references, not financial observations','dcf':[],'equity':[],'reit':[]}
for i in range(250):
 revenue=sample(1,1000);shares=sample(.1,30);price=sample(5,300);cash=sample(0,100);debt=sample(0,200);claims=sample(-25,25)
 rf=sample(.025,.06);erp=sample(.035,.07);tax=sample(.1,.35);kd=sample(.035,.09);g=sample(-.02,.025);margin=sample(.15,.45);s2c=sample(1,4)
 wE=price*shares/(price*shares+debt);k=(rf+erp)*wE+kd*(1-tax)*(1-wE)
 roc=s2c*margin*(1-tax)*(1+g)
 fcff1=revenue*(1+g)*margin*(1-tax)-revenue*max(D(0),g)/s2c
 ev=fcff1/(k-g);equity=ev+cash-debt-claims
 # R16 mid-year convention: every flow (explicit and perpetual) arrives half a year earlier, so with one flat rate the
 # whole operating value is multiplied by (1+k)^0.5. Computed from the same draws; the random sequence is unchanged.
 evMid=ev*(1+k).sqrt();equityMid=evMid+cash-debt-claims
 out['dcf'].append({'base':{'price':price,'revenueB':revenue,'sharesB':shares,'cashB':cash,'debtB':debt,'otherClaimsB':claims,'years':rng.randint(1,30),'growthPct':g*100,'exitMultiple':2},'form':{'riskFreePct':str(rf*100),'erpPct':str(erp*100),'beta':'1','preTaxDebtPct':str(kd*100),'taxPct':str(tax*100),'marginNowPct':str(margin*100),'marginTargetPct':str(margin*100),'salesToCapital':str(s2c),'stableGrowthPct':str(g*100),'stableRocPct':str(roc*100),'minCashPctRevenue':'0'},'reference':{'wacc':k,'operatingValue':ev,'equityValue':equity,'perShare':equity/shares},'referenceMid':{'wacc':k,'operatingValue':evMid,'equityValue':equityMid,'perShare':equityMid/shares}})
 book=sample(1,200);roe=sample(.12,.22);ke=sample(.06,.11);growth=sample(.001,.04)
 out['equity'].append({'inputs':{'bv0':book,'roeNow':roe,'roeLong':roe,'years':rng.randint(1,30),'payout':1-growth/roe,'ke':ke,'g':growth},'reference':book*(roe-growth)/(ke-growth)})
 cf=sample(.1,20);growth=sample(-.02,.04);rate=sample(.06,.15)
 out['reit'].append({'inputs':{'cf0':cf,'g1':growth,'g':growth,'years':rng.randint(1,30),'k':rate},'reference':cf*(1+growth)/(rate-growth)})
Path(__file__).with_name('independent-cases.json').write_text(json.dumps(plain(out),indent=2)+'\n')
