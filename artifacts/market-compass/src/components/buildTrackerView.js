// Shared native dashboard for Personal and the private standalone PWA. No HTML injection.
const LABELS={V:'Complete',S:'Candidate',P:'Partial',O:'Open',W:'In progress',B:'Blocked'};
export function mountBuildTracker(root,{load,exit,settings,standaloneUrl}){
 const make=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n};
 const add=(parent,...nodes)=>{parent.append(...nodes);return parent};
 const button=(text,action,cls='cbt-button')=>{const b=make('button',cls,text);b.type='button';b.addEventListener('click',action);return b};
 const time=t=>{const d=new Date(t);return Number.isFinite(d.getTime())?d.toLocaleString(): 'Not recorded'};
 const title=(text)=>make('h2','cbt-section-title',text);
 const text=(s)=>make('p','cbt-muted',s);
 const card=()=>make('section','cbt-card');
 const chip=(s)=>make('span','cbt-chip cbt-status-'+s,LABELS[s]||'Unknown');
 const hash=s=>typeof s==='string'?s.slice(0,12):'Unknown';
 const tabNames=['Overview','Roadmap','Builds','History'];
 let active='Overview',last=null,busy=false,stopped=false,failed=false,query='',filter='',timer;
 const opened=new Set(),closed=new Set();
 let taskId=null,roadmapScroll=0,restoreTaskId=null;
 root.classList.add('cbt');root.replaceChildren();
 // Local, fixed SVG geometry: same outline vocabulary as Compass's Lucide icons.
 const glyphs={compass:[['circle',{cx:12,cy:12,r:10}],['path',{d:'m16.24 7.76-2.12 6.36-6.36 2.12 2.12-6.36 6.36-2.12z'}]],back:[['path',{d:'m15 18-6-6 6-6'}]],refresh:[['path',{d:'M20 7v5h-5 M20 12a8 8 0 1 0-2.34 5.66'}]],settings:[['circle',{cx:12,cy:12,r:3}],['path',{d:'M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9l2.2 2.2m9.8 9.8 2.2 2.2m0-14.2-2.2 2.2m-9.8 9.8-2.2 2.2'}]],Overview:[['circle',{cx:12,cy:12,r:10}],['path',{d:'m16.24 7.76-2.12 6.36-6.36 2.12 2.12-6.36 6.36-2.12z'}]],Roadmap:[['rect',{x:5,y:4,width:14,height:17,rx:2}],['path',{d:'M9 4V2h6v2M9 10l1 1 2-2m1 2h3m-7 5 1 1 2-2m1 2h3'}]],Builds:[['circle',{cx:6,cy:5,r:2}],['circle',{cx:6,cy:19,r:2}],['circle',{cx:18,cy:6,r:2}],['path',{d:'M6 7v10m12-9c0 5-5 7-12 7'}]],History:[['path',{d:'M3 12a9 9 0 1 1 3 6.7M3 5v7h7m2-5v5l3 2'}]]};
 const icon=name=>{const ns='http://www.w3.org/2000/svg',s=document.createElementNS(ns,'svg');for(const [k,val] of Object.entries({viewBox:'0 0 24 24',width:'22',height:'22',fill:'none',stroke:'currentColor','stroke-width':'1.9','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'}))s.setAttribute(k,val);for(const [tag,attrs] of glyphs[name]||[]){const el=document.createElementNS(ns,tag);for(const [k,val] of Object.entries(attrs))el.setAttribute(k,String(val));s.append(el)}return s};
 const iconButton=(name,label,action,cls='cbt-icon')=>{const b=button('',action,cls);b.setAttribute('aria-label',label);add(b,icon(name));return b};
 const bar=make('header','cbt-header'),brand=make('div','cbt-brand');
 const mark=exit?iconButton('compass','Back to Compass Personal',exit,'cbt-mark cbt-back'):make('span','cbt-mark');if(!exit)add(mark,icon('compass'));add(bar,mark);
 const state=make('div','cbt-connection','Connecting to HYPRBOX');state.setAttribute('role','status');
 add(brand,make('h1','','Build Tracker'),state);add(bar,brand);
 const tools=make('div','cbt-actions');
 const refresh=iconButton('refresh','Refresh build evidence',()=>void refreshNow());add(tools,refresh);
 if(settings)add(tools,iconButton('settings','Tracker connection settings',settings));
 add(bar,tools);add(root,bar);
 const main=make('main','cbt-scroll');main.tabIndex=0;
 const content=make('div','cbt-content');add(main,content);add(root,main);
 const tabs=make('nav','cbt-tabs');tabs.setAttribute('aria-label','Build tracker sections');const dock=make('div','cbt-dock');add(tabs,dock);add(root,tabs);
 const tabButtons=tabNames.map(n=>{const b=button('',()=>select(n),'cbt-tab');b.setAttribute('aria-label',n);add(b,icon(n),make('span','cbt-tab-label',n));add(dock,b);return b});
 function select(n){taskId=null;restoreTaskId=null;active=n;main.scrollTop=0;render()}
 function openTask(id){roadmapScroll=main.scrollTop;taskId=String(id);render();main.scrollTop=0;content.querySelector('[data-task-heading]')?.focus({preventScroll:true})}
 function backToRoadmap(){restoreTaskId=taskId;taskId=null;render();main.scrollTop=roadmapScroll;const row=[...content.querySelectorAll('[data-task-id]')].find(el=>el.dataset.taskId===restoreTaskId);row?.focus({preventScroll:true});restoreTaskId=null}
 function syncTabs(){tabButtons.forEach((b,i)=>{const on=tabNames[i]===active;b.setAttribute('aria-current',on?'page':'false');b.classList.toggle('cbt-selected',on)})}
 function sectionDetails(key,label,body,forceOpen=false){const d=make('details','cbt-card cbt-details');const sum=make('summary','',label);add(d,sum,body);d.open=forceOpen||opened.has(key)||(!closed.has(key)&&false);d.addEventListener('toggle',()=>{if(d.open){opened.add(key);closed.delete(key)}else{opened.delete(key);closed.add(key)}});return d}
 function counts(){const tasks=last.roadmap.flatMap(g=>g.items);return {tasks,total:tasks.length,counts:Object.fromEntries(Object.keys(LABELS).map(s=>[s,tasks.filter(t=>t.status===s).length]))}}
 function overview(){const {total,counts:c}=counts(),box=card();add(box,make('div','cbt-kicker','CORE 2.0 ROADMAP'),make('div','cbt-big',c.V+' / '+total),text('Verified requirements'),make('progress','cbt-progress'));const prog=box.querySelector('progress');prog.max=Math.max(1,total);prog.value=c.V;prog.setAttribute('aria-label','Completed requirements');
 const grid=make('div','cbt-metrics');for(const s of Object.keys(LABELS)){const b=button('',()=>{filter=s;query='';select('Roadmap')},'cbt-metric cbt-status-'+s);add(b,make('strong','',c[s]),make('span','',LABELS[s]));add(grid,b)}add(box,grid);add(content,box);
 const hold=card();add(hold,make('strong','cbt-amber',last.financeHold?'Finance deployment on hold':'Finance deployment status'),text('Personal first · Separate Finance approval required.'));add(content,hold);
 const host=card(),h=last.host||{};add(host,title(h.name||'Host'),text((h.cpu||'CPU unknown')+' · '+(h.threads??'–')+' threads'),make('strong','',Number.isFinite(h.ramFree)?(h.ramFree/1073741824).toFixed(1)+' GiB RAM free':'RAM unavailable'));add(content,host);
 add(content,title('Recent activity'));const list=last.history||[];if(!list.length)add(content,text('No activity recorded.'));for(const e of list.slice(0,2))add(content,eventCard(e,false));add(content,button('View all history',()=>select('History')));
 }
 function roadmap(){const controls=make('div','cbt-filters');const input=make('input','cbt-input');input.type='search';input.placeholder='Search tasks';input.setAttribute('aria-label','Search roadmap');input.value=query;const sel=make('select','cbt-input');sel.setAttribute('aria-label','Filter roadmap by status');for(const [v,l] of [['','All statuses'],...Object.entries(LABELS)]){const o=make('option','',l);o.value=v;add(sel,o)}sel.value=filter;add(controls,input,sel);add(content,controls);const list=make('div','cbt-list');add(content,list);const draw=()=>{list.replaceChildren();const q=query.trim().toLowerCase();let matches=0;for(const g of last.roadmap){const items=g.items.filter(t=>(!filter||t.status===filter)&&(!q||(t.id+' '+t.title+' '+g.section+' '+(t.note||'')).toLowerCase().includes(q)));if(!items.length)continue;matches+=items.length;const body=make('div','cbt-task-list');for(const t of items){const row=button('',()=>openTask(t.id),'cbt-task cbt-task-link'),desc=make('span','cbt-task-desc');row.dataset.taskId=String(t.id);add(desc,make('strong','',t.title),make('small','cbt-muted',String(t.id)));add(row,desc,chip(t.status),make('span','cbt-chevron','›'));add(body,row)}const done=g.items.filter(t=>t.status==='V').length;add(list,sectionDetails('roadmap:'+g.section,g.section+' · '+done+'/'+g.items.length,body,!!q||!!filter))}if(!matches)add(list,text('No matching tasks.'))};input.addEventListener('input',()=>{query=input.value;draw()});sel.addEventListener('change',()=>{filter=sel.value;draw()});draw()}
 function taskPage(){
  const group=last.roadmap.find(g=>g.items.some(t=>String(t.id)===taskId));
  const task=group?.items.find(t=>String(t.id)===taskId);
  const page=make('section','cbt-task-page');page.dataset.testid='tracker-task-page';
  const back=button('‹ Roadmap',backToRoadmap,'cbt-task-back');back.setAttribute('aria-label','Back to roadmap');add(page,back);
  const heading=make('h2','cbt-task-heading',task?.title||'Task unavailable');heading.tabIndex=-1;heading.dataset.taskHeading='true';add(page,heading);
  if(!task){add(page,text('This task is no longer in the latest roadmap. Return to the list.'));add(content,page);return}
  add(page,make('p','cbt-muted',group.section+' · '+task.id),chip(task.status));
  const evidence=make('section','cbt-task-section');add(evidence,title('Latest evidence'),text(task.note||'No evidence recorded.'),make('small','cbt-muted','Updated: '+time(task.updatedAt)));add(page,evidence);
  const historySection=make('section','cbt-task-section');add(historySection,title('Task history'),text('Matching events in the latest 100 activity entries.'));
  const events=(last.history||[]).filter(e=>e.id!=null&&String(e.id)===taskId);
  if(!events.length)add(historySection,text('No matching activity in the current history window.'));
  for(const e of events){const row=make('div','cbt-task-event');add(row,make('strong','',e.type==='task-status'?'Status changed':e.type==='task-added'?'Task added':e.type==='task-note'?'Task note':'Activity'),make('small','cbt-muted',time(e.at)));if(e.status)add(row,text((e.from?(LABELS[e.from]||e.from)+' → ':'')+(LABELS[e.status]||'Unknown')));if(e.note)add(row,text(e.note));add(historySection,row)}
  add(page,historySection);add(content,page);
 }
 function builds(){add(content,title('Repositories'));for(const r of last.repos||[]){const c=card(),l=r.local||{},ci=r.ci||{},remote=r.remote||{};add(c,title(r.name),text('Local commit · '+hash(l.head)),text(l.head?(l.staged??0)+' staged · '+(l.modified??0)+' modified · '+(l.untracked??0)+' untracked':l.reason||'Local status unavailable'),text('Remote main · '+(remote.available?hash(remote.main):remote.reason||'Unavailable')),text('CI · '+(ci.available?[ci.name,ci.status,ci.conclusion].filter(Boolean).join(' · '):ci.reason||'Unavailable')));if(ci.sha)add(c,text('CI commit · '+hash(ci.sha)));const b=make('div','cbt-task-list');for(const x of r.candidates||[]){const row=make('div','cbt-task'),d=make('div','cbt-task-desc');const a=make('a','',x.name);if(['market-compass-ios','financial-advisor'].includes(r.slug)){a.href='https://github.com/HYPRMANZERO/'+r.slug+'/tree/'+encodeURIComponent(x.name);a.target='_blank';a.rel='noopener noreferrer'}add(d,a,text(x.source||'Unknown source'));add(row,d,make('span','cbt-hash',hash(x.sha)));add(b,row)}add(c,sectionDetails('branches:'+r.slug,'Candidate branches · '+(r.candidates||[]).length,b));add(content,c)}}
 function eventCard(e,detail=true){const body=make('div','cbt-event'),label=e.type==='build-observed'?'Build observed':e.type==='task-status'?'Task status changed':e.type==='task-added'?'Task added':e.type==='task-note'?'Task note':String(e.type||'Activity');if(e.title)add(body,make('strong','',e.title));if(e.status)add(body,text((e.from?LABELS[e.from]+' → ':'')+(LABELS[e.status]||e.status)));if(e.note)add(body,text(e.note));for(const x of e.changes||[])add(body,text(x));if(detail)return sectionDetails('history:'+e.at+':'+(e.id||e.type),label+' · '+time(e.at),body);const c=card();add(c,make('strong','',label),make('small','cbt-muted',time(e.at)));if(e.title)add(c,text(e.title));else if(e.changes?.length)add(c,text(e.changes[0]));return c}
 function history(){add(content,title('Activity history'),text('Persistent task and build observations. Latest 100 entries.'));if(last.historyError)add(content,text(last.historyError));for(const e of last.history||[])add(content,eventCard(e));if(!last.history?.length)add(content,text('No history recorded.'))}
 function updateState(){const stale=failed||!last||Date.now()-Date.parse(last.checkedAt)>300000;state.classList.toggle('cbt-stale',stale);state.textContent=last?(stale?'Stale · ':'Live · ')+new Date(last.checkedAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):failed?'Private tracker unavailable. Check Tailscale.':'Connecting to HYPRBOX';refresh.disabled=busy}
 function render(){syncTabs();updateState();content.replaceChildren();if(!last){const c=card();add(c,title(failed?'Connection unavailable':'Connecting'),text('The tracker is read-only and requires your authorised Tailscale connection.'));if(standaloneUrl){const a=make('a','cbt-button','Open standalone tracker');a.href=standaloneUrl;a.target='_blank';a.rel='noopener noreferrer';add(c,a)}add(content,c);return}if(active==='Roadmap'&&taskId!==null){taskPage();return}({Overview:overview,Roadmap:roadmap,Builds:builds,History:history}[active])()}
 async function refreshNow(){if(busy||stopped)return;busy=true;updateState();try{const x=await load();if(stopped)return;if(!x||!Array.isArray(x.roadmap)||!Number.isFinite(Date.parse(x.checkedAt)))throw Error('Invalid tracker response');const previous=last;last=x;failed=false;const editing=active==='Roadmap'&&content.contains(document.activeElement)&&['INPUT','SELECT'].includes(document.activeElement?.tagName||'');if(!editing&&(!previous||JSON.stringify(previous)!==JSON.stringify(x))){const focused=content.contains(document.activeElement);const oldScroll=main.scrollTop;render();main.scrollTop=oldScroll;if(focused&&taskId!==null)content.querySelector('[data-task-heading]')?.focus({preventScroll:true})}}catch{if(!stopped){failed=true;if(!last)render()}}finally{busy=false;if(!stopped)updateState()}}
 render();void refreshNow();timer=setInterval(()=>{if(!document.hidden)void refreshNow()},15000);
 return ()=>{stopped=true;clearInterval(timer);root.replaceChildren();root.classList.remove('cbt')};
}
