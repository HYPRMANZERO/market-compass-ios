/** CPU-only research and paper-trade evaluation. No order API, external
 * calls or model downloads. All money inputs and summaries stay in the vault.
 * Signals use completed candles; entry is next open, exit fifth later close.
 */
export const STRATEGIES=['SMA 10/30 trend','20-session momentum'] as const;
export type Strategy=typeof STRATEGIES[number];
type Candle={date:string;open:number;close:number};
export type TradeSeries={symbol:string;source:string;currency:string;candles:Candle[];asOf:string};
export type Debt={balance:string;apr:string;minimumPayment:string};
export type TradeBudget={availableFunds:number;totalDebt:number;highestApr:number;paperAllocation:number};
export type Result={strategy:Strategy;samples:number;wins:number;historicalWinRate:number|null;lower95:number|null;meanNetReturn:number|null;worstNetReturn:number|null;signal:boolean};
export type TradeAssessment={schema:1;symbol:string;asOf:string;source:string;quoteCurrency:string;costBps:number;budget:TradeBudget;primary:'no-trade'|'paper-review';strategy:Strategy|null;holdout:Result|null;alternative:Result|null;estimatedProbability:number|null;validationBrier:number|null;priorPaperSamples:number;forwardCalibration:ForwardCalibration;reason:string};
export type ForwardCalibration={samples:number;wins:number;brier:number|null;baselineBrier:number|null;meanPredicted:number|null;observedFrequency:number|null;nextProbability:number|null;status:'insufficient'|'unreliable'|'validated'};
export type PaperTrade={forecast?:{version:1;issuedAt:string;probability:number|null}|{version:2;issuedAt:string;probability:number;origin:'historical'|'adaptive'|'experimental'};id:string;symbol:string;source:string;currency:string;strategy:Strategy;signalDate:string;eligibleEntryDate:string;allocation:number;costBps:number;state:'pending'|'closed';entryDate?:string;exitDate?:string;entry?:number;exit?:number;netReturn?:number;simulatedPnl?:number};
export type TradeResearchSummary={schema:1;symbol:string;asOf:string;strategy:Strategy|null;totalDebt:number;availableFunds:number;highestApr:number;paperAllocation:number;holdoutSamples:number;historicalWinRate:number|null;lower95:number|null;estimatedProbability:number|null;validationBrier:number|null;paperClosed:number;paperWins:number;meanPaperReturn:number|null;forwardCalibration?:ForwardCalibration;decision:'no-trade'|'paper-review'};
const invalid=()=>{throw Error('Complete and verify the market history and financial inputs before simulation.');};
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n);
const amount=(s:string)=>typeof s==='string'&&/^\d+(?:\.\d{1,2})?$/.test(s.trim())&&Number(s)<=1e9?Number(s):null;
const date=(s:unknown):s is string=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const cents=(n:number)=>Math.round(n*100)/100;
const mean=(ns:number[])=>ns.reduce((a,b)=>a+b,0)/ns.length;
const HORIZON=5,MAX_CANDLES=5000,MIN_HOLDOUT=30;
export function tradeBudget(accounts:Debt[],funds:string,confirmed:boolean,confirmedNoDebt:boolean):TradeBudget{
 if(!confirmed||!Array.isArray(accounts)||accounts.length>200||(!accounts.length&&!confirmedNoDebt))return invalid();
 const availableFunds=amount(funds);
 if(availableFunds===null)return invalid();
 const debts=accounts.map(a=>({balance:amount(a.balance),apr:amount(a.apr),minimum:amount(a.minimumPayment)}));
 if(debts.some(a=>a.balance===null||a.apr===null||a.apr>200||a.minimum===null))return invalid();
 const totalDebt=cents(debts.reduce((s,a)=>s+a.balance!,0));
 const highestApr=Math.max(0,...debts.filter(a=>a.balance!>0).map(a=>a.apr!));
 // Explicitly conservative demo budget: 5% of confirmed discretionary cash,
 // capped at R500. Zero real capital is ever committed.
 return {availableFunds,totalDebt,highestApr,paperAllocation:cents(Math.min(500,availableFunds*.05))};
}
function validate(series:TradeSeries){
 if(!series||! /^[A-Z0-9.\-]{1,24}$/.test(series.symbol)||typeof series.source!=='string'||!series.source.trim()||series.source.length>200||
 !/^[A-Z]{3}$/.test(series.currency)||!Array.isArray(series.candles)||series.candles.length<40||series.candles.length>MAX_CANDLES)return invalid();
 const c=series.candles.map(x=>({...x,date:typeof x.date==='string'&&/^\d{4}-\d{2}-\d{2}T00:00:00(?:\.000)?Z$/.test(x.date)?x.date.slice(0,10):x.date}));
 for(let i=0;i<c.length;i++){const x=c[i];if(!date(x.date)||!finite(x.open)||!finite(x.close)||x.open<=0||x.close<=0||x.open>1e9||x.close>1e9||i>0&&Date.parse(x.date)-Date.parse(c[i-1].date)!==86400000)return invalid();}
 if(typeof series.asOf!=='string'||!date(series.asOf.slice(0,10))||series.asOf.slice(0,10)!==c.at(-1)!.date)return invalid();
 return c;
}
function signal(strategy:Strategy,c:Candle[],i:number){
 if(i<29)return false;
 if(strategy===STRATEGIES[0])return mean(c.slice(i-9,i+1).map(x=>x.close))>mean(c.slice(i-29,i+1).map(x=>x.close));
 return c[i].close>c[i-20].close;
}
function net(entry:number,exit:number,costBps:number){const cost=costBps/10000;return exit/entry*(1-cost)/(1+cost)-1;}
function wilson(wins:number,n:number){const p=wins/n,z=1.96;return Math.max(0,(p+z*z/(2*n)-z*Math.sqrt((p*(1-p)+z*z/(4*n))/n))/(1+z*z/n));}
function evaluate(strategy:Strategy,c:Candle[],start:number,end:number,costBps:number):Result{
 const values:number[]=[];
 // Non-overlapping holding periods. Neither entry nor exit crosses split.
 for(let i=Math.max(29,start);i+HORIZON<end;){
  if(signal(strategy,c,i)){values.push(net(c[i+1].open,c[i+HORIZON].close,costBps));i+=HORIZON+1;}else i++;
 }
 const n=values.length,wins=values.filter(v=>v>0).length;
 return {strategy,samples:n,wins,historicalWinRate:n>=MIN_HOLDOUT?wins/n:null,lower95:n>=MIN_HOLDOUT?wilson(wins,n):null,meanNetReturn:n?mean(values):null,worstNetReturn:n?Math.min(...values):null,signal:signal(strategy,c,c.length-1)};
}
/** Validate saved paper evidence before it can influence future plans. */
function validatePaperJournal(trades:PaperTrade[]){
 if(!Array.isArray(trades)||trades.length>200)return invalid();
 const ids=new Set<string>(),pending=new Set<string>(),windows=new Map<string,{start:string;end:string}[]>();
 for(const t of trades){
  if(!t||typeof t.id!=='string'||!t.id||t.id.length>120||ids.has(t.id)||! /^[A-Z0-9.-]{1,24}$/.test(t.symbol)||!STRATEGIES.includes(t.strategy)||
  typeof t.source!=='string'||t.source.length>200||! /^[A-Z]{3}$/.test(t.currency)||!date(t.signalDate)||!date(t.eligibleEntryDate)||t.eligibleEntryDate<=t.signalDate||
  !finite(t.costBps)||t.costBps<1||t.costBps>500||!finite(t.allocation)||t.allocation<=0||t.allocation>500||!['pending','closed'].includes(t.state))return invalid();
  if(t.forecast!==undefined){const f=t.forecast;if(!f||!(f.version===1&&Object.keys(f).sort().join(',')==='issuedAt,probability,version'||f.version===2&&Object.keys(f).sort().join(',')==='issuedAt,origin,probability,version'&&['historical','adaptive','experimental'].includes(f.origin)&&finite(f.probability))||typeof f.issuedAt!=='string'||!Number.isFinite(Date.parse(f.issuedAt))||new Date(f.issuedAt).toISOString()!==f.issuedAt||Date.parse(f.issuedAt)<Date.parse(t.signalDate)+86400000||Date.parse(f.issuedAt)>=Date.parse(t.eligibleEntryDate)||Date.parse(t.eligibleEntryDate)!==Math.floor(Date.parse(f.issuedAt)/86400000)*86400000+86400000||f.probability!==null&&(!finite(f.probability)||f.probability<0||f.probability>1))return invalid();}
  ids.add(t.id);
  if(t.state==='pending'){if(pending.has(t.symbol))return invalid();pending.add(t.symbol);continue;}
  if(!date(t.entryDate)||t.entryDate!==t.eligibleEntryDate||!date(t.exitDate)||Date.parse(t.exitDate)-Date.parse(t.entryDate)!==4*86400000||
  !finite(t.entry)||t.entry<=0||!finite(t.exit)||t.exit<=0||!finite(t.netReturn)||Math.abs(t.netReturn-net(t.entry,t.exit,t.costBps))>1e-10||
  !finite(t.simulatedPnl)||Math.abs(t.simulatedPnl-cents(t.allocation*t.netReturn))>.001)return invalid();
  const ranges=windows.get(t.symbol)??[];if(ranges.some(r=>t.entryDate!<=r.end&&t.exitDate!>=r.start))return invalid();
  ranges.push({start:t.entryDate,end:t.exitDate});windows.set(t.symbol,ranges);
 }
 return trades;
}
/** Prequential evaluation: prediction must have been recorded before entry.
 * Legacy paper trades remain useful for risk review but cannot score a forecast.
 * A uniform Beta(1,1) estimator is updated only AFTER each outcome; the final
 * chronological third is reserved for checking the adaptive algorithm against
 * a constant 50% baseline and the original precommitted model predictions.
 * This is a small CPU-only calibration layer, not LLM weight training.
 */
