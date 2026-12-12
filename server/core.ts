import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { databaseUrl } from "./database-url";
import { PrismaClient, Prisma } from "../generated/prisma/client";
import type { Request } from "express";
import { z } from "zod";

export const db = new PrismaClient({adapter:new PrismaBetterSqlite3({url:databaseUrl})});
export const person = { id:true, name:true, email:true, role:true } as const;
export const ticketRelations = {
  project:{select:{id:true,key:true,name:true,color:true}}, labels:true,
  assignee:{select:person}, reporter:{select:person}, _count:{select:{comments:true,subtasks:true}}
} satisfies Prisma.TicketInclude;
export type Actor = {id:number; role:string; email:string; name:string};
export type Tx = Prisma.TransactionClient;
declare global { namespace Express { interface Request { actor: Actor } } }
export class HttpError extends Error {
  constructor(public status:number,message:string) { super(message); }
}
export function check(condition:unknown,status:number,message:string): asserts condition {
  if (!condition) throw new HttpError(status,message);
}
export const param = (value:unknown) => z.coerce.number().int().positive().parse(value);
export function editors(req:Request) { check(req.actor.role!=="Reporter",403,"Your role cannot edit tickets."); }
export function managers(req:Request) { check(["Admin","Project Manager"].includes(req.actor.role),403,"Project manager access required."); }
export function admins(req:Request) { check(req.actor.role==="Admin",403,"Administrator access required."); }
export const scope = (actor:Actor) => actor.role==="Admin" ? {} : { members:{some:{userId:actor.id}} };
export async function projectAccess(actor:Actor,id:number,write=false,tx:Tx=db) {
  const project = await tx.project.findFirst({where:{id,...scope(actor)}});
  check(project,404,"Project not found.");
  check(!write || !project.archived,409,"This project is archived.");
  return project;
}
export async function ticketAccess(actor:Actor,id:number,write=false,tx:Tx=db) {
  const ticket = await tx.ticket.findFirst({where:{id,project:scope(actor)},include:{project:true}});
  check(ticket,404,"Ticket not found.");
  check(!write || !ticket.project.archived,409,"This project is archived.");
  return ticket;
}
export function activity(tx:Tx,actorId:number,action:string,detail:Prisma.InputJsonValue,ticketId?:number) {
  return tx.activity.create({data:{actorId,action,detail,ticketId}});
}
export async function notify(tx:Tx,ticketId:number,userIds:number[],kind:string,message:string,actorId?:number,dedupe?:string) {
  const users = await tx.user.findMany({where:{id:{in:userIds,not:actorId},OR:[{role:"Admin"},{members:{some:{project:{tickets:{some:{id:ticketId}}}}}}]}});
  for (const user of users) {
    const prefs = user.preferences as Record<string,boolean>;
    if (prefs[kind]===false) continue;
    const data = {ticketId,userId:user.id,kind,message};
    if (dedupe) {
      const key = dedupe+":"+user.id;
      await tx.notice.upsert({where:{dedupe:key},create:{...data,dedupe:key},update:{}});
    } else await tx.notice.create({data});
  }
}
export const takePage = (value:unknown) => z.coerce.number().int().min(1).max(10000).default(1).parse(value);
