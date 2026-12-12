import { overdueWhere } from "../shared/due";
import type { Router } from "express";
import { mentionedEmails } from "../shared/mentions";
import { z } from "zod";
import { date, filterInput, name, noticeTypes } from "../shared/model";
import { activity, check, db, managers, notify, param, person, projectAccess, scope, takePage, ticketRelations } from "./core";

const sprintInput=z.object({name,startsAt:date,endsAt:date}).refine(input=>input.endsAt>=input.startsAt,"End date must be on or after the start date.");
export function registerWorkspace(api:Router) {
  api.post("/projects/:projectId/sprints",async(req,res)=>{
    managers(req);
    const projectId=param(req.params.projectId);
    const input=sprintInput.parse(req.body);
    const sprint=await db.$transaction(async tx=>{
      await projectAccess(req.actor,projectId,true,tx);
      const sprint=await tx.sprint.create({data:{projectId,name:input.name,startsAt:new Date(input.startsAt),endsAt:new Date(input.endsAt)}});
      await activity(tx,req.actor.id,"Created sprint",{projectId,sprintId:sprint.id,...input});
      return sprint;
    });
    res.status(201).json(sprint);
  });
  api.patch("/sprints/:sprintId",async(req,res)=>{
    managers(req);
    const id=param(req.params.sprintId);
    const {status}=z.object({status:z.enum(["Active","Completed"])}).parse(req.body);
    res.json(await db.$transaction(async tx=>{
      const current=await tx.sprint.findFirst({where:{id,project:scope(req.actor)}});
      check(current,404,"Sprint not found.");
      await projectAccess(req.actor,current.projectId,true,tx);
      check((current.status==="Planned"&&status==="Active") || (current.status==="Active"&&status==="Completed"),409,"This sprint cannot make that transition.");
      if(status==="Active") check(!await tx.sprint.findFirst({where:{projectId:current.projectId,status:"Active"}}),409,"Complete the active sprint before starting another.");
      const result=await tx.sprint.update({where:{id},data:{status,...(status==="Active"?{startedAt:new Date()}:{completedAt:new Date()})}});
      await activity(tx,req.actor.id,status==="Active"?"Started sprint":"Completed sprint",{sprint:current.name,projectId:current.projectId});
      return result;
    }));
  });
  api.get("/projects/:projectId/views",async(req,res)=>{
    const projectId=param(req.params.projectId);
    await projectAccess(req.actor,projectId);
    res.json(await db.savedView.findMany({where:{projectId,userId:req.actor.id,project:scope(req.actor)},orderBy:{name:"asc"}}));
  });
  api.post("/projects/:projectId/views",async(req,res)=>{
    const projectId=param(req.params.projectId);
    const {name:viewName,filters}=z.object({name,filters:filterInput}).parse(req.body);
    const key={projectId,userId:req.actor.id,name:viewName};
    res.json(await db.$transaction(async tx=>{
      await projectAccess(req.actor,projectId,false,tx);
      return tx.savedView.upsert({where:{userId_projectId_name:key},create:{...key,filters},update:{filters}});
    }));
  });
  api.delete("/views/:viewId",async(req,res)=>{
    check((await db.savedView.deleteMany({where:{id:param(req.params.viewId),userId:req.actor.id,project:scope(req.actor)}})).count,404,"View not found.");
    res.sendStatus(204);
  });
  api.get("/search",async(req,res)=>{
    const q=z.string().trim().min(1).max(100).parse(req.query.q), access=scope(req.actor);
    const ref=/^([a-z][a-z0-9]{1,7})-(\d{1,9})$/i.exec(q);
    const [tickets,projects,users]=await Promise.all([
      db.ticket.findMany({where:{project:access,OR:[{title:{contains:q}},{description:{contains:q}},...(ref?[{number:Number(ref[2]),project:{key:ref[1].toUpperCase(),...access}}]:[])]},include:ticketRelations,take:12,orderBy:{updatedAt:"desc"}}),
      db.project.findMany({where:{...access,OR:[{name:{contains:q}},{key:{contains:q}}]},select:{id:true,name:true,key:true,color:true},take:8}),
      db.user.findMany({where:{...(req.actor.role==="Admin"?{}:{members:{some:{project:access}}}),OR:[{name:{contains:q}},{email:{contains:q}}]},select:person,take:8})
    ]);
    res.json({tickets,projects,users});
  });
  api.get("/me/work",async(req,res)=>{
    const actor=req.actor, access=scope(actor), base={project:access};
    const assigned={...base,assigneeId:actor.id,status:{not:"Done"}};
    const recent={orderBy:{updatedAt:"desc"} as const,include:ticketRelations,take:12};
    const [mine,overdue,updated,mentions]=await Promise.all([
      db.ticket.findMany({where:assigned,...recent}),
      db.ticket.findMany({where:{...assigned,...overdueWhere()},...recent}),
      db.ticket.findMany({where:base,...recent}),
      db.comment.findMany({where:{body:{contains:"@"+actor.email},authorId:{not:actor.id},ticket:{project:access}},include:{ticket:{include:ticketRelations}},take:250,orderBy:{updatedAt:"desc"}})
    ]);
    const uniqueMentions = new Map(mentions.filter(item=>mentionedEmails(item.body).includes(actor.email)).map(item=>[item.ticketId,item.ticket]));
    res.json({mine,overdue,updated,mentions:[...uniqueMentions.values()].slice(0,12)});
  });
  api.get("/projects/:projectId/metrics",async(req,res)=>{
    const projectId=param(req.params.projectId);
    await projectAccess(req.actor,projectId);
    const tickets=await db.ticket.findMany({where:{projectId,project:scope(req.actor)},select:{createdAt:true,resolvedAt:true,status:true,priority:true,assignee:{select:{id:true,name:true}}}});
    res.json(tickets);
  });
  api.get("/notifications",async(req,res)=>{
    const userId=req.actor.id, access=scope(req.actor), now=new Date();
    const due=await db.ticket.findMany({where:{assigneeId:userId,status:{not:"Done"},dueDate:{gte:new Date(now.toISOString().slice(0,10)),lte:new Date(+now+3*86_400_000)},project:{...access,archived:false}},select:{id:true,title:true,dueDate:true},take:100});
    for(const ticket of due) await notify(db,ticket.id,[userId],"due",ticket.title+" is due soon",undefined,"due:"+ticket.id+":"+ticket.dueDate?.toISOString());
    const where={userId,ticket:{project:access}}, page=takePage(req.query.page);
    const [items,unread]=await Promise.all([db.notice.findMany({where,orderBy:{id:"desc"},skip:(page-1)*30,take:31}),db.notice.count({where:{...where,read:false}})]);
    res.json({items:items.slice(0,30),unread,hasMore:items.length>30});
  });
  api.post("/notifications/read",async(req,res)=>{
    const noticeId=z.object({id:z.number().int().positive().optional()}).parse(req.body).id;
    await db.notice.updateMany({where:{id:noticeId,userId:req.actor.id,ticket:{project:scope(req.actor)}},data:{read:true}});
    res.sendStatus(204);
  });
  api.get("/preferences",async(req,res)=>{
    res.json((await db.user.findUniqueOrThrow({where:{id:req.actor.id},select:{preferences:true}})).preferences);
  });
  api.patch("/preferences",async(req,res)=>{
    const input=z.partialRecord(z.enum(noticeTypes),z.boolean()).parse(req.body);
    const preferences=await db.$transaction(async tx=>{
      const user=await tx.user.findUniqueOrThrow({where:{id:req.actor.id}});
      const preferences={...user.preferences as Record<string,boolean>,...input};
      await tx.user.update({where:{id:user.id},data:{preferences}});
      return preferences;
    });
    res.json(preferences);
  });
}
