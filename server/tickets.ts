import { overdueWhere, utcToday } from "../shared/due";
import type { Router } from "express";
import type { Prisma } from "../generated/prisma/client";
import { registerComments, registerLinks, registerWatches } from "./ticket-discussion";
import { registerAttachments, registerTicketExport } from "./ticket-files";
import { z } from "zod";
import { filterInput, id, ticketInput, ticketPatch, type Filters } from "../shared/model";
import { activity, check, db, editors, notify, param, person, projectAccess, scope, takePage, ticketAccess, ticketRelations, type Tx } from "./core";

const patchInput=ticketPatch;
type Patch=z.infer<typeof patchInput>;

export function filtersWhere(filters:Filters):Prisma.TicketWhereInput {
  const {labelId,due,...fields}=filters;
  const today=new Date(utcToday()), week=new Date(+today+7*86_400_000);
  return {...fields,...(labelId?{labels:{some:{id:labelId}}}:{}),...(due==="overdue"?{AND:overdueWhere()}:due?{dueDate:due==="none"?null:{gte:today,lte:week}}:{})};
}
async function relations(tx:Tx,projectId:number,input:Patch,ticketId?:number) {
  if(input.assigneeId) check(await tx.member.findUnique({where:{projectId_userId:{projectId,userId:input.assigneeId}}}),400,"Choose a project member.");
  if(input.sprintId) check(await tx.sprint.findFirst({where:{id:input.sprintId,projectId}}),400,"Choose a sprint from this project.");
  if(input.labelIds) check(await tx.label.count({where:{id:{in:input.labelIds},projectId}})===new Set(input.labelIds).size,400,"Choose labels from this project.");
  let parentId=input.parentId;
  while(parentId) {
    check(parentId!==ticketId,400,"A ticket cannot be its own ancestor.");
    const parent=await tx.ticket.findFirst({where:{id:parentId,projectId},select:{parentId:true}});
    check(parent,400,"Choose a parent ticket from this project.");
    parentId=parent.parentId;
  }
}
function split(input:Patch) {
  const {labelIds,dueDate,...fields}=input;
  return {labelIds,fields:{...fields,dueDate:dueDate===undefined?undefined:dueDate?new Date(dueDate):null}};
}
async function updateTicket(tx:Tx,ticketId:number,projectId:number,input:Patch,actorId:number,addLabelId?:number) {
  const previous=await tx.ticket.findUnique({where:{id:ticketId},include:{labels:true,watches:true}});
  check(previous?.projectId===projectId,404,"Ticket not found.");
  await relations(tx,projectId,input,ticketId);
  const {fields,labelIds}=split(input);
  const labels=labelIds ?? (addLabelId ? [...new Set([...previous.labels.map(label=>label.id),addLabelId])] : undefined);
  const changes: Record<string, unknown[]>={};
  for(const [field,value] of Object.entries(fields)) {
    const old=previous[field as keyof typeof previous];
    if(value!==undefined && JSON.stringify(old)!==JSON.stringify(value)) changes[field]=[old,value];
  }
  const oldLabels=previous.labels.map(label=>label.id).sort((a,b)=>a-b);
  if(labels && JSON.stringify(oldLabels)!==JSON.stringify([...new Set(labels)].sort((a,b)=>a-b))) changes.labels=[oldLabels,labels];
  const updated=await tx.ticket.update({where:{id:ticketId},data:{...fields,updatedAt:new Date(Math.max(Date.now(),previous.updatedAt.getTime()+1)),
    ...(labels?{labels:{set:[...new Set(labels)].map(id=>({id}))}}:{}),
    ...(changes.status?{resolvedAt:fields.status==="Done"?new Date():null}:{})
  },include:ticketRelations});
  if(Object.keys(changes).length) await activity(tx,actorId,"Updated ticket",JSON.parse(JSON.stringify(changes)),ticketId);
  if(changes.assigneeId && updated.assigneeId) await notify(tx,ticketId,[updated.assigneeId],"assignment","Assigned you to "+updated.title,actorId);
  if(changes.status) await notify(tx,ticketId,[...previous.watches.map(w=>w.userId),previous.reporterId,...(updated.assigneeId?[updated.assigneeId]:[])],"status",updated.title+" moved to "+updated.status,actorId);
  return updated;
}

