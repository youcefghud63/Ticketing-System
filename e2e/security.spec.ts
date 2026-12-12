import { request as httpRequest } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import { test, expect, demoPassword, emails, openSession } from "./support/test";
import { startOrbit } from "./support/server";
import { makePdf, png, project, ticket, userId } from "./support/data";

const formats = [
  {name:"valid.png",mimeType:"image/png",buffer:png},
  {name:"valid.pdf",mimeType:"application/pdf",buffer:makePdf()}
];
const pngHeader = png.subarray(0,8);

test("T2 valid PNG, JPEG, and PDF round-trip as scoped downloads",async ({orbit,account}) => {
  const p=project(orbit.db);
  const t=ticket(orbit.db,p.id,userId(orbit.db,emails.developer));
  const dev=await account("developer");
  const valid=[...formats,{name:"valid.jpg",mimeType:"image/jpeg",buffer:await sharp(png).jpeg().toBuffer()}];
  for(const file of valid)
    expect((await dev.send("POST","/tickets/"+t.id+"/attachments",{multipart:{file}})).status()).toBe(204);
  const detail=await (await dev.send("GET","/tickets/"+t.id)).json();
  expect(detail.attachments).toHaveLength(3);
  for(const file of valid){
    const attachment=detail.attachments.find((item:{name:string})=>item.name===file.name);
    expect(attachment).toMatchObject({mime:file.mimeType,size:file.buffer.length});
    const download=await dev.send("GET","/attachments/"+attachment.id);
    expect(download.status()).toBe(200);
    expect(download.headers()["content-type"]).toContain(file.mimeType);
    expect(download.headers()["content-disposition"]).toContain("attachment");
    expect(await download.body()).toEqual(file.buffer);
  }
});

test("T2 upload checks contents, size, and the one-file limit",async ({orbit,account}) => {
  const p=project(orbit.db);
  const t=ticket(orbit.db,p.id,userId(orbit.db,emails.developer));
  const dev=await account("developer"), path="/tickets/"+t.id+"/attachments";
  const wrongMime={name:"pretends-to-be.pdf",mimeType:"application/pdf",buffer:Buffer.from("not a document")};
  const oversized={name:"oversize.png",mimeType:"image/png",buffer:Buffer.concat([png,Buffer.alloc(10*1024*1024+1-png.length)])};
  for(const [file,status] of [[wrongMime,415],[oversized,413]] as const)
    expect((await dev.send("POST",path,{multipart:{file}})).status()).toBe(status);
  const form=new FormData();
  for(const file of formats) form.append("file",new Blob([new Uint8Array(file.buffer)],{type:file.mimeType}),file.name);
  expect((await dev.send("POST",path,{multipart:form})).status()).toBe(400);
  const detail=await (await dev.send("GET","/tickets/"+t.id)).json();
  expect(detail.attachments).toEqual([]);
});

const brokenPng=Buffer.from(png);
brokenPng[brokenPng.indexOf(Buffer.from("IDAT"))+4]^=255;
const badXref=Buffer.from(makePdf().toString("ascii").replace(/startxref\n\d+/,"startxref\n0"));
for (const malformed of [
  {name:"header-only.png",mimeType:"image/png",buffer:pngHeader},
  {name:"header-only.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4\n")},
  {name:"corrupt-pixels.png",mimeType:"image/png",buffer:brokenPng},
  {name:"invalid-xref.pdf",mimeType:"application/pdf",buffer:badXref}
]) {
  test("S2 malformed "+malformed.name+" is rejected without storage",async ({orbit,account}) => {
    const p=project(orbit.db), t=ticket(orbit.db,p.id,userId(orbit.db,emails.developer));
    const dev=await account("developer"), path="/tickets/"+t.id;
    const response=await dev.send("POST",path+"/attachments",{multipart:{file:malformed}});
    const detail=await (await dev.send("GET",path)).json();
    expect(response.status()).toBeLessThan(500);
    expect({rejected:[400,415,422].includes(response.status()),attachments:detail.attachments}).toEqual({rejected:true,attachments:[]});
  });
}

