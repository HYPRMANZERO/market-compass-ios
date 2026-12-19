import {useState} from 'react';
import {approvePersonalTaskProposal,preparePersonalTaskProposal} from '@/lib/personalTaskApproval.mjs';

export default function PersonalTaskApproval({draft,disabled,onApprove}:{
  draft:string;disabled:boolean;onApprove:(title:string,dueDate:string|null)=>void;
}){
  const [review,setReview]=useState(false);
  const [title,setTitle]=useState('');
  const [date,setDate]=useState('');
  const [status,setStatus]=useState('');
  const open=()=>{
    if(disabled)return;
    const candidate=draft.trim();
    setTitle(candidate.length<=160&&!/[\u0000-\u001f\u007f]/.test(candidate)?candidate:'');
    setDate('');setStatus('');setReview(true);
  };
  const close=()=>{setReview(false);setTitle('');setDate('');};
  const approve=()=>{
    if(disabled)return;
    try{
      const proposal=preparePersonalTaskProposal(title,date||null);
      const input=approvePersonalTaskProposal(proposal,true);
      onApprove(input.title,input.dueDate);
      close();setStatus('Approval submitted to the local Personal vault.');
    }catch(error){setStatus(error instanceof Error?error.message:'Could not add the task.');}
  };
  return <section aria-label="Review Personal task action" className="space-y-2 px-3 py-2 text-xs">
    {!review?<button type="button" disabled={disabled} onClick={open}
      className="min-h-11 w-full rounded-lg border border-border px-3 font-semibold disabled:opacity-40">
      Review a Personal task
    </button>:<div className="space-y-2 rounded-xl border border-border p-3">
      <p className="font-semibold">Review before adding to Personal tasks</p>
      <p className="text-muted-foreground">This saves one task in your encrypted workspace. No message, payment or reminder is sent.</p>
      <label className="block">Task title
        <input className="mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-2 text-base"
          maxLength={160} value={title} disabled={disabled} onChange={e=>{setTitle(e.target.value);setStatus('');}}/>
      </label>
      <label className="block">Optional due date
        <input type="date" className="mt-1 min-h-11 w-full rounded-lg border border-input bg-background px-2 text-base"
          value={date} disabled={disabled} onChange={e=>{setDate(e.target.value);setStatus('');}}/>
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={disabled||!title.trim()} onClick={approve}
          className="min-h-11 rounded-lg bg-primary px-3 font-semibold text-primary-foreground disabled:opacity-40">Approve and add task</button>
        <button type="button" onClick={()=>{close();setStatus('Task action cancelled.');}}
          className="min-h-11 rounded-lg border border-border px-3">Cancel</button>
      </div>
    </div>}
    {status&&<p role="status" className="text-muted-foreground">{status}</p>}
  </section>;
}
