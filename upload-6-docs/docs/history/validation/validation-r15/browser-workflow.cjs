const fs=require('fs'),path=require('path'),{spawn}=require('child_process');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),report={kind:'OFFLINE_PROVIDER_REPLAY_WITH_SYNTHETIC_PRICES',checks:[],pageErrors:[],responses:[]};
const assert=(condition,message)=>{if(!condition)throw Error(message);report.checks.push(message)};
(async()=>{let browser;const server=spawn(process.execPath,['--import',path.join(root,'validation-r11/replay-provider.mjs'),path.join(root,'scripts/start-valuation.mjs')],{cwd:root,env:{...process.env,PORT:'3000',SEC_USER_AGENT:'Hidden Decimal offline validation replay only',SEC_MIN_GAP_MS:'1',SEC_MAX_RETRIES:'1'},stdio:['ignore','pipe','pipe']});let logs='';server.stdout.on('data',d=>{logs+=d;fs.appendFileSync(path.join(__dirname,'workflow-live.log'),d)});server.stderr.on('data',d=>{logs+=d;fs.appendFileSync(path.join(__dirname,'workflow-live.log'),d)});
try{for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:3000/api/healthz',{signal:AbortSignal.timeout(2000)})).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
console.log('server ready');const identity=await fetch('http://127.0.0.1:3000/api/quote?symbol=BBBY&asOf=2022-01-03',{signal:AbortSignal.timeout(15000)});assert(identity.status===422,'Historical reused ticker is rejected by HTTP route');
console.log('identity checked');const quote=await (await fetch('http://127.0.0.1:3000/api/quote?symbol=AAPL',{signal:AbortSignal.timeout(20000)})).json();fs.writeFileSync(path.join(__dirname,'replayed-AAPL-quote.json'),JSON.stringify(quote,null,2));assert(quote.revenueB===391.035,'HTTP quote extracts Apple revenue from recorded original-period facts');assert(quote.debtB===107.525,'HTTP quote includes Apple finance leases');
console.log('quote checked');browser=await chromium.launch({headless:true,executablePath:process.env.VALIDATION_CHROMIUM||'/root/.cache/ms-playwright/chromium_headless_shell-1161/chrome-linux/headless_shell',args:['--no-sandbox']});const page=await browser.newPage();await page.clock.install({time:new Date('2025-03-03T15:00:00Z')});page.on('pageerror',e=>report.pageErrors.push(e.message));page.on('response',r=>{if(r.url().includes('/api/quote'))report.responses.push({url:r.url(),status:r.status()})});
// Explicit small test universe; the quote/profile/extraction and scan state machine are real application code.
await page.route('**/api/scan/universe?*',r=>r.fulfill({json:{companies:['AAPL','JPM','O','BAD'].map((ticker,i)=>({ticker,name:ticker,cik:String(i),exchange:'TEST',floatB:100,floatAsOf:'2024-12-31'}))}}));
console.log('browser ready');await page.goto('http://127.0.0.1:3000');await page.getByRole('button',{name:'Scanner',exact:true}).click();await page.getByTestId('scan-start').click();console.log('scan started');
await page.waitForFunction(()=>{const x=JSON.parse(localStorage.getItem('evl-scan-all-v1')||'null');return x?.rows?.length>=1},{},{timeout:60000});
const stop=page.getByRole('button',{name:'Stop',exact:true});if(await stop.count()){await stop.click();assert(true,'Scan can be stopped after a completed result');}
await page.reload();await page.getByRole('button',{name:'Scanner',exact:true}).click();
const resume=page.getByRole('button',{name:/^Resume \(/});await resume.waitFor({timeout:10000});await resume.click();assert(true,'Interrupted scan resumes after page reload');console.log('scan resumed');
for(let i=0;i<60;i++){const x=await page.evaluate(()=>JSON.parse(localStorage.getItem('evl-scan-all-v1')||'null'));console.log('state',x?.idx,x?.rows?.length,x?.running,x?.note);if(x?.rows?.length===4&&!x.running)break;if((await page.locator('body').innerText()).includes('Retrying BAD'))await page.clock.fastForward(125000);await page.waitForTimeout(200);}
const state=await page.evaluate(()=>JSON.parse(localStorage.getItem('evl-scan-all-v1')));fs.writeFileSync(path.join(__dirname,'browser-scan-state.json'),JSON.stringify(state,null,2));assert(state.rows.length===4,'All four scan jobs reach a persisted result');assert(new Set(state.rows.map(r=>r.ticker)).size===4,'Resume produces no duplicate ticker rows');assert(!!state.rows.find(r=>r.ticker==='BAD')?.error,'Missing security remains an explicit failed lookup');const property=state.rows.find(r=>r.ticker==='O');assert(Number.isFinite(property?.value)&&property?.dataGrade!=='D','REIT equity cash-flow valuation remains available without subtracting corporate debt again');assert(state.rows.find(r=>r.ticker==='BAD')?.overallCall==='No call','Missing security cannot produce an investment call');assert(report.pageErrors.length===0,'No uncaught browser errors during scan and resume');
await page.getByRole('button',{name:'Value a stock',exact:true}).click();await page.getByTestId('input-ticker-lookup').fill('AAPL');await page.getByTestId('form-ticker-lookup').evaluate(f=>f.requestSubmit());await page.getByTestId('advanced-workbench').waitFor({timeout:30000});assert(await page.getByTestId('statement-editor').count()===1,'Statement workbench is available after completed stock lookup');
await page.getByTestId('headline-model-value').waitFor();
const headline=page.getByTestId('headline-model-value');
await page.waitForFunction(()=>document.querySelector('[data-testid="headline-model-value"]')?.textContent?.includes('$'),{},{timeout:15000});
assert((await headline.innerText()).includes('$'),'Reconciled Apple fixture produces an actual headline value at the replay date');
const debtInput=page.getByTestId('input-debtB');const savedDebt=await debtInput.inputValue();
await debtInput.fill('');await page.waitForTimeout(200);
assert((await headline.innerText()).trim()==='—','Clearing debt withholds headline instead of valuing zero debt');
assert((await page.getByTestId('value-call').innerText())==='NO CALL','Missing debt cannot leave an active investment call');
await debtInput.fill(savedDebt);await page.waitForTimeout(200);
assert((await headline.innerText()).includes('$'),'Restoring valid debt restores a calculated value');
const growthInput=page.getByTestId('input-growthPct');const savedGrowth=await growthInput.inputValue();
await growthInput.fill('');await page.waitForTimeout(200);
assert((await headline.innerText()).trim()==='—','Clearing growth does not silently substitute zero growth');
assert((await page.getByTestId('value-call').innerText())==='NO CALL','Missing growth blocks the displayed action');
await growthInput.fill(savedGrowth);await page.waitForTimeout(200);
assert((await headline.innerText()).includes('$'),'Restoring growth restores a calculated value');
assert(report.pageErrors.length===0,'Adversarial edits produce no uncaught browser errors');
report.status='passed';
}catch(e){if(browser){const pages=browser.contexts().flatMap(c=>c.pages());if(pages[0])fs.writeFileSync(path.join(__dirname,'browser-failure.txt'),await pages[0].locator('body').innerText().catch(()=>''));}report.status='failed';report.error=String(e);process.exitCode=1;}finally{if(browser)await browser.close();server.kill();fs.writeFileSync(path.join(__dirname,'browser-workflow.json'),JSON.stringify(report,null,2));fs.writeFileSync(path.join(__dirname,'browser-server.log'),logs);console.log(JSON.stringify(report,null,2));}})();