test("T2 production cookie flags and browser-session lifecycle",async () => {
  const server=await startOrbit({production:true,seed:false});
  try {
    const session=await openSession(server.baseURL);
    try {
      const {client}=session;
      expect((await session.send("GET","/auth/me")).status()).toBe(401);
      const signup=await session.send("POST","/auth/register",{data:{name:"Production check",email:"production@audit.test",password:demoPassword}});
      expect(signup.status()).toBe(201);
      const cookies=signup.headersArray().filter(header=>header.name.toLowerCase()==="set-cookie");
      for (const name of ["orbit_csrf","orbit_session"]){
        const cookie=cookies.find(header=>header.value.startsWith(name+"="))?.value;
        expect(cookie).toMatch(/;\s*Secure(?:;|$)/i);
        expect(cookie).toMatch(/;\s*HttpOnly(?:;|$)/i);
        expect(cookie).toMatch(/;\s*SameSite=Strict(?:;|$)/i);
      }
      const identity=await session.send("GET","/auth/me");
      expect(identity.status()).toBe(200);
      expect(await identity.json()).toMatchObject({email:"production@audit.test",role:"Reporter"});
      expect((await client.patch("/api/preferences",{data:{due:false}})).status()).toBe(403);
      expect((await session.send("PATCH","/preferences",{data:{due:false}})).status()).toBe(200);
      expect((await session.send("POST","/auth/logout")).status()).toBe(204);
      expect((await session.send("GET","/auth/me")).status()).toBe(401);
      expect((await client.storageState()).cookies.some(cookie=>cookie.name==="orbit_session")).toBe(false);
      expect((await session.send("POST","/auth/login",{data:{email:"production@audit.test",password:demoPassword}})).status()).toBe(200);
      expect((await session.send("GET","/auth/me")).status()).toBe(200);
    } finally { await session.client.dispose(); }
  } finally { await server.close(); }
});

test("S1 demo admin cannot sign in to a fresh production-mode database",async () => {
  const server=await startOrbit({production:true});
  try {
    const session=await openSession(server.baseURL);
    try {
      const login=await session.send("POST","/auth/login",{data:{email:emails.admin,password:demoPassword}});
      const user=server.db.prepare("SELECT role FROM User WHERE email=?").get(emails.admin);
      expect(login.status()).toBeLessThan(500);
      expect(server.seedStatus).toBe(1);
      expect({status:login.status(),user:user??null}).toEqual({status:401,user:null});
    } finally { await session.client.dispose(); }
  } finally { await server.close(); }
});

