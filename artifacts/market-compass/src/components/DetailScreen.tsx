import {useRef,type ReactNode} from 'react';
import {ArrowRight} from 'lucide-react';
type Props={title:string;summary:string;children:ReactNode;id?:string;wrapperClassName?:string;triggerClassName?:string;triggerContent?:ReactNode;triggerLabel?:string;onOpenChange?:(open:boolean)=>void;confirmClose?:()=>boolean};
export default function DetailScreen({title,summary,children,id,wrapperClassName,triggerClassName,triggerContent,triggerLabel,onOpenChange,confirmClose}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const opener=useRef<HTMLButtonElement>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const open=()=>{
    const panel=dialog.current;
    if(!panel||panel.open)return;
    // Safari taps and synthetic clicks do not always focus the opener.
    opener.current?.focus({preventScroll:true});
    panel.showModal();
    onOpenChange?.(true);
    scroll.current?.scrollTo(0,0);
    panel.querySelector<HTMLButtonElement>('[data-section-back]')?.focus({preventScroll:true});
  };
  const close=()=>{if(!confirmClose||confirmClose())dialog.current?.close();};
  return <div id={id} className={wrapperClassName??'mc-compact-section mb-3'} data-testid={wrapperClassName?undefined:'compact-section'}>
    <button ref={opener} type="button" aria-haspopup="dialog" aria-label={triggerLabel} onClick={open}
      className={triggerClassName??'mc-section-link flex min-h-[60px] w-full items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-left shadow-sm hover:bg-muted/50 active:opacity-80'}>
      {triggerContent??<><span className="min-w-0"><span className="block text-[13px] font-semibold">{title}</span><span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">{summary}</span></span>
      <ArrowRight size={18} className="shrink-0 text-muted-foreground" aria-hidden="true"/></>}
    </button>
    <dialog ref={dialog} className="mc-section-detail" aria-label={title}
      onCancel={event=>{event.preventDefault();close();}}
      onClose={()=>{onOpenChange?.(false);opener.current?.focus({preventScroll:true});}}>
      <header className="mc-section-detail-header">
        <button type="button" data-section-back aria-label={'Back from '+title}
          onClick={close} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/20 bg-white/10 text-white">
          <ArrowRight size={20} className="rotate-180" aria-hidden="true"/>
        </button>
        <div className="min-w-0"><h2 className="text-[16px] font-bold leading-5">{title}</h2><p className="mt-1 text-[11px] leading-4 text-white/70">{summary}</p></div>
      </header>
      <div ref={scroll} className="mc-section-detail-scroll min-w-0 space-y-3 p-4" tabIndex={0} aria-label={title+' information'}>{children}</div>
    </dialog>
  </div>;
}