export function forwardCalibration(trades:PaperTrade[]):ForwardCalibration{
 const scored=validatePaperJournal(trades).filter(t=>t.state==='closed'&&t.forecast?.probability!=null).sort((a,b)=>a.entryDate!.localeCompare(b.entryDate!));
 if(scored.some(t=>t.symbol!==scored[0].symbol||t.source!==scored[0].source||t.currency!==scored[0].currency||t.strategy!==scored[0].strategy||t.costBps!==scored[0].costBps))return invalid();
 const samples=scored.length,wins=scored.filter(t=>t.netReturn!>0).length;
 const empty:ForwardCalibration={samples,wins,brier:null,baselineBrier:null,meanPredicted:null,observedFrequency:null,nextProbability:null,status:'insufficient'};
 if(samples<30)return empty;
 const split=Math.floor(samples*2/3);
 let successes=0,seen=0;const adaptive:number[]=[],adaptivePredictions:number[]=[],predicted:number[]=[],actual:number[]=[];
 for(const t of scored){
  const y=t.netReturn!>0?1:0,p=(successes+1)/(seen+2);
  if(seen>=split){adaptive.push((p-y)**2);adaptivePredictions.push(p);predicted.push(t.forecast!.probability!);actual.push(y);}
  successes+=y;seen++;
 }
 const brier=mean(adaptive),meanPredicted=mean(predicted),observedFrequency=mean(actual);
 const adaptiveReliable=brier<.25&&Math.abs(mean(adaptivePredictions)-observedFrequency)<=.15;
 const committedReliable=mean(predicted.map((p,i)=>(p-actual[i])**2))<.25&&Math.abs(meanPredicted-observedFrequency)<=.15;
 return {samples,wins,brier,baselineBrier:.25,meanPredicted,observedFrequency,nextProbability:adaptiveReliable&&committedReliable?(wins+1)/(samples+2):null,status:adaptiveReliable&&committedReliable?'validated':'unreliable'};
}
export function assessTrade(series:TradeSeries,budget:TradeBudget,costBps:number,now=Date.now(),paperTrades:PaperTrade[]=[]):TradeAssessment{
 const c=validate(series);validatePaperJournal(paperTrades);
 if(!finite(costBps)||costBps<1||costBps>500||!finite(now)||!Object.values(budget).every(v=>finite(v)&&v>=0)||budget.paperAllocation>Math.min(500,budget.availableFunds*.05+.01)||budget.highestApr>200)return invalid();
 const latest=c.at(-1)!.date,age=now-Date.parse(latest);
 if(age<86400000)return invalid(); // only fully elapsed UTC daily sessions
 const split=Math.floor(c.length*.45),calibrationEnd=Math.floor(c.length*.65);
 // Pick one strategy using only earlier observations, then evaluate exactly
 // that frozen choice on the later holdout; never optimize on holdout.
 const training=STRATEGIES.map(s=>evaluate(s,c,29,split,costBps)).filter(x=>x.samples>=10&&x.meanNetReturn!==null);
 training.sort((a,b)=>b.meanNetReturn!-a.meanNetReturn!);
 const selected=training[0]?.strategy??null;
 const holdout=selected?evaluate(selected,c,calibrationEnd,c.length,costBps):null;
 const alternate=training[1]?evaluate(training[1].strategy,c,calibrationEnd,c.length,costBps):null;
 const calibration=selected?evaluate(selected,c,split,calibrationEnd,costBps):null;
 // A simple smoothed conditional-frequency predictor is fit only on the
 // middle calibration segment. Holdout checks reliability, never adjusts p.
 const p=calibration&&calibration.samples>=20?(calibration.wins+1)/(calibration.samples+2):null;
 const observed=holdout&&holdout.samples>=MIN_HOLDOUT?holdout.wins/holdout.samples:null;
 const brier=p!==null&&observed!==null?observed*(1-p)**2+(1-observed)*p**2:null;
 const estimatedProbability=p!==null&&observed!==null&&brier!==null&&brier<.25&&Math.abs(p-observed)<=.10&&holdout?.signal&&age<=7*86400000?p:null;
 // Forward paper outcomes may veto a historically favorable strategy;
 // never mix synthetic or later outcomes into its historical holdout.
 const prior=paperTrades.filter(t=>t.state==='closed'&&t.symbol===series.symbol&&t.source===series.source&&t.currency===series.currency&&t.strategy===selected&&t.costBps===costBps&&date(t.exitDate)&&t.exitDate<=latest&&finite(t.netReturn));
 const forward=forwardCalibration(prior);
 const priorPass=(prior.length<10||mean(prior.map(t=>t.netReturn!))>0)&&forward.status!=='unreliable';
 const debtHurdle=budget.highestApr/100*HORIZON/365;
 const qualifies=priorPass&&!!holdout&&holdout.samples>=MIN_HOLDOUT&&holdout.lower95!==null&&holdout.lower95>.5&&holdout.meanNetReturn!==null&&holdout.meanNetReturn>Math.max(0,debtHurdle)&&holdout.signal&&budget.paperAllocation>0&&age<=7*86400000&&budget.highestApr<20;
 const reason=qualifies?'Historical candidate qualifies for paper review only; estimates are uncertain.':!priorPass?'Recent forward paper results are unfavorable; no trade.':'No qualified paper candidate: check held-out evidence, costs, current signal, data age, available funds and debt hurdle.';
 return {schema:1,symbol:series.symbol,asOf:latest,source:series.source,quoteCurrency:series.currency,costBps,budget,primary:qualifies?'paper-review':'no-trade',strategy:selected,holdout,alternative:alternate,estimatedProbability,validationBrier:brier,priorPaperSamples:prior.length,forwardCalibration:forward,reason};
}
export function createPaperTrade(assessment:TradeAssessment,id:string,existing:PaperTrade[],now=Date.now()):PaperTrade{
 validatePaperJournal(existing);
 if(!finite(now)||now-Date.parse(assessment.asOf)<86400000||now-Date.parse(assessment.asOf)>7*86400000||!assessment.holdout?.signal||!assessment.strategy||!id||existing.length>=200||existing.some(x=>x.id===id||x.symbol===assessment.symbol&&x.state==='pending'))return invalid();
 // Bootstrap learning even when the historical model abstains. Experimental
 // forecasts are recorded for scoring, never shown as validated probabilities.
 const eligible=existing.filter(t=>t.state==='closed'&&t.symbol===assessment.symbol&&t.source===assessment.source&&t.currency===assessment.quoteCurrency&&t.strategy===assessment.strategy&&t.costBps===assessment.costBps&&date(t.exitDate)&&t.exitDate<=assessment.asOf&&finite(t.netReturn));
 const adaptive=assessment.forwardCalibration?.nextProbability??null,historical=assessment.estimatedProbability;
 const probability=adaptive??historical??(eligible.filter(t=>t.netReturn!>0).length+1)/(eligible.length+2);
 const origin=adaptive!==null?'adaptive':historical!==null?'historical':'experimental';
 return {id,symbol:assessment.symbol,source:assessment.source,currency:assessment.quoteCurrency,strategy:assessment.strategy,signalDate:assessment.asOf,eligibleEntryDate:new Date(Math.floor(now/86400000)*86400000+86400000).toISOString().slice(0,10),allocation:assessment.budget.paperAllocation||100,costBps:assessment.costBps,state:'pending',forecast:{version:2,issuedAt:new Date(now).toISOString(),probability,origin}};
}
export function settlePaperTrades(trades:PaperTrade[],series:TradeSeries,now=Date.now()):PaperTrade[]{
 const c=validate(series);validatePaperJournal(trades);
 // Source identity and signal candle must match. No guessed fills and no
 // settlement using incomplete daily candles or missing historical bars.
 const next=trades.map(t=>{
  if(t.state!=='pending'||t.symbol!==series.symbol||t.source!==series.source||t.currency!==series.currency)return t;
  const i=c.findIndex(x=>x.date===t.eligibleEntryDate);
  if(i<0||i+HORIZON-1>=c.length||now-Date.parse(c[i+HORIZON-1].date)<86400000)return t;
  const entry=c[i],exit=c[i+HORIZON-1];
  // Daily crypto data must be continuous; exchange-session gaps require a
  // separate venue calendar and are not guessed in this first version.
  for(let j=i+1;j<i+HORIZON;j++)if(Date.parse(c[j].date)-Date.parse(c[j-1].date)!==86400000)return t;
  const netReturn=net(entry.open,exit.close,t.costBps);
  return {...t,state:'closed' as const,entryDate:entry.date,exitDate:exit.date,entry:entry.open,exit:exit.close,netReturn,simulatedPnl:cents(t.allocation*netReturn)};
 });
 return validatePaperJournal(next);
}
export function summarizeTradeResearch(a:TradeAssessment,trades:PaperTrade[]):TradeResearchSummary{
 const closed=validatePaperJournal(trades).filter(t=>t.state==='closed'&&t.symbol===a.symbol&&t.source===a.source&&t.currency===a.quoteCurrency&&t.strategy===a.strategy&&t.costBps===a.costBps&&date(t.exitDate)&&t.exitDate<=a.asOf&&finite(t.netReturn));
 return {schema:1,symbol:a.symbol,asOf:a.asOf,strategy:a.strategy,totalDebt:a.budget.totalDebt,availableFunds:a.budget.availableFunds,highestApr:a.budget.highestApr,paperAllocation:a.budget.paperAllocation,holdoutSamples:a.holdout?.samples??0,historicalWinRate:a.holdout?.historicalWinRate??null,lower95:a.holdout?.lower95??null,estimatedProbability:a.estimatedProbability,validationBrier:a.validationBrier,paperClosed:closed.length,paperWins:closed.filter(t=>t.netReturn!>0).length,meanPaperReturn:closed.length?mean(closed.map(t=>t.netReturn!)):null,forwardCalibration:forwardCalibration(closed),decision:a.primary};
}
