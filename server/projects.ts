import type { Router } from "express";
import { z } from "zod";
import { color, name, projectInput, projectPatch, roles } from "../shared/model";
import { activity, admins, check, db, managers, param, person, projectAccess, scope, takePage } from "./core";

const directory = {members:{include:{user:{select:person}}},labels:true,sprints:true} as const;
export function registerProjects(api:Router) {
  api.get("/projects",async(req,res)=>res.json(await db.project.findMany({where:scope(req.actor),orderBy:[{archived:"asc"},{name:"asc"}],include:directory})));
  api.get("/people",async(req,res)=>{
    managers(req);
    res.json(await db.user.findMany({select:{id:true,name:true},orderBy:{name:"asc"},take:1000}));
  });
  api.post("/projects",async(req,res)=>{
    managers(req);
    const {memberIds,...data}=projectInput.parse(req.body);
    const members=[...new Set([...memberIds,req.actor.id])];
    check(await db.user.count({where:{id:{in:members}}})===members.length,400,"Select existing project members.");
    const project=await db.$transaction(async tx=>{
      const project=await tx.project.create({data:{...data,members:{create:members.map(userId=>({userId}))}},include:directory});
      await activity(tx,req.actor.id,"Created project",{project:project.key});
      return project;
    });
    res.status(201).json(project);
  });
  api.patch("/projects/:projectId",async(req,res)=>{
    managers(req);
    const id=param(req.params.projectId);
    const {memberChanges,...fields}=projectPatch.parse(req.body);
    const add=[...new Set(memberChanges?.add)];
    const remove=[...new Set(memberChanges?.remove)];
    check(!remove.includes(req.actor.id),400,"You cannot remove yourself from this project.");
    const result=await db.$transaction(async tx=>{
      const previous=await projectAccess(req.actor,id,false,tx);
      check(!previous.archived||(fields.archived===false&&Object.keys(req.body).length===1),409,"Restore this project before editing it.");
      if(add.length) {
        check(await tx.user.count({where:{id:{in:add}}})===add.length,400,"Select existing project members.");
        const current=await tx.member.findMany({where:{projectId:id,userId:{in:add}},select:{userId:true}});
        const existing=new Set(current.map(member=>member.userId));
        const additions=add.filter(userId=>!existing.has(userId));
        if(additions.length) await tx.member.createMany({data:additions.map(userId=>({projectId:id,userId}))});
      }
      if(remove.length) {
        const current=await tx.member.findMany({where:{projectId:id,userId:{in:remove}},select:{userId:true}});
        const removals=current.map(member=>member.userId);
        if(removals.length) {
          const affected=await tx.ticket.findMany({where:{projectId:id,assigneeId:{in:removals}},select:{id:true,assigneeId:true}});
          if(affected.length) await tx.activity.createMany({data:affected.map(ticket=>({actorId:req.actor.id,ticketId:ticket.id,action:"Unassigned removed member",detail:{projectId:id,from:ticket.assigneeId,to:null}}))});
          await tx.ticket.updateMany({where:{projectId:id,assigneeId:{in:removals}},data:{assigneeId:null}});
          const watches=await tx.watch.findMany({where:{ticket:{projectId:id},userId:{in:removals}},select:{userId:true,ticketId:true}});
          if(watches.length)await tx.activity.createMany({data:watches.map(watch=>({actorId:req.actor.id,ticketId:watch.ticketId,action:"Removed former member watch",detail:{projectId:id,userId:watch.userId}}))});
          await tx.watch.deleteMany({where:{ticket:{projectId:id},userId:{in:removals}}});
          await tx.member.deleteMany({where:{projectId:id,userId:{in:removals}}});
        }
      }
      const updated=await tx.project.update({where:{id},data:fields,include:directory});
      await activity(tx,req.actor.id,"Updated project",{project:previous.key,fields:Object.keys(req.body)});
      return updated;
    });
    res.json(result);
  });
  api.post("/projects/:projectId/labels",async(req,res)=>{
    managers(req);
    const projectId=param(req.params.projectId);
    const input=z.object({name,color}).parse(req.body);
    const label=await db.$transaction(async tx=>{
      await projectAccess(req.actor,projectId,true,tx);
      const label=await tx.label.create({data:{...input,projectId}});
      await activity(tx,req.actor.id,"Created label",{projectId,label});
      return label;
    });
    res.status(201).json(label);
  });
  api.patch("/projects/:projectId/labels/:labelId",async(req,res)=>{
    managers(req);
    const projectId=param(req.params.projectId), id=param(req.params.labelId);
    const input=z.object({name,color}).partial().parse(req.body);
    res.json(await db.$transaction(async tx=>{
      await projectAccess(req.actor,projectId,true,tx);
      const before=await tx.label.findFirst({where:{id,projectId}});
      check(before,404,"Label not found.");
      const after=await tx.label.update({where:{id},data:input});
      await activity(tx,req.actor.id,"Updated label",{projectId,before,after});
      return after;
    }));
  });
  api.delete("/projects/:projectId/labels/:labelId",async(req,res)=>{
    managers(req);
    const projectId=param(req.params.projectId);
    const id=param(req.params.labelId);
    await db.$transaction(async tx=>{
      await projectAccess(req.actor,projectId,true,tx);
      const label=await tx.label.findFirst({where:{id,projectId}});
      check(label,404,"Label not found.");
      await tx.label.delete({where:{id}});
      await activity(tx,req.actor.id,"Deleted label",{projectId,label});
    });
    res.sendStatus(204);
  });
  api.get("/admin/users",async(req,res)=>{
    admins(req);
    const page=takePage(req.query.page);
    const rows=await db.user.findMany({select:person,orderBy:[{name:"asc"},{id:"asc"}],skip:50*(page-1),take:51});
    res.json(req.query.pageInfo==="1"?{items:rows.slice(0,50),hasMore:rows.length>50}:rows.slice(0,50));
  });
  api.patch("/admin/users/:userId",async(req,res)=>{
    admins(req);
    const id=param(req.params.userId), {role}=z.object({role:z.enum(roles)}).parse(req.body);
    check(req.actor.id!==id,409,"You cannot change your own role.");
    const updated=await db.$transaction(async tx=>{
      const previous=await tx.user.findUnique({where:{id},select:person});
      check(previous,404,"User not found.");
      const user=await tx.user.update({where:{id},data:{role},select:person});
      if(previous.role!==role) await tx.session.deleteMany({where:{userId:id}});
      await activity(tx,req.actor.id,"Changed user role",{user:user.email,from:previous.role,to:role});
      return user;
    });
    res.json(updated);
  });
  api.get("/admin/audit",async(req,res)=>{
    admins(req);
    const page=takePage(req.query.page);
    const rows=await db.activity.findMany({orderBy:{id:"desc"},include:{actor:{select:person}},skip:50*(page-1),take:51});
    res.json(req.query.pageInfo==="1"?{items:rows.slice(0,50),hasMore:rows.length>50}:rows.slice(0,50));
  });
}
