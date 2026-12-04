/** Exact persisted money units with backward-compatible major-unit projections.
 * Legacy values without metadata are not modified on read. On save, validate
 * every row before returning the candidate; never round imported fractions.
 * Older compatible readers can still read amount and remainingBalance. */
import {CURRENCIES} from './regions.ts';
const supported=new Set(CURRENCIES.map(c=>c.code));
export function currencyScale(currency:string):number{
 if(!supported.has(currency))throw Error('Unsupported ledger currency; review before saving.');
 return currency==='JPY'||currency==='UGX'?0:2;
}
export function minorUnits(value:unknown,currency:string):number{
 const scale=currencyScale(currency);
 if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1e11)throw Error('Invalid monetary amount.');
 const text=String(value),pattern=scale?new RegExp('^\\d+(?:\\.\\d{1,'+scale+'})?$'):/^\d+$/;
 if(!pattern.test(text))throw Error('Ledger amount has unsupported precision; review before saving.');
 const [whole,fraction='']=text.split('.');
 const units=BigInt(whole)*10n**BigInt(scale)+BigInt(fraction.padEnd(scale,'0')||'0');
 if(units>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Ledger amount exceeds exact range.');
 return Number(units);
}
type Row=Record<string,unknown>;
function row(value:unknown):Row{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid ledger record.');
 return value as Row;
}
function currencyOf(v:Row):string{
 if(typeof v.currency!=='string')throw Error('Invalid ledger currency.');
 return v.currency;
}
function decodeRow(value:unknown):Row{
 const v=row(value);
 const marked=['moneyVersion','currencyScale','amountMinor','remainingBalanceMinor'].some(k=>Object.hasOwn(v,k));
 if(!marked)return v;
 const c=currencyOf(v);
 if(v.moneyVersion!==1||v.currencyScale!==currencyScale(c)||v.amountMinor!==minorUnits(v.amount,c)||!Number.isSafeInteger(v.amountMinor)||Number(v.amountMinor)<=0)throw Error('Exact ledger amount mismatch; preserve the encrypted backup.');
 const b=v.remainingBalance;
 if(b===null||b===undefined){if(Object.hasOwn(v,'remainingBalanceMinor'))throw Error('Exact ledger balance mismatch.');}
 else if(!Number.isSafeInteger(v.remainingBalanceMinor)||v.remainingBalanceMinor!==minorUnits(b,c))throw Error('Exact ledger balance mismatch; preserve the encrypted backup.');
 const {moneyVersion,currencyScale:scale,amountMinor,remainingBalanceMinor,...decoded}=v;
 return decoded;
}
function encodeRow(value:unknown):Row{
 const v=decodeRow(value),c=currencyOf(v),amountMinor=minorUnits(v.amount,c);
 if(amountMinor<=0||Number(v.amount)>1e10)throw Error('Invalid ledger amount.');
 const b=v.remainingBalance;
 return {...v,moneyVersion:1,currencyScale:currencyScale(c),amountMinor,...(b===null||b===undefined?{}:{remainingBalanceMinor:minorUnits(b,c)})};
}
function transform(workspace:Record<string,unknown>,fn:(v:unknown)=>Row):Record<string,unknown>{
 if(!Object.hasOwn(workspace,'expenseEntries'))return workspace;
 if(!Array.isArray(workspace.expenseEntries))throw Error('Invalid expense ledger; retain the original encrypted backup.');
 return {...workspace,expenseEntries:workspace.expenseEntries.map(fn)};
}
export const encodeWorkspaceMoney=(workspace:Record<string,unknown>)=>transform(workspace,encodeRow);
export const decodeWorkspaceMoney=(workspace:Record<string,unknown>)=>transform(workspace,decodeRow);