test("S7 an upload does not persist after project membership is revoked mid-request",async () => {
  const server=await startOrbit({trace:true});
  try {
    const dev=await openSession(server.baseURL,emails.developer);
    const admin=await openSession(server.baseURL,emails.admin);
    try {
      const id=dev.userId!;
      const p=project(server.db,[id]);
      const t=ticket(server.db,p.id,id);
      const cookie=(await dev.client.storageState()).cookies.map(c=>c.name+"="+c.value).join("; ");
      const boundary="orbit-audit-upload";
      const prefix=Buffer.from("--"+boundary+"\r\nContent-Disposition: form-data; name=\"file\"; filename=\"valid.png\"\r\nContent-Type: image/png\r\n\r\n", "utf8");
      const suffix=Buffer.from("\r\n--"+boundary+"--\r\n");
      const start=server.trace().length;
      const req=httpRequest(server.baseURL+"/api/tickets/"+t.id+"/attachments",{method:"POST",headers:{
        ...dev.headers, Cookie:cookie, "Content-Type":"multipart/form-data; boundary="+boundary,
        "Content-Length":prefix.length+png.length+suffix.length
      }});
      const response=new Promise<number>((resolve,reject)=>{
        req.once("response",res=>{res.resume();res.once("end",()=>resolve(res.statusCode??0));});
        req.once("error",reject);
      });
      // A split, otherwise valid upload lets us order the two real HTTP requests.
      req.write(Buffer.concat([prefix,png.subarray(0,8)]));
      try {
        await expect.poll(()=>server.trace().slice(start).some(sql=>/\bUser\b/.test(sql))).toBe(true);
        const earlyGuard=()=>server.trace().slice(start).some(sql=>/\bTicket\b/.test(sql)&&/\bMember\b/.test(sql));
        // If authorization is deferred until after parsing, there is no early ticket query.
        for(let attempt=0;attempt<60&&!earlyGuard();attempt++) await delay(25);
        const removal=await admin.send("PATCH",p.path,{data:{memberChanges:{remove:[id]}}});
        expect(removal.status()).toBe(200);
        expect((await dev.send("GET","/tickets/"+t.id)).status()).toBe(404);
        req.end(Buffer.concat([png.subarray(8),suffix]));
        const status=await response;
        const count=server.db.prepare("SELECT count(*) AS n FROM Attachment WHERE ticketId=?").get(t.id);
        expect(status).toBeLessThan(500);
        expect({denied:[403,404,409].includes(status),count}).toEqual({denied:true,count:{n:0}});
      } finally { req.destroy(); await response.catch(()=>undefined); }
    } finally { await dev.client.dispose(); await admin.client.dispose(); }
  } finally { await server.close(); }
});

test("P1 repeated notification reads do not issue queries per due ticket",async () => {
  const server=await startOrbit({trace:true,now:"2026-12-02T12:00:00.000Z"});
  try {
    const session=await openSession(server.baseURL,emails.admin);
    try {
      const asAdmin=session.userId!;
      const p=project(server.db,[asAdmin]);
      async function poll(){
        const start=server.trace().length;
        const response=await session.send("GET","/notifications");
        expect(response.status()).toBe(200);
        const payload=await response.json();
        expect(Array.isArray(payload.items)).toBe(true);
        return {count:server.trace().length-start, payload};
      }
      const baseline=await poll();
      for(let n=0;n<5;n++) ticket(server.db,p.id,asAdmin,{title:"Due "+n,assignee:asAdmin,due:"2026-12-03"});
      const first=await poll(), repeated=await poll();
      expect(first.payload.unread).toBeGreaterThanOrEqual(baseline.payload.unread);
      expect(repeated.payload.unread).toBe(first.payload.unread);
      test.fail(true,"P1: repeated GET incurs per-ticket work");
      expect(repeated.count).toBeLessThanOrEqual(baseline.count+5);
    } finally { await session.client.dispose(); }
  } finally { await server.close(); }
});

test("S1 production administrator bootstrap uses environment credentials and refuses a second admin",async () => {
  const server=await startOrbit({production:true,seed:false});
  try {
    expect(server.runAdminBootstrap({ORBIT_ADMIN_EMAIL:"",ORBIT_ADMIN_PASSWORD:""}).status).toBe(1);
    const credentials={ORBIT_ADMIN_EMAIL:"bootstrap@audit.test",ORBIT_ADMIN_PASSWORD:demoPassword};
    const result=server.runAdminBootstrap(credentials);
    expect(result.status,result.stderr).toBe(0);
    expect(result.stdout).not.toContain(demoPassword);
    expect(server.runAdminBootstrap({...credentials,ORBIT_ADMIN_EMAIL:"second@audit.test"}).status).toBe(1);
    const session=await openSession(server.baseURL,credentials.ORBIT_ADMIN_EMAIL);
    try { expect(await (await session.send("GET","/auth/me")).json()).toMatchObject({role:"Admin"}); }
    finally { await session.client.dispose(); }
  } finally { await server.close(); }
});
