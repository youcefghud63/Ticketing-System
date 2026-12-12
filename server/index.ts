import express, { type Response } from "express";
import cookieParser from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { isIP } from "node:net";
import { resolve } from "node:path";
import { Prisma } from "../generated/prisma/client";
import { z } from "zod";
import { credentials, name } from "../shared/model";
import { db, person, HttpError, check, type Tx } from "./core";
import { registerProjects } from "./projects";
import { registerTickets } from "./tickets";
import { registerWorkspace } from "./workspace";

const app = express();
const api = express.Router();
const trustedProxies=(process.env.ORBIT_TRUSTED_PROXIES??"").split(",").map(value=>value.trim()).filter(Boolean);
for (const proxy of trustedProxies) {
  const [address,prefix,...rest]=proxy.split("/");
  const version=isIP(address);
  const maxPrefix=version===4?32:128;
  if (!version || rest.length || (prefix!==undefined && (!/^\d+$/.test(prefix) || Number(prefix)<1 || Number(prefix)>maxPrefix)))
    throw new Error("ORBIT_TRUSTED_PROXIES must contain explicit proxy IP addresses or bounded CIDRs.");
}
if (trustedProxies.length) app.set("trust proxy",trustedProxies);
const production = process.env.NODE_ENV==="production";
const secret = process.env.JWT_SECRET ?? randomBytes(48).toString("hex");
if (production && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length<32)) throw new Error("Set JWT_SECRET to at least 32 characters.");
const cookie = { httpOnly:true, secure:production, sameSite:"strict" as const, path:"/api" };
app.disable("x-powered-by");
app.use(helmet({contentSecurityPolicy:{directives:{styleSrc:["'self'","'unsafe-inline'"]}}}));
app.use("/api",express.json({limit:"256kb"}),cookieParser(),api);

const csrfFormat=/^[a-f0-9]{64}\.[a-f0-9]{64}$/;
const sessionBinding=(value:unknown)=>typeof value==="string"?value:"";

function csrfSignature(nonce:string,sessionToken:string) {
  return createHmac("sha256",secret).update(JSON.stringify(["orbit-csrf-v1",sessionToken,nonce])).digest("hex");
}

function validCsrf(value:unknown,sessionToken:string): value is string {
  if(typeof value!=="string"||!csrfFormat.test(value))return false;
  const [nonce,signature]=value.split(".");
  return timingSafeEqual(Buffer.from(signature,"hex"),Buffer.from(csrfSignature(nonce,sessionToken),"hex"));
}

function setCsrf(res:Response,sessionToken:string) {
  const nonce=randomBytes(32).toString("hex");
  const token=nonce+"."+csrfSignature(nonce,sessionToken);
  res.cookie("orbit_csrf",token,cookie).set("X-CSRF-Token",token);
  return token;
}

api.get("/auth/csrf",(req,res)=>{
  const binding=sessionBinding(req.cookies.orbit_session);
  const existing:unknown=req.cookies.orbit_csrf;
  const token=validCsrf(existing,binding)?existing:setCsrf(res,binding);
  res.set("Cache-Control","no-store").json({token});
});
api.use((req,res,next)=>{
  res.set("Cache-Control","no-store");
  if(["GET","HEAD","OPTIONS"].includes(req.method))return next();
  const token=req.get("X-CSRF-Token");
  const expected:unknown=req.cookies.orbit_csrf;
  check(validCsrf(expected,sessionBinding(req.cookies.orbit_session))&&typeof token==="string"&&csrfFormat.test(token)&&
    timingSafeEqual(Buffer.from(token),Buffer.from(expected)),403,"Refresh the page and try again.");
  next();
});
const authLimit = rateLimit({windowMs:15*60_000,limit:20,standardHeaders:"draft-8",legacyHeaders:false,message:{error:"Too many sign-in attempts. Try again later."}});
const sessionLifetime = 43_200_000;

function sessionReference(token: unknown) {
  if (typeof token !== "string") return null;
  try {
    const payload = jwt.verify(token,secret,{algorithms:["HS256"]});
    if (typeof payload === "string" || typeof payload.jti !== "string") return null;
    const userId=Number(payload.sub);
    return Number.isSafeInteger(userId) && userId>0 ? {id:payload.jti,userId} : null;
  } catch {
    return null;
  }
}

