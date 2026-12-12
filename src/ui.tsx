import { useEffect, useRef, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Bug, Check, CheckCircle2, Circle, CircleDashed, CircleDot, CircleGauge, ChevronsUp, Equal, Inbox, LoaderCircle, Sparkles, SquareCheck, TrendingUp, X } from "lucide-react";
import type { User } from "./api";

const statusIcons={Backlog:CircleDashed,"To Do":Circle,"In Progress":CircleGauge,"In Review":CircleDot,Done:CheckCircle2};
const typeIcons={Bug,Feature:Sparkles,Task:SquareCheck,Improvement:TrendingUp};
const priorityIcons={Critical:ChevronsUp,High:ArrowUp,Medium:Equal,Low:ArrowDown};
export function StatusIcon({status}:{status:string}) {
  const Icon=statusIcons[status as keyof typeof statusIcons]??Circle;
  return <Icon className={"status-icon status-"+status.toLowerCase().replaceAll(" ","-")} size={16} aria-label={status}/>;
}
export function TypeIcon({type}:{type:string}) {
  const Icon=typeIcons[type as keyof typeof typeIcons]??SquareCheck;
  return <span className={"type-icon type-"+type.toLowerCase()} title={type}><Icon size={13} aria-label={type}/></span>;
}
export function PriorityIcon({priority}:{priority:string}) {
  const Icon=priorityIcons[priority as keyof typeof priorityIcons]??Equal;
  return <span className={"priority priority-"+priority.toLowerCase()} title={priority}><Icon size={16} aria-label={priority}/></span>;
}
export function Avatar({user,size=25}:{user:Pick<User,"id"|"name">|null;size?:number}) {
  const initials=user?.name.split(/\s+/).slice(0,2).map(part=>part[0]).join("")??"–";
  return <span className={"avatar avatar-"+((user?.id??0)%6)} style={{width:size,height:size}} title={user?.name??"Unassigned"} aria-label={user?.name??"Unassigned"}>{initials}</span>;
}
export function IconButton({label,children,onClick,disabled}:{label:string;children:ReactNode;onClick:()=>void;disabled?:boolean}) {
  return <button type="button" className="icon-button" aria-label={label} title={label} onClick={onClick} disabled={disabled}>{children}</button>;
}
export function Loading() {
  return <div className="loading" role="status"><LoaderCircle size={17}/> Loading…<div className="skeleton"/><div className="skeleton"/><div className="skeleton"/></div>;
}
export function Empty({title,children}:{title:string;children?:ReactNode}) {return <div className="empty"><Inbox size={30}/><strong>{title}</strong>{children}</div>}
export function ErrorText({error}:{error:unknown}) {return <p className="error" role="alert">{error instanceof Error?error.message:"Could not load this view."}</p>}
export function Modal({title,close,children,side=false}:{title:string;close:()=>void;children:ReactNode;side?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close()},[]);
  return <dialog ref={ref} className={side?"side-dialog":"modal"} aria-label={title} onCancel={event=>{event.preventDefault();close()}} onClick={event=>{if(event.target===event.currentTarget)close()}}>
    <div className="dialog-body"><header className="dialog-header"><strong>{title}</strong><IconButton label="Close" onClick={close}><X size={18}/></IconButton></header>{children}</div>
  </dialog>;
}
export function Toast({message,isError}:{message:string;isError:boolean}) {return <div className={"toast "+(isError?"error":"")} role={isError?"alert":"status"}>{isError?<X size={17}/>:<Check size={17}/>} {message}</div>}
export function Options({values}:{values:readonly string[]}) {return <>{values.map(value=><option key={value}>{value}</option>)}</>}
