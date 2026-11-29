/** Local structured intake. Parsing never writes to the ledger or calls a model. */
export type TransactionIntake = {date:string|null;entries:{label:string;cents:number;kind:'income'|'outflow'|'review'}[];unresolved:string[]};
export function parseTransactionEntry(raw: string): TransactionIntake | null {
  if(raw.length>500)return null;
  const match = /^\s*(?:please\s+)?(?:record|log|add|enter|capture)\s+(?:this|these|my\s+(?:income|expenses|transactions)|(?:an?\s+)?(?:income|expense|transaction)s?)\s*(?::|\n|$)/i.exec(raw);
  if (!match) return null;
  const body = raw.slice(match[0].length).trim();
  const lines = body.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  const heading = /^this\s+month\s*\((\d{1,2})\s+([a-z]{3,9})\s+(\d{4})\)\s*:?$/i.exec(lines[0]??'');
  let date: string | null = null;
  if (heading) {
    const month = months.indexOf(heading[2].slice(0,3).toLowerCase()) + 1;
    const day=Number(heading[1]), year=Number(heading[3]);
    if (month && year>=2000 && year<=2100 && day>=1 && day<=31) {
      const d=new Date(Date.UTC(year,month-1,day));
      if(d.getUTCDate()===day && d.getUTCMonth()===month-1) date=d.toISOString().slice(0,10);
    }
    lines.shift();
  }
  const entries: {label:string; cents:number; kind:'income'|'outflow'|'review'}[]=[];
  const unresolved: string[]=[];
  for (const line of lines.slice(0,30)) {
    const row=/^(.{1,80}?)\s*[-–:]\s*(?:R\s*)?(\d{1,8})(?:[.,](\d{1,2}))?$/i.exec(line);
    if (!row) { unresolved.push(line); continue; }
    const cents=Number(row[2])*100+Number((row[3]??'').padEnd(2,'0'));
    if(cents<=0){unresolved.push(line);continue;}
    const label=row[1].trim();
    const kind=/^(?:sal|salary|wages|income|incentive|bonus)$/i.test(label)?'income':
      /^(?:car payment|gym|mom and dad|tank(?:\s+x\d+)?|fuel|licen[cs]e renewal|hair\s*cut|train ticket|rent|groceries|insurance)$/i.test(label)?'outflow':'review';
    entries.push({label,cents,kind});
  }
  return {date,entries,unresolved:[...unresolved,...lines.slice(30)]};
}

export function previewTransactionEntry(raw:string):string|null {
  const parsed=parseTransactionEntry(raw);
  if(!parsed)return null;
  const {date,entries,unresolved}=parsed;
  const money=(c:number)=>'R '+(c/100).toFixed(2);
  const sum=(kind:string)=>entries.filter(x=>x.kind===kind).reduce((s,x)=>s+x.cents,0);
  return 'Transaction entry preview (not saved). '+(date?'Salary-cycle start: '+date+'. ':'Confirm the salary-cycle date before recording. ')+
    (entries.length?entries.map(x=>x.label+': '+money(x.cents)+' ('+(x.kind==='review'?'direction/category to review':x.kind)+')').join('; ')+'. ':'No supported amount rows detected. ')+
    (entries.length?'Identified income '+money(sum('income'))+'; identified outflows '+money(sum('outflow'))+'; unclassified '+money(sum('review'))+'. ':'')+
    (unresolved.length?'Some lines could not be parsed; review the original text. ':'')+
    'Open Monthly Expenses to review dates, categories, accounts and possible duplicates, then record the entries. No financial records have changed.';
}
