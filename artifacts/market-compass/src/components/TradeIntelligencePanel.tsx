import {useEffect,useRef,useState} from 'react';
import {fetchPublicCandles} from '@/lib/publicMarkets';
import {assessTrade,tradeBudget,createPaperTrade,settlePaperTrades,summarizeTradeResearch,type TradeSeries,type Debt,type PaperTrade,type TradeAssessment,type TradeResearchSummary} from '@/lib/tradeIntelligence';
export type TradeResearchRecord={symbol:string;asOf:string;summary:string;sourceUrl:string};
const money=(n:number)=>new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR'}).format(n);
const pct=(n:number|null)=>n===null?'Insufficient evidence':(n*100).toFixed(2)+'%';
export default function TradeIntelligencePanel({series:loadedSeries,accounts,currency,needsCurrencyReview,trades,onSave,research,onResearch}:{
 series:TradeSeries|null;accounts:Debt[];currency:string;needsCurrencyReview:boolean;trades:PaperTrade[];
 onSave:(expected:PaperTrade[],trades:PaperTrade[],summary:TradeResearchSummary)=>void;research:TradeResearchRecord[];
 onResearch:(record:TradeResearchRecord)=>void;
}){
 const [funds,setFunds]=useState(''),[cost,setCost]=useState('30'),[confirmed,setConfirmed]=useState(false),[noDebt,setNoDebt]=useState(false);
 const [assessment,setAssessment]=useState<TradeAssessment|null>(null),[message,setMessage]=useState(''),[note,setNote]=useState(''),[url,setUrl]=useState('');
 const [reviewed,setReviewed]=useState(false);
 const [onlineSeries,setOnlineSeries]=useState<TradeSeries|null>(null),[researchBusy,setResearchBusy]=useState(false);
 const researchRequest=useRef<AbortController|null>(null);
 const series=onlineSeries??loadedSeries;
 const context=useRef({accounts,currency,needsCurrencyReview,trades,funds,cost,confirmed,noDebt});context.current={accounts,currency,needsCurrencyReview,trades,funds,cost,confirmed,noDebt};
 useEffect(()=>()=>researchRequest.current?.abort(),[]);
 useEffect(()=>{researchRequest.current?.abort();setOnlineSeries(null);setAssessment(null);},[loadedSeries]);
 const stale=assessment&&(assessment.symbol!==series?.symbol||assessment.asOf!==series?.candles.at(-1)?.date.slice(0,10)||assessment.source!==series?.source||assessment.quoteCurrency!==series?.currency);
 const field='mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-3 text-[16px]';
 async function researchOnline(){
  if(researchRequest.current||!navigator.onLine||currency!=='ZAR'||needsCurrencyReview)return;
  const before=context.current;
  try{tradeBudget(accounts,funds,confirmed,noDebt);}catch{setMessage('Confirm current debt and available funds before research.');return;}
  const symbol=loadedSeries?.symbol??'SOLUSD';
  if(!/^[A-Z0-9]{2,12}USD$/.test(symbol)){setMessage('Select a supported public crypto spot pair.');return;}
  const controller=new AbortController();researchRequest.current=controller;setResearchBusy(true);setAssessment(null);setMessage('Requesting only public daily candles. No private financial context is sent.');
  try{
   const next=await fetchPublicCandles(symbol,'2y','kraken',controller.signal);
   const current=context.current;
   if(controller.signal.aborted||Object.keys(before).some(key=>before[key as keyof typeof before]!==current[key as keyof typeof current]))throw Error('Inputs changed during research. Reassess.');
   const journal=settlePaperTrades(trades,next),a=assessTrade(next,tradeBudget(accounts,funds,confirmed,noDebt),Number(cost),Date.now(),journal);
   setOnlineSeries(next);setAssessment(a);onSave(trades,journal,summarizeTradeResearch(a,journal));
   setMessage('Research request finished. Only the assessment summary and paper outcomes enter the encrypted save queue; the fetched series remains in this view temporarily.');
  }catch(e){if(!controller.signal.aborted)setMessage(e instanceof Error?e.message:'Public research unavailable.');}
  finally{if(researchRequest.current===controller){researchRequest.current=null;if(!controller.signal.aborted)setResearchBusy(false);else setResearchBusy(false);}}
 }
 function analyze(){
  setMessage('');setAssessment(null);
  try{
   if(currency!=='ZAR'||needsCurrencyReview||!series||!['Kraken Spot REST · public OHLC','Coinbase Exchange · public REST candles'].includes(series.source)||!/USD$/.test(series.symbol))throw Error('This first edition supports verified daily crypto spot-pair histories from Kraken or Coinbase and a ZAR workspace. Load a market first.');
   const budget=tradeBudget(accounts,funds,confirmed,noDebt),next=settlePaperTrades(trades,series),a=assessTrade(series,budget,Number(cost),Date.now(),next);
   setAssessment(a);onSave(trades,next,summarizeTradeResearch(a,next));
  }catch(e){setMessage(e instanceof Error?e.message:'Research unavailable.');}
 }
 function paper(){
  if(!assessment||stale||!series)return;
  try{
   const current=assessTrade(series,tradeBudget(accounts,funds,confirmed,noDebt),Number(cost),Date.now(),trades);
   if(JSON.stringify(current)!==JSON.stringify(assessment))throw Error('Financial or market inputs changed. Reassess before creating a simulation.');
   const next=[...trades,createPaperTrade(current,crypto.randomUUID(),trades)];onSave(trades,next,summarizeTradeResearch(current,next));setMessage('Paper trade recorded. No broker order or real money is involved.');
  }catch(e){setMessage(e instanceof Error?e.message:'Simulation unavailable.');}
 }
 function saveNote(){
  try{
   if(!series||!reviewed||note.trim().length<10||note.trim().length>600||research.length>=50)throw Error();
   const source=new URL(url);
   if(source.protocol!=='https:'||source.username||source.password||source.search||source.hash||source.href.length>300||/(?:^|\.)(youtube\.com|youtu\.be|google\.com)$/i.test(source.hostname))throw Error();
   onResearch({symbol:series.symbol,asOf:new Date().toISOString(),summary:note.trim(),sourceUrl:source.href});
   setNote('');setUrl('');setReviewed(false);setMessage('Owner-reviewed research summary saved in the encrypted workspace. No raw webpage was stored.');
  }catch{setMessage('Use an independently verified, permitted source URL without tracking parameters and a short original summary. YouTube search data is not stored or used for training.');}
 }
 const query=series&&/^[A-Z0-9.-]{1,24}$/.test(series.symbol)?series.symbol:'SOLUSD';
 return <section className="my-4 space-y-3 rounded-2xl border border-border bg-card p-4" aria-label="Compass Trade Intelligence">
 <header><p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Local learning lab · paper only</p><h2 className="text-lg font-bold">Compass Trade Intelligence</h2><p className="text-xs leading-5 text-muted-foreground">Compare two named strategies using chronological historical tests, then learn from future simulated outcomes. No live orders, no guaranteed returns.</p></header>
 <label className="block text-xs font-semibold">What funds are genuinely available for this analysis (ZAR)?<input className={field} inputMode="decimal" value={funds} onChange={e=>{setFunds(e.target.value);setAssessment(null)}} placeholder="Enter current available funds"/></label>
 <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={confirmed} onChange={e=>{setConfirmed(e.target.checked);setAssessment(null)}}/>I reviewed my debt balances, APRs and minimum payments; funds exclude bills, debt payments and emergency reserves.</label>
 {!accounts.length&&<label className="flex gap-2 text-xs"><input type="checkbox" checked={noDebt} onChange={e=>{setNoDebt(e.target.checked);setAssessment(null)}}/>I confirm there are no outstanding debts, rather than missing account records.</label>}
 <label className="block text-xs font-semibold">Estimated execution cost, per side (basis points, including fees and spread/slippage)<input className={field} inputMode="decimal" value={cost} onChange={e=>{setCost(e.target.value);setAssessment(null)}}/></label>
 <button type="button" onClick={analyze} disabled={researchBusy||!series||!confirmed||!funds||needsCurrencyReview} className="min-h-12 w-full rounded-xl bg-primary font-semibold text-primary-foreground disabled:opacity-40">Analyze and simulate</button>
 <button type="button" onClick={()=>void researchOnline()} disabled={researchBusy||!confirmed||!funds||needsCurrencyReview} className="min-h-12 w-full rounded-xl border border-border font-semibold disabled:opacity-40">{researchBusy?'Researching public candles…':'Research selected market online (one request)'}</button>
 {researchBusy&&<button type="button" onClick={()=>researchRequest.current?.abort()} className="min-h-11 w-full rounded-xl border border-border">Cancel research</button>}
 {assessment&&!stale&&<div className="space-y-2 rounded-xl border border-border p-3 text-xs">
 <p>Recorded debt <strong>{money(assessment.budget.totalDebt)}</strong> · highest APR {assessment.budget.highestApr}%</p>
 <p>Hypothetical allocation {money(assessment.budget.paperAllocation)} (not transferred). A zero allocation still permits a R100 virtual-only experiment.</p>
 <h3 className="font-bold">{assessment.primary==='no-trade'?'Primary: no trade':'Primary: paper review only'}</h3><p>{assessment.reason}</p>
 {assessment.holdout&&<><p>Earlier-selected strategy: {assessment.holdout.strategy}</p><p>Unseen historical test: {assessment.holdout.wins}/{assessment.holdout.samples} positive net outcomes</p><p>Historical win frequency {pct(assessment.holdout.historicalWinRate)} · approximate lower confidence bound {pct(assessment.holdout.lower95)}</p><p>Average net return {pct(assessment.holdout.meanNetReturn)} · worst observed return {pct(assessment.holdout.worstNetReturn)}</p></>}
 {assessment.alternative&&<details><summary>One alternative strategy (research only)</summary><p>{assessment.alternative.strategy}: {assessment.alternative.samples} historical test outcomes, average {pct(assessment.alternative.meanNetReturn)}.</p></details>}
 <p className="text-muted-foreground">Conditional probability estimate: {pct(assessment.estimatedProbability)}. It is withheld unless a separate calibration segment and unseen holdout meet minimum reliability checks. This is not a guarantee or individual-trade confidence. Historical intervals assume independence; markets change. ZAR simulated P/L uses constant FX and excludes tax.</p>
 {assessment.holdout?.signal&&<button type="button" onClick={paper} className="min-h-11 w-full rounded-xl border border-border font-semibold">Record future demo-only trade</button>}
 </div>}
 <details className="rounded-xl border border-border p-3 text-xs"><summary className="font-semibold">Paper execution journal ({trades.length})</summary>
 <p className="mt-2">Use Analyze and simulate with fresh candles to settle eligible simulations. The entry is scheduled for a future daily open, not a price already seen.</p>
 {trades.slice(-20).reverse().map(t=><div key={t.id} className="mt-2 border-t border-border pt-2"><strong>{t.symbol} · {t.strategy}</strong><p>{t.state==='closed'?pct(t.netReturn??null)+' net · '+money(t.simulatedPnl??0)+' illustrative P/L':'Pending · '+t.eligibleEntryDate}</p></div>)}
 </details>
 <details className="rounded-xl border border-border p-3 text-xs"><summary className="font-semibold">Targeted research discovery</summary>
 <p className="mt-2 text-muted-foreground">External links send only the public market symbol and strategy topic. YouTube videos and hashtag results are leads, not price evidence or automatic learning inputs.</p>
 <div className="mt-2 flex flex-wrap gap-3"><a target="_blank" rel="noreferrer noopener" href={'https://www.youtube.com/results?search_query='+encodeURIComponent(query+' #TechnicalAnalysis market trend')}>YouTube trend search</a><a target="_blank" rel="noreferrer noopener" href={'https://www.youtube.com/results?search_query='+encodeURIComponent(query+' #PaperTrading')}>Paper-trading hashtag search</a><a target="_blank" rel="noreferrer noopener" href="https://www.easyequities.co.za/investing-101">EasyEquities demo information</a></div>
 <label className="mt-3 block">Independent verified source (HTTPS, no tracking query)<input className={field} value={url} onChange={e=>{setUrl(e.target.value);setReviewed(false)}}/></label>
 <label className="mt-2 block">Original research summary<textarea className={field} maxLength={600} value={note} onChange={e=>{setNote(e.target.value);setReviewed(false)}}/></label>
 <label className="mt-2 flex gap-2"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I verified this independent source and have permission to retain this original summary.</label>
 <button type="button" disabled={!reviewed||!series} onClick={saveNote} className="mt-2 min-h-11 w-full rounded-xl border border-border font-semibold disabled:opacity-40">Save summary only</button>
 {research.slice(-5).reverse().map((r,i)=><div key={i} className="mt-2 border-t border-border pt-2"><p>{r.symbol} · {r.asOf.slice(0,10)}</p><p>{r.summary}</p><a href={r.sourceUrl} rel="noreferrer noopener" target="_blank">Source</a></div>)}
 </details>
 {message&&<p role="status" className="text-xs">{message}</p>}
 </section>;
}
