import { test, expect } from "./support/test";
import { png, project, ticket } from "./support/data";

test("S2 stored and downloaded filenames use a safe basename and the verified extension",async ({orbit,account})=>{
  const p=project(orbit.db),dev=await account("developer");
  const t=ticket(orbit.db,p.id,dev.userId!);
  const uploaded=await dev.send("POST","/tickets/"+t.id+"/attachments",{multipart:{file:{name:"CON.exe",mimeType:"image/png",buffer:png}}});
  expect(uploaded.status()).toBe(204);
  const attachment=orbit.db.prepare("SELECT id,name FROM Attachment WHERE ticketId=?").get(t.id)!;
  // Simulate an attachment stored before filename normalization was introduced.
  orbit.db.prepare("UPDATE Attachment SET name=? WHERE id=?").run("..\\summary.pdf.cmd",attachment.id);
  const download=await dev.send("GET","/attachments/"+attachment.id);
  expect(download.status()).toBe(200);
  expect(attachment.name).toBe("attachment.png");
  expect(download.headers()["content-disposition"]).toMatch(/(?:^|;\s*)filename=(?:"summary\.pdf\.png"|summary\.pdf\.png)(?:;|$)/i);
});

test("S2 an explicit MIME type that contradicts decoded bytes is rejected",async ({orbit,account})=>{
  const p=project(orbit.db),dev=await account("developer");
  const t=ticket(orbit.db,p.id,dev.userId!);
  const result=await dev.send("POST","/tickets/"+t.id+"/attachments",{multipart:{file:{name:"sample.pdf",mimeType:"application/pdf",buffer:png}}});
  expect(result.status()).toBe(415);
  expect(orbit.db.prepare("SELECT count(*) AS n FROM Attachment WHERE ticketId=?").get(t.id)).toEqual({n:0});
});