async function issueSession(tx:Tx,userId:number) {
  const id=randomBytes(32).toString("hex");
  const now=new Date();
  await tx.session.deleteMany({where:{userId,expiresAt:{lte:now}}});
  await tx.session.create({data:{id,userId,expiresAt:new Date(+now+sessionLifetime)}});
  return jwt.sign({sub:String(userId)},secret,{algorithm:"HS256",jwtid:id,expiresIn:"12h"});
}
api.post("/auth/register",authLimit,async(req,res)=>{
  const input = credentials.extend({name}).parse(req.body);
  const password=await bcrypt.hash(input.password,12);
  const {user,token}=await db.$transaction(async tx=>{
    const user=await tx.user.create({data:{email:input.email,name:input.name,preferences:{},password},select:person});
    return {user,token:await issueSession(tx,user.id)};
  });
  setCsrf(res,token);
  res.cookie("orbit_session",token,{...cookie,maxAge:sessionLifetime}).status(201).json(user);
});
const dummyHash = bcrypt.hash("unused-dummy-password",12);
api.post("/auth/login",authLimit,async(req,res)=>{
  const input = credentials.parse(req.body);
  const user = await db.user.findUnique({where:{email:input.email},select:{...person,password:true}});
  const valid = await bcrypt.compare(input.password,user?.password ?? await dummyHash);
  check(user && valid,401,"Email or password is incorrect.");
  const {password:_,...safe} = user;
  const token=await db.$transaction(tx=>issueSession(tx,safe.id));
  setCsrf(res,token);
  res.cookie("orbit_session",token,{...cookie,maxAge:sessionLifetime}).json(safe);
});
api.post("/auth/logout",async(req,res)=>{
  const reference=sessionReference(req.cookies.orbit_session);
  if(reference)await db.session.deleteMany({where:reference});
  setCsrf(res,"");
  res.clearCookie("orbit_session",cookie).sendStatus(204);
});
api.use(async(req,_res,next)=>{
  const reference=sessionReference(req.cookies.orbit_session);
  check(reference,401,"Sign in to continue.");
  const session=await db.session.findFirst({where:{...reference,expiresAt:{gt:new Date()}},select:{user:{select:person}}});
  check(session,401,"Sign in to continue.");
  req.actor=session.user;
  next();
});
api.get("/auth/me",(req,res)=>res.json(req.actor));
registerProjects(api);
registerTickets(api);
registerWorkspace(api);
api.use((_req,_res,next)=>next(new HttpError(404,"Endpoint not found.")));

const dist=resolve("dist");
if(existsSync(dist)) {
  app.use(express.static(dist));
  app.get("/{*path}",(_req,res)=>res.sendFile(resolve(dist,"index.html")));
}
app.use(((err, _req,res,_next)=>{
  if(err instanceof HttpError) return res.status(err.status).json({error:err.message});
  if(err instanceof z.ZodError) return res.status(400).json({error:err.issues.map(issue=>[issue.path.join("."),issue.message].filter(Boolean).join(": ")).join(". ")});
  if(err instanceof Prisma.PrismaClientKnownRequestError && err.code==="P2002") return res.status(409).json({error:"That value is already in use."});
  if(err instanceof Error && "status" in err && err.status===400) return res.status(400).json({error:"Malformed request body."});
  if(err instanceof Error && "code" in err && err.code==="LIMIT_FILE_SIZE") return res.status(413).json({error:"Files must be 10 MB or smaller."});
  if(err instanceof Error && "code" in err && typeof err.code==="string" && err.code.startsWith("LIMIT_")) return res.status(400).json({error:"Upload one file at a time."});
  if(err instanceof Error && "status" in err && err.status===413) return res.status(413).json({error:"Request is too large."});
  console.error(err);
  res.status(500).json({error:"Something went wrong. Try again."});
}) as express.ErrorRequestHandler);
const port = Number(process.env.PORT ?? 3001);
app.listen(port,"127.0.0.1",error=>{
  if (error) { console.error(error); process.exitCode=1; return; }
  console.log("Orbit ready at http://127.0.0.1:"+port);
});
