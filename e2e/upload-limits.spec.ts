import { request as uploadRequest } from "node:http";
import { test, expect, openSession, emails, type Session } from "./support/test";
import { startOrbit } from "./support/server";
import { png, project, ticket } from "./support/data";

const valid={name:"test.png",mimeType:"image/png",buffer:png};
const invalid={name:"not-an-image.png",mimeType:"image/png",buffer:Buffer.from("not an image")};
const multipart={file:valid};

test("S3 a project's byte quota applies across its tickets, not across projects",async ()=>{
  const server=await startOrbit({attachmentQuota:png.length});
  try {
    const developer=await openSession(server.baseURL,emails.developer);
    try {
      const p=project(server.db,[developer.userId!]), another=project(server.db,[developer.userId!]);
      const first=ticket(server.db,p.id,developer.userId!), second=ticket(server.db,p.id,developer.userId!);
      const independent=ticket(server.db,another.id,developer.userId!);
      const upload=(id:number)=>developer.send("POST","/tickets/"+id+"/attachments",{multipart});
      expect((await upload(first.id)).status()).toBe(204);
      expect((await upload(independent.id)).status()).toBe(204);
      const overflow=await upload(second.id);
      const stored=server.db.prepare("SELECT count(*) AS n FROM Attachment WHERE ticketId=?").get(second.id);
      expect(overflow.status()).toBe(413);
      expect(await overflow.json()).toMatchObject({error:expect.stringMatching(/project.*(?:quota|storage limit)/i)});
      expect(stored).toEqual({n:0});
    } finally { await developer.client.dispose(); }
  } finally { await server.close(); }
});

test("S3 upload rate limits are per account and return a clear error",async ()=>{
  const server=await startOrbit();
  try {
    const first=await openSession(server.baseURL,emails.developer), second=await openSession(server.baseURL,emails.manager);
    try {
      const p=project(server.db,[first.userId!,second.userId!]);
      const fixture=ticket(server.db,p.id,first.userId!);
      const attempt=(session:Session)=>session.send("POST","/tickets/"+fixture.id+"/attachments",{multipart:{file:invalid}});
      for(let n=0;n<20;n++) expect((await attempt(first)).status()).toBe(415);
      const overflow=await attempt(first);
      expect((await attempt(second)).status()).toBe(415);
      expect(overflow.status()).toBe(429);
      expect(await overflow.json()).toMatchObject({error:expect.stringMatching(/upload/i)});
    } finally { await first.client.dispose(); await second.client.dispose(); }
  } finally { await server.close(); }
});

async function pauseUpload(baseURL:string,id:number,session:Session) {
  const cookie=(await session.client.storageState()).cookies.map(c=>c.name+"="+c.value).join("; ");
  const boundary="orbit-concurrency-check";
  const prefix=Buffer.from("--"+boundary+"\r\nContent-Disposition: form-data; name=\"file\"; filename=\"test.png\"\r\nContent-Type: image/png\r\n\r\n");
  const suffix=Buffer.from("\r\n--"+boundary+"--\r\n");
  const req=uploadRequest(baseURL+"/api/tickets/"+id+"/attachments",{method:"POST",headers:{
    ...session.headers,Cookie:cookie,"Content-Type":"multipart/form-data; boundary="+boundary,
    "Content-Length":prefix.length+png.length+suffix.length
  }});
  const status=new Promise<number>(resolve=>{
    req.once("response",response=>{response.resume();response.once("end",()=>resolve(response.statusCode??0));});
    req.once("error",()=>resolve(0));
  });
  req.write(Buffer.concat([prefix,png.subarray(0,8)]));
  return {status,finish:()=>req.end(Buffer.concat([png.subarray(8),suffix])),abort:()=>req.destroy()};
}

test("S3 concurrent uploads are limited and their slots are released",async ()=>{
  const server=await startOrbit({trace:true});
  try {
    const developer=await openSession(server.baseURL,emails.developer);
    const inFlight:Awaited<ReturnType<typeof pauseUpload>>[]=[];
    try {
      const p=project(server.db,[developer.userId!]);
      const t=ticket(server.db,p.id,developer.userId!);
      for(let n=0;n<2;n++){
        const before=server.trace().length;
        inFlight.push(await pauseUpload(server.baseURL,t.id,developer));
        await expect.poll(()=>server.trace().slice(before).some(sql=>/\bTicket\b/.test(sql)&&/\bMember\b/.test(sql))).toBe(true);
      }
      const upload=()=>developer.send("POST","/tickets/"+t.id+"/attachments",{multipart});
      const extra=await upload();
      expect(extra.status()).toBe(429);
      expect(await extra.json()).toMatchObject({error:expect.stringMatching(/uploads.*progress/i)});
      for(const pending of inFlight)pending.finish();
      expect(await Promise.all(inFlight.map(pending=>pending.status))).toEqual([204,204]);
      expect((await upload()).status()).toBe(204);
    } finally {
      for(const pending of inFlight)pending.abort();
      await Promise.all(inFlight.map(pending=>pending.status));
      await developer.client.dispose();
    }
  } finally { await server.close(); }
});
