import type { Request, Router } from "express";
import { mentionedEmails } from "../shared/mentions";
import { z } from "zod";
import { id } from "../shared/model";
import { activity, check, db, editors, notify, param, person, ticketAccess, type Tx } from "./core";

const commentInput=z.object({body:z.string().trim().min(1).max(12000)});
const linkKinds=z.enum(["blocks","blocked by","relates to"]);

async function mentions(tx:Tx,ticketId:number,body:string,actorId:number) {
  const emails=mentionedEmails(body);
  const users=await tx.user.findMany({where:{email:{in:emails}},select:{id:true}});
  await notify(tx,ticketId,users.map(user=>user.id),"mention","Mentioned you in a comment",actorId);
}

export function registerComments(api: Router) {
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
}

export function registerWatches(api: Router) {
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
}

export function registerLinks(api: Router) {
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
}
