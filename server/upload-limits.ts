import type { Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { check, HttpError } from "./core";

const fileSize=10*1024*1024;
const accountConcurrency=2;
const processConcurrency=8;
const parse=multer({storage:multer.memoryStorage(),limits:{fileSize,files:1,fields:0}}).single("file");
const activeByUser=new Map<number,number>();
let activeCount=0;

export const attachmentQuota=Number(process.env.ORBIT_ATTACHMENT_QUOTA_BYTES??100*1024*1024);
if(!Number.isSafeInteger(attachmentQuota)||attachmentQuota<1)
  throw new Error("ORBIT_ATTACHMENT_QUOTA_BYTES must be a positive integer.");

export const uploadRateLimit=rateLimit({
  windowMs:15*60_000,limit:20,standardHeaders:"draft-8",legacyHeaders:false,
  keyGenerator:req=>"user:"+req.actor.id,message:{error:"Too many upload attempts. Try again later."}
});

export function reserveUpload(userId:number) {
  const current=activeByUser.get(userId)??0;
  check(current<accountConcurrency&&activeCount<processConcurrency,429,"Too many uploads in progress. Try again when another upload finishes.");
  activeCount++;
  activeByUser.set(userId,current+1);
  return ()=>{
    activeCount--;
    const remaining=(activeByUser.get(userId)??1)-1;
    if(remaining) activeByUser.set(userId,remaining); else activeByUser.delete(userId);
  };
}

export function receiveUpload(req:Request,res:Response) {
  return new Promise<void>((resolve,reject)=>{
    const aborted=()=>reject(new HttpError(400,"Upload interrupted."));
    if(req.aborted){aborted();return}
    req.once("aborted",aborted);
    parse(req,res,error=>{
      req.off("aborted",aborted);
      if(error)reject(error);else resolve();
    });
  });
}
