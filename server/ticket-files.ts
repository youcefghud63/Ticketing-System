import type { Router } from "express";
import { attachmentMime, attachmentName } from "./attachment-validation";
import { attachmentQuota, receiveUpload, reserveUpload, uploadRateLimit } from "./upload-limits";
import { activity, check, db, editors, param, projectAccess, scope, ticketAccess, ticketRelations } from "./core";

function csv(value:unknown) {
  let str=String(value ?? "");
  if(/^[\s]*[=+@-]|^[\t\r\n]/.test(str)) str="'"+str;
  return '"'+str.replaceAll('"','""')+'"';
}

export function registerTicketExport(api: Router) {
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
}

export function registerAttachments(api: Router) {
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
