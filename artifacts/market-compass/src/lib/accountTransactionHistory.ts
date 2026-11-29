/** Account links must be explicit. Never infer a bank account from merchant text. */
import type {ExpenseEntry} from './monthlyExpenses.ts';
export type HistoryAccount={id:string;name:string};
export type AccountHistoryGroup={id:string;name:string;entries:ExpenseEntry[];outflow:number;inflow:number};
const isDated=(date:string)=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&
  !Number.isNaN(Date.parse(date+'T00:00:00Z'))&&
  new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;
export function accountTransactionHistory(
  accounts:HistoryAccount[],entries:ExpenseEntry[],currency:string
):{groups:AccountHistoryGroup[];unlinked:ExpenseEntry[]}{
  const eligible=(Array.isArray(entries)?entries:[]).filter(e=>e&&
    e.currency===currency&&isDated(e.date)&&Number.isFinite(e.amount)&&e.amount>0);
  const ordered=[...eligible].sort((a,b)=>b.date.localeCompare(a.date)||b.recordedAt.localeCompare(a.recordedAt));
  // Index explicit account links in a single pass rather than rescanning
  // the entire ledger for every account. Totals accumulate in integer cents.
  const indexed=new Map<string,{entries:ExpenseEntry[];inflow:number;outflow:number}>();
  for(const account of accounts)indexed.set(account.id,{entries:[],inflow:0,outflow:0});
  const unlinked:ExpenseEntry[]=[];
  const addCents=(total:number,amount:number)=>{
    const next=total+Math.round(amount*100);
    if(!Number.isSafeInteger(next))throw Error('Recorded total exceeds safe currency range.');
    return next;
  };
  for(const row of ordered){
    const group=row.debtAccountId?indexed.get(row.debtAccountId):undefined;
    if(!group){unlinked.push(row);continue;}
    group.entries.push(row);
    if(row.kind==='income')group.inflow=addCents(group.inflow,row.amount);
    else if(row.kind==='expense'||row.kind==='debt-payment')group.outflow=addCents(group.outflow,row.amount);
  }
  const groups=accounts.map(a=>{
    const group=indexed.get(a.id)!;
    return {id:a.id,name:a.name,entries:group.entries,inflow:group.inflow/100,outflow:group.outflow/100};
  });
  return {groups,unlinked};
}
