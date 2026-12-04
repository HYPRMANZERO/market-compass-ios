import type {CompassCommandResult} from './compassCommands.ts';

// Deliberately narrow, whole-question matches. The offline interpreter also
// recognizes broad keywords; those are NOT sufficient to bypass online AI.
// All local answers describe entered/cached data, never verified bank funds.
const directIntents=[
 /^(?:what is |what's |show me |tell me )?(?:my )?(?:total debt|total debt balance|debt balance|debt summary)$/,
 /^(?:how much (?:do i owe|debt do i have)|what do i owe)$/,
 /^(?:what are |what is |show me )?(?:my )?(?:minimum (?:payments|repayments|installments|instalments)|monthly debt payments|debt minimums)$/,
 /^(?:which debt has the highest (?:apr|interest rate)|what is my highest apr|highest apr)$/,
 /^(?:what is |what's )?(?:my )?(?:recorded spending|spending summary|expense summary|total expenses)$/,
 /^(?:what did i spend this salary cycle|how much did i spend this salary cycle|how much have i spent this salary cycle)$/,
 /^(?:how much extra can i afford|what is my recurring headroom|what is my estimated surplus)$/,
 /^(?:how many (?:local )?(?:trade )?drafts do i have|my saved trade drafts)$/,
 /^(?:what market data is saved|show saved market data|last saved market candle)$/,
 /^(?:what can you do offline|what can you do|help|commands)$/,
];
export function canAnswerInstantly(question:string,result:CompassCommandResult):boolean{
 if(result.type!=='answer'||result.needsHistoricalSources||!result.reply.trim())return false;
 // The result must be the ordinary deterministic response, not an unrelated
 // document/transaction/budget keyword match. Those retain their existing paths.
 if(result.source)return false;
 const q=question.trim().toLowerCase().replace(/[?!.]+$/,'').trim().replace(/[ \t]+/g,' ');
 // Newlines, chained questions and requests for live data/research are not
 // recognized by these anchored patterns. No prompt is sent while typing.
 return q.length<=500&&directIntents.some(pattern=>pattern.test(q));
}
