export type PersonalTaskProposal=Readonly<{kind:'personal_task.create';title:string;dueDate:string|null}>;
export function preparePersonalTaskProposal(title:string,dueDate?:string|null):PersonalTaskProposal;
export function approvePersonalTaskProposal(proposal:PersonalTaskProposal,ownerApproved:boolean):Readonly<{title:string;dueDate:string|null}>;
