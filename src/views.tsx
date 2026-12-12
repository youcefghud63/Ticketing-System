import { lazy, Suspense, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Activity, ArrowUpRight, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, CircleDot, Plus, Timer, Trash2 } from "lucide-react";
import { noticeTypes, priorities, projectInput, projectPatch, roles, statuses } from "../shared/model";
import { dateOnly, formatDate, formatTime, manager, ref, useAction, useApi, type Audit, type Label, type Metric, type Project, type Ticket, type User } from "./api";
import { Avatar, Empty, ErrorText, IconButton, Loading, Modal, Options, StatusIcon, TypeIcon } from "./ui";

export function Personal(){
  const result=useApi<Record<"mine"|"overdue"|"updated"|"mentions",Ticket[]>>("/me/work");
  const sections=[["mine","Assigned to me",CircleDot],["overdue","Overdue",Timer],["updated","Recently updated",Activity],["mentions","Mentions",ArrowUpRight]] as const;
  return <main className="page"><header className="page-heading"><h1>My Work</h1><p>Your assignments and activity across projects.</p></header>{result.isPending?<Loading/>:result.error?<ErrorText error={result.error}/>:<div className="work-grid">{sections.map(([key,label,Icon])=><section className="panel" key={key}><h2><Icon size={17}/>{label}</h2>{result.data?.[key].length?result.data[key].map((ticket,index)=><Link className="work-row" to={"/tickets/"+ticket.id} key={ticket.id+":"+index}><TypeIcon type={ticket.type}/><small>{ref(ticket)}</small><span>{ticket.title}</span><StatusIcon status={ticket.status}/></Link>):<Empty title={key==="overdue"?"You’re up to date":"No tickets here yet"}/>}</section>)}</div>}</main>;
}
const Bars=lazy(()=>import("./charts"));
const Lines=lazy(()=>import("./charts").then(module=>({default:module.Lines})));
export function Dashboard({project}:{project:Project}){
  const query=useApi<Metric[]>("/projects/"+project.id+"/metrics"), items=query.data??[];
  const finished=items.filter(item=>item.resolvedAt);
  const average=finished.length?finished.reduce((sum,item)=>sum+(+new Date(item.resolvedAt!)-+new Date(item.createdAt))/86400000,0)/finished.length:0;
  const group=(values:string[],key:(item:Metric)=>string)=>values.map(name=>({name,count:items.filter(item=>key(item)===name).length}));
  const people=[...new Set(items.map(item=>item.assignee?.name??"Unassigned"))].sort();
  const trend=Array.from({length:14},(_,index)=>{
    const day=new Date(Date.now()-(13-index)*86400000).toISOString().slice(0,10);
    return {name:formatDate(day),Created:items.filter(item=>dateOnly(item.createdAt)===day).length,Resolved:items.filter(item=>dateOnly(item.resolvedAt)===day).length};
  });
  return <main className="page"><header className="page-heading"><h1>Project dashboard</h1><p>{project.name}</p></header>
    {query.isPending?<Loading/>:query.error?<ErrorText error={query.error}/>:!items.length?<Empty title="Create a ticket to see project metrics"><Link to={"/projects/"+project.id+"/board"}>Open board</Link></Empty>:<>
      <div className="stats"><section className="panel"><CircleDot size={18}/><div><small>Total tickets</small><strong>{items.length}</strong></div></section><section className="panel"><CheckCircle2 size={18}/><div><small>Resolved</small><strong>{finished.length}</strong></div></section><section className="panel"><Timer size={18}/><div><small>Average resolution time</small><strong>{finished.length?average.toFixed(1)+" days":"—"}</strong></div></section></div>
      <div className="work-grid"><section className="panel chart"><h2>Tickets by status</h2><Suspense fallback={<Loading/>}><Bars data={group([...statuses],item=>item.status)}/></Suspense></section><section className="panel chart"><h2>Tickets by priority</h2><Suspense fallback={<Loading/>}><Bars data={group([...priorities],item=>item.priority)}/></Suspense></section><section className="panel chart"><h2>Tickets by assignee</h2><Suspense fallback={<Loading/>}><Bars data={group(people,item=>item.assignee?.name??"Unassigned")}/></Suspense></section><section className="panel chart"><h2>Created vs. resolved · Last 14 days</h2><Suspense fallback={<Loading/>}><Lines data={trend} keys={["Created","Resolved"]}/></Suspense></section></div>
    </>}
  </main>;
}
export function Sprints({project,user,sprint,select}:{project:Project;user:User;sprint:number|null;select:(id:number|null)=>void}){
  const [create,setCreate]=useState(false),action=useAction(), current=project.sprints.find(item=>item.id===sprint);
  const query=useApi<Metric[]>("/projects/"+project.id+"/metrics",!!current);
  const data=current?burndown(current,query.data?.filter(item=>item.sprintId===current.id)??[]):[];
  const writable=manager(user)&&!project.archived;
  return <section className="sprints-section">
    <div className="between"><h2>Project sprints</h2>{writable&&<button className="button primary" onClick={()=>setCreate(true)}><Plus size={16}/> New sprint</button>}</div>
    {project.sprints.length?<div className="sprint-cards">{project.sprints.map(item=><button className={"sprint-card "+(item.id===sprint?"chosen":"")} key={item.id} onClick={()=>select(item.id===sprint?null:item.id)}><strong>{item.name}</strong><span className="tag">{item.status}</span><small><CalendarDays size={14}/>{formatDate(item.startsAt)} – {formatDate(item.endsAt)}</small></button>)}</div>:<Empty title="No sprints yet"/>}
    {current&&<div className="panel chart sprint-chart"><div className="between"><h2>{current.name} burndown</h2>{writable&&current.status!=="Completed"&&<button className="button" onClick={()=>void action("/sprints/"+current.id,"PATCH",{status:current.status==="Planned"?"Active":"Completed"},current.status==="Planned"?"Sprint started":"Sprint completed")}>{current.status==="Planned"?"Start sprint":"Complete sprint"}</button>}</div>
      {query.isPending?<Loading/>:query.error?<ErrorText error={query.error}/>:<Suspense fallback={<Loading/>}><Lines data={data} keys={["Remaining points","Ideal"]}/></Suspense>}
    </div>}
    {create&&<Modal title="New sprint" close={()=>setCreate(false)}><form className="dialog-content form-stack" onSubmit={async e=>{e.preventDefault();if(await action("/projects/"+project.id+"/sprints","POST",Object.fromEntries(new FormData(e.currentTarget)),"Sprint created"))setCreate(false)}}><label>Name<input name="name" autoFocus required maxLength={80}/></label><div className="fields"><label>Start date<input type="date" name="startsAt" required/></label><label>End date<input type="date" name="endsAt" required/></label></div><button className="button primary">Create sprint</button></form></Modal>}
  </section>;
}
function burndown(sprint:Project["sprints"][number],items:Metric[]){
  const start=+new Date(dateOnly(sprint.startsAt)), end=+new Date(dateOnly(sprint.endsAt));
  const days=Math.max(1,Math.round((end-start)/86400000)), total=items.reduce((sum,item)=>sum+(item.estimate??0),0), steps=Math.min(days,60);
  return Array.from({length:steps+1},(_,index)=>{
    const day=start+Math.round(days*index/steps)*86400000, date=new Date(day).toISOString().slice(0,10);
    const remaining=items.filter(item=>!item.resolvedAt||dateOnly(item.resolvedAt)>date).reduce((sum,item)=>sum+(item.estimate??0),0);
    return {name:formatDate(date),...(day<=Date.now()?{"Remaining points":remaining}:{}),Ideal:Math.round(total*(1-index/steps))};
  });
}
export function Preferences({theme,setTheme}:{theme:string;setTheme:(theme:string)=>void}){
  const query=useApi<Record<string,boolean>>("/preferences"),action=useAction();
  const names={assignment:"Ticket assignments",mention:"Mentions in comments",comment:"Comments on watched tickets",status:"Ticket status changes",due:"Upcoming due dates"};
  return <main className="page"><header className="page-heading"><h1>Settings</h1><p>Manage your Orbit preferences.</p></header><section className="panel settings-panel"><h2>Appearance</h2><label>Color theme<select value={theme} onChange={e=>setTheme(e.target.value)}><option value="system">Follow system</option><option value="light">Light</option><option value="dark">Dark</option></select></label></section><section className="panel settings-panel"><h2>In-app notifications</h2>{query.isPending?<Loading/>:query.error?<ErrorText error={query.error}/>:noticeTypes.map(kind=><label className="toggle-label" key={kind}>{names[kind]}<input type="checkbox" checked={query.data?.[kind]!==false} onChange={e=>void action("/preferences","PATCH",{[kind]:e.target.checked},"Preferences updated")}/></label>)}</section></main>;
}
export function ProjectSettings({project,user,onSaved}:{project?:Project;user:User;onSaved?:()=>void}){
  const people=useApi<Pick<User,"id"|"name">[]>("/people"),action=useAction(),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [membershipDraft,setMembershipDraft]=useState<Record<number,boolean>>({});
  const existing=new Set(project?.members.map(member=>member.user.id));
  const picker=new Map(people.data?.map(person=>[person.id,person]));
  for(const member of project?.members??[]) picker.set(member.user.id,member.user);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();const fields=new FormData(event.currentTarget);
    const changes=Object.entries(membershipDraft).map(([id,selected])=>({id:Number(id),selected}));
    const add=changes.filter(item=>item.selected).map(item=>item.id);
    const remove=changes.filter(item=>!item.selected).map(item=>item.id);
    const input=project
      ? projectPatch.safeParse({...Object.fromEntries(fields),...(changes.length?{memberChanges:{add,remove}}:{})})
      : projectInput.safeParse({...Object.fromEntries(fields),memberIds:add});
    if(!input.success){setError(input.error.issues[0].message);return}
    setError("");setBusy(true);
    if(await action(project?"/projects/"+project.id:"/projects",project?"PATCH":"POST",input.data,project?"Project updated":"Project created")) {
      setMembershipDraft({});
      onSaved?.();
    }
    setBusy(false);
  }
  return <div className={project?"project-settings":"dialog-content"}>
    {project&&<header className="page-heading"><h1>Project settings</h1><p>{project.name}</p></header>}
    <form className={"form-stack "+(project?"panel settings-panel":"")} onSubmit={submit}>
      <div className="fields"><label>Name<input name="name" required maxLength={80} defaultValue={project?.name}/></label><label>Short key<input name="key" required pattern="[A-Z][A-Z0-9]{1,7}" placeholder="WEB" maxLength={8} defaultValue={project?.key}/></label></div>
      <label>Description<textarea name="description" rows={3} maxLength={4000} defaultValue={project?.description}/></label><label>Project color<input name="color" type="color" defaultValue={project?.color??"#7662de"}/></label>
      <fieldset><legend>Project members</legend>
        {people.error?<ErrorText error={people.error}/>:people.isPending?<Loading/>:null}
        <div className="check-list">{[...picker.values()].map(person=><label key={person.id}>
          <input type="checkbox" disabled={person.id===user.id}
            checked={person.id===user.id||(membershipDraft[person.id]??existing.has(person.id))}
            onChange={event=>{
              const selected=event.target.checked;
              setMembershipDraft(current=>{
                const next={...current};
                if(selected===existing.has(person.id)) delete next[person.id]; else next[person.id]=selected;
                return next;
              });
            }}/>
          <Avatar user={person}/>{person.name}</label>)}</div>
      </fieldset>
      {error&&<ErrorText error={new Error(error)}/>}<div className="form-actions"><button className="button primary" disabled={busy||(!project&&!people.data)}>{project?"Save project":"Create project"}</button></div>
    </form>
    {project&&<><section className="panel settings-panel"><h2>Labels</h2>{project.labels.map(label=><LabelForm key={label.id+label.name+label.color} project={project} label={label}/>)}{!project.archived&&<LabelForm project={project}/>}</section>
    <section className="panel settings-panel"><h2>{project.archived?"Restore project":"Archive project"}</h2><button className={"button "+(project.archived?"":"danger")} onClick={()=>{if(project.archived||window.confirm("Archive this project?"))void action("/projects/"+project.id,"PATCH",{archived:!project.archived},project.archived?"Project restored":"Project archived")}}>{project.archived?"Restore project":"Archive project"}</button></section></>}
  </div>;
}
function LabelForm({project,label}:{project:Project;label?:Label}){
  const action=useAction(),base="/projects/"+project.id+"/labels";
  return <form className="label-form" onSubmit={async e=>{e.preventDefault();const form=e.currentTarget;if(await action(label?base+"/"+label.id:base,label?"PATCH":"POST",Object.fromEntries(new FormData(form)),label?"Label updated":"Label added")&&!label)form.reset()}}>
    <input aria-label={label?"Label color":"New label color"} type="color" name="color" defaultValue={label?.color??"#7662de"} disabled={project.archived}/>
    <input aria-label={label?"Label name":"New label name"} name="name" maxLength={80} required defaultValue={label?.name} placeholder="New label" disabled={project.archived}/>
    {!project.archived&&<><button className="button">{label?"Save":"Add label"}</button>{label&&<IconButton label={"Delete "+label.name} onClick={()=>{if(window.confirm("Delete this label from the project?"))void action(base+"/"+label.id,"DELETE",undefined,"Label deleted")}}><Trash2 size={16}/></IconButton>}</>}
  </form>;
}
export function Admin(){
  const [tab,setTab]=useState("Users"),[page,setPage]=useState(1),action=useAction(),me=useApi<User>("/auth/me");
  const users=useApi<User[]>("/admin/users?page="+page,tab==="Users"),audit=useApi<Audit[]>("/admin/audit?page="+page,tab==="Audit log");
  const query=tab==="Users"?users:audit;
  return <main className="page"><header className="page-heading"><h1>Administration</h1><p>Manage workspace roles and review changes.</p></header>
    <div className="tabs">{["Users","Audit log"].map(item=><button key={item} className={tab===item?"active":""} onClick={()=>{setPage(1);setTab(item)}}>{item}</button>)}</div>
    {query.isPending?<Loading/>:query.error?<ErrorText error={query.error}/>:<section className="panel admin-panel">
      {tab==="Users"?users.data?.map(user=><div key={user.id} className="admin-row"><span className="inline"><Avatar user={user} size={32}/><span><strong>{user.name}</strong><small>{user.email}</small></span></span><select aria-label={"Role for "+user.name} value={user.role} disabled={user.id===me.data?.id} onChange={e=>void action("/admin/users/"+user.id,"PATCH",{role:e.target.value},"Role updated")}><Options values={roles}/></select></div>):audit.data?.map(item=><div key={item.id} className="admin-row"><div><strong>{item.action}</strong><small>{item.actor.name} · {formatTime(item.createdAt)}</small><details><summary>Change details</summary><pre>{JSON.stringify(item.detail,null,2)}</pre></details></div></div>)}
      {!query.data?.length&&<Empty title="No entries on this page"/>}
    </section>}
    {(page>1||query.data?.length===50)&&<div className="pagination"><IconButton label="Previous page" onClick={()=>setPage(page-1)} disabled={page===1}><ChevronLeft size={17}/></IconButton>Page {page}<IconButton label="Next page" onClick={()=>setPage(page+1)} disabled={query.data?.length!==50}><ChevronRight size={17}/></IconButton></div>}
  </main>;
}
