import { overdueWhere, utcToday } from "../shared/due";
import type { Request, Router } from "express";
import { mentionedEmails } from "../shared/mentions";
import type { Prisma } from "../generated/prisma/client";
import { attachmentMime, attachmentName } from "./attachment-validation";
import { attachmentQuota, receiveUpload, reserveUpload, uploadRateLimit } from "./upload-limits";
import { z } from "zod";
import { filterInput, id, ticketInput, ticketPatch, type Filters } from "../shared/model";
import { activity, check, db, editors, notify, param, person, projectAccess, scope, takePage, ticketAccess, ticketRelations, type Tx } from "./core";

const patchInput=ticketPatch;
type Patch=z.infer<typeof patchInput>;
const commentInput=z.object({body:z.string().trim().min(1).max(12000)});
const linkKinds=z.enum(["blocks","blocked by","relates to"]);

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
async function mentions(tx:Tx,ticketId:number,body:string,actorId:number) {
  const emails=mentionedEmails(body);
  const users=await tx.user.findMany({where:{email:{in:emails}},select:{id:true}});
  await notify(tx,ticketId,users.map(user=>user.id),"mention","Mentioned you in a comment",actorId);
}
function csv(value:unknown) {
  let str=String(value ?? "");
  if(/^[\s]*[=+@-]|^[\t\r\n]/.test(str)) str="'"+str;
  return '"'+str.replaceAll('"','""')+'"';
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
  api.get("/projects/:projectId/export",async(req,res)=>{
    const project=await projectAccess(req.actor,param(req.params.projectId));
    res.set({"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="'+project.key+'.csv"'});
    res.write("ID,Title,Description,Type,Status,Priority,Assignee,Reporter,Labels,Due date,Estimate\r\n");
    let cursor=0;
    while(!res.destroyed) {
      const batch=await db.ticket.findMany({where:{projectId:project.id,id:{gt:cursor},project:scope(req.actor)},include:ticketRelations,orderBy:{id:"asc"},take:200});
      if(!batch.length) break;
      for(const item of batch) res.write([project.key+"-"+item.number,item.title,item.description,item.type,item.status,item.priority,item.assignee?.name,item.reporter.name,item.labels.map(l=>l.name).join("; "),item.dueDate?.toISOString().slice(0,10),item.estimate].map(csv).join(",")+"\r\n");
      cursor=batch[batch.length-1].id;
    }
    res.end();
  });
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
  api.post("/tickets/:ticketId/comments",async(req,res)=>{
    editors(req);
    const ticketId=param(req.params.ticketId);
    const {body}=commentInput.parse(req.body);
    const comment=await db.$transaction(async tx=>{
      await ticketAccess(req.actor,ticketId,true,tx);
      const result=await tx.comment.create({data:{body,ticketId,authorId:req.actor.id},include:{author:{select:person}}});
      const watches=await tx.watch.findMany({where:{ticketId}});
      await notify(tx,ticketId,watches.map(w=>w.userId),"comment","A watched ticket has a new comment",req.actor.id);
      await mentions(tx,ticketId,body,req.actor.id);
      await activity(tx,req.actor.id,"Added comment",{commentId:result.id},ticketId);
      return result;
    });
    res.status(201).json(comment);
  });
  async function ownedComment(tx:Tx,req:Request,ticketId:number) {
    editors(req);
    await ticketAccess(req.actor,ticketId,true,tx);
    const id=param(req.params.commentId);
    const comment=await tx.comment.findFirst({where:{id,ticketId}});
    check(comment,404,"Comment not found.");
    check(comment.authorId===req.actor.id || req.actor.role==="Admin",403,"Only the author or an admin can manage this comment.");
    return id;
  }
  api.route("/tickets/:ticketId/comments/:commentId").patch(async(req,res)=>{
    const ticketId=param(req.params.ticketId);
    await db.$transaction(async tx=>{
      const id=await ownedComment(tx,req,ticketId);
      const {body}=commentInput.parse(req.body);
      await tx.comment.update({where:{id},data:{body}});
      await mentions(tx,ticketId,body,req.actor.id);
      await activity(tx,req.actor.id,"Edited comment",{commentId:id},ticketId);
    });
    res.sendStatus(204);
  }).delete(async(req,res)=>{
    const ticketId=param(req.params.ticketId);
    await db.$transaction(async tx=>{
      const id=await ownedComment(tx,req,ticketId);
      await tx.comment.delete({where:{id}});
      await activity(tx,req.actor.id,"Deleted comment",{commentId:id},ticketId);
    });
    res.sendStatus(204);
  });
  api.put("/tickets/:ticketId/watch",async(req,res)=>{
    editors(req);
    const ticketId=param(req.params.ticketId);
    const {enabled}=z.object({enabled:z.boolean()}).parse(req.body);
    const key={ticketId,userId:req.actor.id};
    await db.$transaction(async tx=>{
      await ticketAccess(req.actor,ticketId,true,tx);
      const existing=await tx.watch.findUnique({where:{ticketId_userId:key}});
      if(enabled===!!existing)return;
      if(enabled) await tx.watch.create({data:key});
      else await tx.watch.delete({where:{ticketId_userId:key}});
      await activity(tx,req.actor.id,enabled?"Started watching":"Stopped watching",{userId:req.actor.id},ticketId);
    });
    res.sendStatus(204);
  });
  api.route("/tickets/:ticketId/links").post(async(req,res)=>{
    editors(req);
    const sourceId=param(req.params.ticketId);
    const {targetId,kind}=z.object({targetId:id,kind:linkKinds}).parse(req.body);
    await db.$transaction(async tx=>{
      const source=await ticketAccess(req.actor,sourceId,true,tx);
      check(targetId!==source.id && await tx.ticket.findFirst({where:{id:targetId,projectId:source.projectId}}),400,"Select another ticket in this project.");
      const link=kind==="blocked by"?{sourceId:targetId,targetId:source.id,kind:"blocks"}:
        kind==="relates to"?{sourceId:Math.min(source.id,targetId),targetId:Math.max(source.id,targetId),kind}:
        {sourceId:source.id,targetId,kind};
      await tx.ticketLink.create({data:link});
      await activity(tx,req.actor.id,"Linked ticket",{targetId,kind},source.id);
      await activity(tx,req.actor.id,"Linked ticket",{targetId:source.id,kind:kind==="blocks"?"blocked by":kind==="blocked by"?"blocks":kind},targetId);
    });
    res.sendStatus(204);
  }).delete(async(req,res)=>{
    editors(req);
    const ticketId=param(req.params.ticketId);
    const link=z.object({sourceId:id,targetId:id,kind:linkKinds}).parse(req.body);
    await db.$transaction(async tx=>{
      const ticket=await ticketAccess(req.actor,ticketId,true,tx);
      check(link.sourceId===ticket.id||link.targetId===ticket.id,404,"Link not found.");
      check((await tx.ticketLink.deleteMany({where:link})).count,404,"Link not found.");
      await activity(tx,req.actor.id,"Removed ticket link",link,link.sourceId);
      await activity(tx,req.actor.id,"Removed ticket link",link,link.targetId);
    });
    res.sendStatus(204);
  });
  api.post("/tickets/:ticketId/attachments",async(req,_res,next)=>{
    editors(req);
    await ticketAccess(req.actor,param(req.params.ticketId),true);
    next();
  },uploadRateLimit,async(req,res)=>{
    const release=reserveUpload(req.actor.id);
    try {
      await receiveUpload(req,res);
      const ticketId=param(req.params.ticketId),file=req.file;
      check(file,400,"Choose a file to upload.");
      const mime=await attachmentMime(file.buffer);
      check(mime,415,"Upload a valid PNG, JPEG, or PDF file. Images must be 16 megapixels or smaller.");
      check(file.mimetype==="application/octet-stream" || file.mimetype===mime,415,"The declared file type does not match the attachment.");
      if(res.destroyed)return;
      await db.$transaction(async tx=>{
        const ticket=await ticketAccess(req.actor,ticketId,true,tx);
        const usage=await tx.attachment.aggregate({_sum:{size:true},where:{ticket:{projectId:ticket.projectId}}});
        check((usage._sum.size??0)+file.size<=attachmentQuota,413,"This project has reached its attachment storage limit.");
        const attachment=await tx.attachment.create({data:{ticketId,name:attachmentName(file.originalname,mime),mime,data:new Uint8Array(file.buffer),size:file.size}});
        await activity(tx,req.actor.id,"Uploaded attachment",{name:attachment.name},ticketId);
      });
      res.sendStatus(204);
    } finally {
      release();
    }
  });
  api.delete("/attachments/:attachmentId",async(req,res)=>{
    editors(req);
    const id=param(req.params.attachmentId);
    await db.$transaction(async tx=>{
      const file=await tx.attachment.findFirst({where:{id,ticket:{project:scope(req.actor)}},select:{ticketId:true,name:true}});
      check(file,404,"Attachment not found.");
      await ticketAccess(req.actor,file.ticketId,true,tx);
      await tx.attachment.delete({where:{id}});
      await activity(tx,req.actor.id,"Removed attachment",{attachmentId:id,name:file.name},file.ticketId);
    });
    res.sendStatus(204);
  });
  api.get("/attachments/:attachmentId",async(req,res)=>{
    const file=await db.attachment.findFirst({where:{id:param(req.params.attachmentId),ticket:{project:scope(req.actor)}}});
    check(file,404,"Attachment not found.");
    res.attachment(attachmentName(file.name,file.mime)).type(file.mime).send(Buffer.from(file.data));
  });
}