export function registerTickets(api:Router) {
  api.get("/projects/:projectId/tickets",async(req,res)=>{
    const projectId=param(req.params.projectId);
    await projectAccess(req.actor,projectId);
    const page=takePage(req.query.page);
    const queries=Object.fromEntries(Object.entries(req.query).map(([key,value])=>[key,["labelId","assigneeId","sprintId"].includes(key)?param(value):value]));
    const where={projectId,project:scope(req.actor),...filtersWhere(filterInput.parse(queries))};
    const [tickets,total]=await db.$transaction([db.ticket.findMany({where,include:ticketRelations,orderBy:[{rank:"asc"},{id:"asc"}],skip:(page-1)*50,take:50}),db.ticket.count({where})]);
    res.json({tickets,total,page});
  });
  api.get("/projects/:projectId/ticket-candidates",async(req,res)=>{
    const projectId=param(req.params.projectId);
    await projectAccess(req.actor,projectId);
    const {q,after,exclude}=z.object({q:z.string().trim().max(100).default(""),after:z.coerce.number().int().nonnegative().default(0),exclude:z.coerce.number().int().positive().optional()}).parse(req.query);
    const ref=/^([a-z][a-z0-9]{1,7})-(\d{1,9})$/i.exec(q);
    const rows=await db.ticket.findMany({where:{projectId,project:scope(req.actor),id:{gt:after,not:exclude},
      ...(q?{OR:[{title:{contains:q}},...(ref?[{number:Number(ref[2]),project:{key:ref[1].toUpperCase()}}]:[])]}:{})},
      orderBy:{id:"asc"},take:51,select:{id:true,number:true,title:true}});
    const items=rows.slice(0,50);
    res.json({items,nextCursor:rows.length>50?items[49].id:null});
  });
  registerTicketExport(api);
  api.post("/projects/:projectId/tickets",async(req,res)=>{
    const projectId=param(req.params.projectId);
    const input=ticketInput.parse(req.body);
    const {fields,labelIds}=split(input);
    const result=await db.$transaction(async tx=>{
      await projectAccess(req.actor,projectId,true,tx);
      const project=await tx.project.update({where:{id:projectId},data:{sequence:{increment:1}}});
      await relations(tx,projectId,input);
      const ticket=await tx.ticket.create({data:{...fields,title:input.title,type:input.type,status:input.status,priority:input.priority,projectId,number:project.sequence,rank:project.sequence,reporterId:req.actor.id,labels:{connect:labelIds?.map(id=>({id}))},resolvedAt:input.status==="Done"?new Date():null},include:ticketRelations});
      await activity(tx,req.actor.id,"Created ticket",{title:ticket.title},ticket.id);
      if(ticket.assigneeId) await notify(tx,ticket.id,[ticket.assigneeId],"assignment","Assigned you to "+ticket.title,req.actor.id);
      return ticket;
    });
    res.status(201).json(result);
  });
  api.get("/tickets/:ticketId",async(req,res)=>{
    const ticketId=param(req.params.ticketId);
    const ticket=await db.ticket.findFirst({where:{id:ticketId,project:scope(req.actor)},include:{...ticketRelations,
      comments:{include:{author:{select:person}},orderBy:{id:"asc"}},attachments:{select:{id:true,name:true,mime:true,size:true}},
      activity:{include:{actor:{select:person}},orderBy:{id:"desc"}},watches:{where:{userId:req.actor.id}},
      parent:{select:{id:true,number:true,title:true}},subtasks:{select:{id:true,number:true,title:true}},
      outgoing:{include:{target:{select:{id:true,number:true,title:true}}}},incoming:{include:{source:{select:{id:true,number:true,title:true}}}}
    }});
    check(ticket,404,"Ticket not found.");
    res.json(ticket);
  });
  api.patch("/tickets/:ticketId",async(req,res)=>{
    editors(req);
    const id=param(req.params.ticketId);
    res.json(await db.$transaction(async tx=>{
      const ticket=await ticketAccess(req.actor,id,true,tx);
      const {expectedUpdatedAt,...changes}=ticketPatch.extend({expectedUpdatedAt:z.iso.datetime().optional()}).parse(req.body);
      check(!expectedUpdatedAt||ticket.updatedAt.toISOString()===expectedUpdatedAt,409,"This ticket changed. Review the latest version before editing again.");
      return updateTicket(tx,ticket.id,ticket.projectId,changes,req.actor.id);
    }));
  });
  api.post("/projects/:projectId/bulk",async(req,res)=>{
    editors(req);
    const projectId=param(req.params.projectId);
    const {ids,patch,remove,labelId}=z.object({ids:z.array(id).min(1).max(50),patch:patchInput.optional(),remove:z.boolean().optional(),labelId:id.optional()}).parse(req.body);
    await db.$transaction(async tx=>{
      await projectAccess(req.actor,projectId,true,tx);
      const tickets=await tx.ticket.findMany({where:{id:{in:ids},projectId}});
      check(tickets.length===new Set(ids).size,404,"Some tickets were not found in this project.");
      if(labelId) await relations(tx,projectId,{labelIds:[labelId]});
      for(const ticket of tickets) {
        if(remove) {
          await activity(tx,req.actor.id,"Deleted ticket",{projectId,number:ticket.number,title:ticket.title},ticket.id);
          await tx.ticket.delete({where:{id:ticket.id}});
        } else await updateTicket(tx,ticket.id,projectId,patch??{},req.actor.id,labelId);
      }
    },{timeout:15000});
    res.sendStatus(204);
  });
  api.post("/projects/:projectId/reorder",async(req,res)=>{
    editors(req);
    const projectId=param(req.params.projectId);
    const {ids}=z.object({ids:z.array(id).min(2).max(50)}).parse(req.body);
    await db.$transaction(async tx=>{
      await projectAccess(req.actor,projectId,true,tx);
      const rows=await tx.ticket.findMany({where:{projectId,id:{in:ids},status:"Backlog"},orderBy:[{rank:"asc"},{id:"asc"}]});
      check(rows.length===ids.length,400,"Reorder tickets from the project backlog.");
      const oldRanks=new Map(rows.map(row=>[row.id,row.rank]));
      for(const [index,id] of ids.entries()){
        const from=oldRanks.get(id)!, to=rows[index].rank;
        if(from===to)continue;
        await tx.ticket.update({where:{id},data:{rank:to}});
        await activity(tx,req.actor.id,"Changed backlog rank",{projectId,from,to},id);
      }
      await activity(tx,req.actor.id,"Reordered backlog",{projectId,ids});
    });
    res.sendStatus(204);
  });
  registerComments(api);
  registerWatches(api);
  registerLinks(api);
  registerAttachments(api);
}
