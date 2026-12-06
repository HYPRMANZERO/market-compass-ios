// Metadata only: the host's closed plan contract is distinct from AI answers.
const LABELS=Object.freeze({
  salary_cycle_review:'Salary-cycle spending review',
  debt_priorities:'Debt prioritisation',
  private_source_inventory:'Private source inventory'
});
export function planRequestBody(query:string):string{
  const q=query.trim();
  if(!q||q.length>500)throw Error('Invalid plan question.');
  return JSON.stringify({query:q,mode:'plan'});
}
export function readPlanPreview(value:unknown):{approvalRequired:boolean;labels:string[]}{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid read-only plan.');
  const p=value as Record<string,unknown>;
  if(p.ok!==true||p.mode!=='plan'||p.readOnly!==true||p.executable!==false||
     p.workspaceWritten!==false||p.paymentsInitiated!==false||p.tradesExecuted!==false||
     typeof p.approvalRequired!=='boolean'||!Array.isArray(p.steps)||p.steps.length>3||
     (p.approvalRequired&&p.steps.length))throw Error('Invalid read-only plan.');
  const seen=new Set<string>();const labels:string[]=[];
  for(const step of p.steps){
    if(!step||typeof step!=='object'||Array.isArray(step)||typeof step.id!=='string'||
       !Object.hasOwn(LABELS,step.id)||seen.has(step.id)||step.label!==LABELS[step.id as keyof typeof LABELS])
      throw Error('Unexpected plan step.');
    seen.add(step.id);labels.push(LABELS[step.id as keyof typeof LABELS]);
  }
  return {approvalRequired:p.approvalRequired,labels};
}
