import {useLayoutEffect,useRef,type ReactNode} from 'react';
import {ArrowLeft,ArrowRight} from 'lucide-react';
import {Link,useLocation} from 'wouter';

export const detailRoutes={
  '/detail/banks':{title:'Banks and documents',summary:'Choose a provider to review available options',parent:'/'},
  '/detail/review':{title:'Review inbox',summary:'Review saved document evidence',parent:'/'},
  '/detail/pulse':{title:'Financial Pulse',summary:'Your recorded monthly activity',parent:'/'},
  '/detail/repayments':{title:'Debt repayments',summary:'Recorded payments this salary cycle',parent:'/'},
  '/detail/evidence':{title:'Financial evidence',summary:'Saved records and planning evidence',parent:'/'},
  '/detail/market':{title:'Market snapshot',summary:'Saved historical prices',parent:'/'},
  '/detail/allocation':{title:'Income allocation',summary:'Review recorded income and outflows',parent:'/expenses/activity'}
} as const;
export type DetailPath=keyof typeof detailRoutes;
export function isDetailPath(path:string):path is DetailPath{return Object.hasOwn(detailRoutes,path);}

export function DetailLink({to,title,summary}:{to:DetailPath;title:string;summary:string}){
  const [path]=useLocation();
  return <Link href={to} state={{mcDetailParent:path}} data-testid={'route-link-'+to.split('/').at(-1)}
    className="mc-section-link mb-3 flex min-h-[60px] w-full items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-left shadow-sm hover:bg-muted/50 active:opacity-80">
    <span className="min-w-0"><span className="block text-[13px] font-semibold">{title}</span><span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">{summary}</span></span>
    <ArrowRight size={18} className="shrink-0 text-muted-foreground" aria-hidden="true"/>
  </Link>;
}

/** Real unlocked application route. No modal, hidden underlying dashboard,
 * scroll lock, or embedded outer dashboard card. */
export function FinancialDetailPage({path,children}:{path:DetailPath;children:ReactNode}){
  const [,navigate]=useLocation();
  const heading=useRef<HTMLHeadingElement>(null);
  const meta=detailRoutes[path];
  useLayoutEffect(()=>{
    window.scrollTo(0,0);
    heading.current?.focus({preventScroll:true});
  },[path]);
  const back=()=>{
    const previous=window.history.state?.mcDetailParent;
    // Only our own known parent locations may be used for history navigation.
    if(previous===meta.parent||(path==='/detail/allocation'&&previous==='/expenses'))window.history.back();
    else navigate(meta.parent,{replace:true});
  };
  return <div className="mc-financial-page" data-testid="financial-detail-page" data-detail-route={path}>
    <header className="mc-financial-page-header">
      <div className="mc-financial-page-header-inner">
        <button type="button" className="mc-financial-page-back" aria-label={'Back from '+meta.title} data-detail-back onClick={back}><ArrowLeft size={22} aria-hidden="true"/></button>
        <h1 ref={heading} tabIndex={-1}>{meta.title}</h1>
      </div>
    </header>
    <main className="mc-financial-page-content" aria-label={meta.title+' information'}>{children}</main>
  </div>;
}
