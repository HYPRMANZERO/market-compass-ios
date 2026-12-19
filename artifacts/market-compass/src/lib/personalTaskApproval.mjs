// A closed, local-only action. Every invocation requires a separate owner approval.
const kind='personal_task.create';
function validDay(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value+'T12:00:00Z');
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
export function preparePersonalTaskProposal(title,dueDate=null){
  if(typeof title!=='string'||/[\u0000-\u001f\u007f]/.test(title)||!title.trim()||title.trim().length>160)
    throw Error('Enter a task title of 1–160 characters.');
  if(dueDate!==null&&!validDay(dueDate))throw Error('Enter a valid due date.');
  return Object.freeze({kind,title:title.trim(),dueDate});
}
export function approvePersonalTaskProposal(proposal,ownerApproved){
  if(ownerApproved!==true)throw Error('Owner approval is required.');
  if(!proposal||typeof proposal!=='object'||proposal.kind!==kind)throw Error('Unsupported action.');
  const checked=preparePersonalTaskProposal(proposal.title,proposal.dueDate);
  return Object.freeze({title:checked.title,dueDate:checked.dueDate});
}
