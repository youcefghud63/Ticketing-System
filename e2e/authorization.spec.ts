import { request } from "@playwright/test";
import { test, expect, emails, openSession, demoPassword, type Actor, type Session } from "./support/test";
import { startOrbit, type Orbit } from "./support/server";
import { png, project, ticket, userId } from "./support/data";

const actors = ["anonymous","outsider","reporter","developer","manager","admin"] as const;
const time = "2026-12-01T00:00:00.000Z";
const multipart = { file: { name:"test.png", mimeType:"image/png", buffer:png } };

function resources(db: Orbit["db"], archived = false) {
  const p = project(db, undefined, archived);
  const owner = userId(db, emails.developer);
  const admin = userId(db, emails.admin);
  const first = ticket(db, p.id, owner, {title:"Visible "+p.key});
  const second = ticket(db, p.id, owner);
  const add = (sql: string, ...values: (string | number | Buffer)[]) => Number(db.prepare(sql).run(...values).lastInsertRowid);
  const label = add("INSERT INTO Label (projectId,name,color) VALUES (?,?,?)",p.id,"Existing","#624bd3");
  const sprint = add("INSERT INTO Sprint (projectId,name,startsAt,endsAt) VALUES (?,?,?,?)",p.id,"Planned sprint",time,time);
  const comment = add("INSERT INTO Comment (ticketId,authorId,body,updatedAt) VALUES (?,?,?,?)",first.id,owner,"Owner comment",time);
  const attachment = add("INSERT INTO Attachment (ticketId,name,mime,data,size) VALUES (?,?,?,?,?)",first.id,"test.png","image/png",png,png.length);
  const view = add("INSERT INTO SavedView (userId,projectId,name,filters) VALUES (?,?,?,?)",owner,p.id,"Owner view","{}");
  const notice = add("INSERT INTO Notice (userId,ticketId,kind,message) VALUES (?,?,?,?)",owner,first.id,"comment","Owner notice");
  db.prepare("INSERT INTO TicketLink VALUES (?,?,'blocks')").run(first.id,second.id);
  return { p, first, second, owner, admin, label, sprint, comment, attachment, view, notice, t:"/tickets/"+first.id };
}

type Resources = ReturnType<typeof resources>;
type Row = {
  method: string;
  path: (r:Resources) => string;
  name: string;
  status: readonly number[];
  data?: (r:Resources) => unknown;
  upload?: boolean;
  archivedStatus?: number;
};

const authenticated = [401,200,200,200,200,200];
const projectRead = [401,404,200,200,200,200];
const editor = (ok:number) => [401,404,403,ok,ok,ok];
const manager = (ok:number) => [401,403,403,403,ok,ok];
const adminOnly = [401,403,403,403,403,200];
const ownerOrAdmin = [401,404,403,204,403,204];
const rows: Row[] = [
  {method:"GET",name:"auth/me",path:()=>"/auth/me",status:authenticated},
  {method:"GET",name:"projects",path:()=>"/projects",status:authenticated},
  {method:"GET",name:"people",path:()=>"/people",status:manager(200)},
  {method:"POST",name:"projects",path:()=>"/projects",status:manager(201),data:r=>({name:"New workspace",key:"X"+r.p.key,color:"#624bd3"})},
  {method:"PATCH",name:"project",path:r=>r.p.path,status:manager(200),data:()=>({name:"Renamed"}),archivedStatus:409},
  {method:"POST",name:"label",path:r=>r.p.path+"/labels",status:manager(201),data:()=>({name:"New label",color:"#624bd3"}),archivedStatus:409},
  {method:"PATCH",name:"label",path:r=>r.p.path+"/labels/"+r.label,status:manager(200),data:()=>({name:"Renamed label"}),archivedStatus:409},
  {method:"DELETE",name:"label",path:r=>r.p.path+"/labels/"+r.label,status:manager(204),archivedStatus:409},
  {method:"GET",name:"admin/users",path:()=>"/admin/users",status:adminOnly},
  {method:"PATCH",name:"admin user",path:r=>"/admin/users/"+r.owner,status:adminOnly,data:()=>({role:"Developer"})},
  {method:"GET",name:"admin/audit",path:()=>"/admin/audit",status:adminOnly},
  {method:"GET",name:"project tickets",path:r=>r.p.path+"/tickets",status:projectRead},
  {method:"GET",name:"project candidates",path:r=>r.p.path+"/ticket-candidates",status:projectRead},
  {method:"GET",name:"project export",path:r=>r.p.path+"/export",status:projectRead},
  {method:"POST",name:"ticket",path:r=>r.p.path+"/tickets",status:[401,404,201,201,201,201],data:()=>({title:"Created ticket"}),archivedStatus:409},
  {method:"GET",name:"ticket",path:r=>r.t,status:projectRead},
  {method:"PATCH",name:"ticket",path:r=>r.t,status:editor(200),data:()=>({priority:"High"}),archivedStatus:409},
  {method:"POST",name:"bulk",path:r=>r.p.path+"/bulk",status:editor(204),data:r=>({ids:[r.first.id],patch:{priority:"High"}}),archivedStatus:409},
  {method:"POST",name:"reorder",path:r=>r.p.path+"/reorder",status:editor(204),data:r=>({ids:[r.second.id,r.first.id]}),archivedStatus:409},
  {method:"POST",name:"comment",path:r=>r.t+"/comments",status:editor(201),data:()=>({body:"Posted"}),archivedStatus:409},
  {method:"PATCH",name:"comment",path:r=>r.t+"/comments/"+r.comment,status:ownerOrAdmin,data:()=>({body:"Revised"}),archivedStatus:409},
  {method:"DELETE",name:"comment",path:r=>r.t+"/comments/"+r.comment,status:ownerOrAdmin,archivedStatus:409},
  {method:"PUT",name:"watch",path:r=>r.t+"/watch",status:editor(204),data:()=>({enabled:true}),archivedStatus:409},
  {method:"POST",name:"link",path:r=>r.t+"/links",status:editor(204),data:r=>({targetId:r.second.id,kind:"relates to"}),archivedStatus:409},
  {method:"DELETE",name:"link",path:r=>r.t+"/links",status:editor(204),data:r=>({sourceId:r.first.id,targetId:r.second.id,kind:"blocks"}),archivedStatus:409},
  {method:"POST",name:"attachment",path:r=>r.t+"/attachments",status:editor(204),upload:true,archivedStatus:409},
  {method:"DELETE",name:"attachment",path:r=>"/attachments/"+r.attachment,status:editor(204),archivedStatus:409},
  {method:"GET",name:"attachment",path:r=>"/attachments/"+r.attachment,status:projectRead},
  {method:"POST",name:"sprint",path:r=>r.p.path+"/sprints",status:manager(201),data:()=>({name:"New sprint",startsAt:"2026-12-01",endsAt:"2026-12-02"}),archivedStatus:409},
  {method:"PATCH",name:"sprint",path:r=>"/sprints/"+r.sprint,status:manager(200),data:()=>({status:"Active"}),archivedStatus:409},
  {method:"GET",name:"views",path:r=>r.p.path+"/views",status:projectRead},
  {method:"POST",name:"view",path:r=>r.p.path+"/views",status:projectRead,data:()=>({name:"New view",filters:{}}),archivedStatus:200},
  {method:"DELETE",name:"view",path:r=>"/views/"+r.view,status:[401,404,404,204,404,404],archivedStatus:204},
  {method:"GET",name:"search",path:r=>"/search?q="+r.p.key,status:authenticated},
  {method:"GET",name:"my work",path:()=>"/me/work",status:authenticated},
  {method:"GET",name:"metrics",path:r=>r.p.path+"/metrics",status:projectRead},
  {method:"GET",name:"notifications",path:()=>"/notifications",status:authenticated},
  {method:"POST",name:"mark notification",path:()=>"/notifications/read",status:[401,204,204,204,204,204],data:r=>({id:r.notice})},
  {method:"GET",name:"preferences",path:()=>"/preferences",status:authenticated},
  {method:"PATCH",name:"preferences",path:()=>"/preferences",status:authenticated,data:()=>({due:false})}
];

async function runRow(session: Session, row: Row, fixture: Resources, expected: number) {
  const response = await session.send(row.method,row.path(fixture),row.upload ? {multipart} : {data:row.data?.(fixture)});
  expect(response.status(),await response.text()).toBe(expected);
  return response;
}

for (const row of rows) {
  test("T1 "+row.method+" "+row.name+" by role", async ({orbit,account}) => {
    for (const [index, actor] of actors.entries()) {
      await test.step(actor,async () => {
        const fixture = resources(orbit.db);
        const session = await account(actor);
        if (row.name === "my work") orbit.db.prepare("UPDATE Ticket SET updatedAt=? WHERE id=?").run(new Date(Date.UTC(2040,0,1,0,0,fixture.first.id)).toISOString(),fixture.first.id);
        const response = await runRow(session,row,fixture,row.status[index]);
        if (!response.ok()) return;
        const { p, notice, first, view } = fixture;
        const member = actor !== "outsider";
        if (row.name === "projects" && row.method === "GET")
          expect((await response.json()).some((item:{id:number})=>item.id===p.id)).toBe(member);
        if (row.name === "search") {
          const results = await response.json();
          expect(results.projects.some((item:{id:number})=>item.id===p.id)).toBe(member);
          expect(results.tickets.some((item:{id:number})=>item.id===first.id)).toBe(member);
        }
        if (row.name === "my work") expect((await response.json()).updated.some((item:{id:number})=>item.id===first.id)).toBe(member);
        if (row.name === "views")
          expect((await response.json()).some((item:{id:number})=>item.id===view)).toBe(actor==="developer");
        if (row.name === "notifications")
          expect((await response.json()).items.some((item:{id:number})=>item.id===notice)).toBe(actor==="developer");
        if (row.name === "mark notification")
          expect(orbit.db.prepare("SELECT read FROM Notice WHERE id=?").get(notice)).toEqual({read:actor==="developer"?1:0});
        if (row.name === "auth/me") expect((await response.json()).id).toBe(session.userId);
      });
    }
  });

  if (row.status[4] < 300 && row.status[1] === 403 && /^(project|label|sprint)$/.test(row.name)) {
    test("T1 "+row.method+" "+row.name+" requires manager membership",async ({orbit,account}) => {
      const fixture = resources(orbit.db);
      orbit.db.prepare("DELETE FROM Member WHERE projectId=? AND userId=?").run(fixture.p.id,userId(orbit.db,emails.manager));
      await runRow(await account("manager"),row,fixture,404);
    });
  }

  if (row.archivedStatus!==undefined) {
    test("T1 archived "+row.method+" "+row.name,async ({orbit,account}) => {
      const fixture = resources(orbit.db,true);
      const actor = row.name === "view" && row.method === "DELETE" ? "developer" : "admin";
      await runRow(await account(actor),row,fixture,row.archivedStatus!);
    });
  }
}

test("T1 cross-project payload IDs and nested IDs are rejected without partial writes",async ({orbit,account}) => {
  const own = resources(orbit.db);
  const foreign = resources(orbit.db);
  orbit.db.prepare("DELETE FROM Member WHERE projectId=?").run(foreign.p.id);
  const editor = await account("developer");
  const manager = await account("manager");
  const refs = { parentId:foreign.first.id, labelIds:[foreign.label], sprintId:foreign.sprint, assigneeId:userId(orbit.db,emails.outsider) };
  for (const [key,value] of Object.entries(refs)) {
    expect((await editor.send("POST",own.p.path+"/tickets",{data:{title:"Invalid "+key,[key]:value}})).status()).toBe(400);
    expect((await editor.send("PATCH",own.t,{data:{[key]:value}})).status()).toBe(400);
  }
  expect((await editor.send("POST",own.p.path+"/bulk",{data:{ids:[own.first.id,foreign.first.id],patch:{priority:"Critical"}}})).status()).toBe(404);
  expect((await editor.send("POST",own.p.path+"/bulk",{data:{ids:[own.first.id],labelId:foreign.label}})).status()).toBe(400);
  expect((await editor.send("POST",own.p.path+"/reorder",{data:{ids:[own.first.id,foreign.first.id]}})).status()).toBe(400);
  expect((await editor.send("POST",own.t+"/links",{data:{targetId:foreign.first.id,kind:"blocks"}})).status()).toBe(400);
  expect((await editor.send("DELETE",own.t+"/links",{data:{sourceId:foreign.first.id,targetId:foreign.second.id,kind:"blocks"}})).status()).toBe(404);
  expect((await editor.send("PATCH",own.t+"/comments/"+foreign.comment,{data:{body:"cross-project"}})).status()).toBe(404);
  expect((await editor.send("DELETE",own.t+"/comments/"+foreign.comment)).status()).toBe(404);
  expect((await manager.send("PATCH",own.p.path+"/labels/"+foreign.label,{data:{name:"cross-project"}})).status()).toBe(404);
  expect((await manager.send("DELETE",own.p.path+"/labels/"+foreign.label)).status()).toBe(404);
  const detail = await (await editor.send("GET",own.t)).json();
  expect(detail).toMatchObject({priority:"Medium",parentId:null,sprintId:null,assigneeId:null,labels:[]});
  expect((await (await editor.send("GET",own.p.path+"/tickets")).json()).total).toBe(2);
});

test("T1 public auth endpoints accept each actor and reject missing CSRF or bad credentials",async () => {
  const server = await startOrbit();
  try {
    for (const actor of actors) {
      const session = await openSession(server.baseURL,actor==="anonymous"?undefined:emails[actor]);
      try {
        expect((await session.send("GET","/auth/csrf")).status()).toBe(200);
        const newEmail = "register-"+actor+"@audit.test";
        const signup = await session.send("POST","/auth/register",{data:{name:"Matrix "+actor,email:newEmail,password:demoPassword}});
        expect(signup.status()).toBe(201);
        expect(await signup.json()).toMatchObject({email:newEmail,role:"Reporter"});
        const signedIn = await session.send("POST","/auth/login",{data:{email:emails.reporter,password:demoPassword}});
        expect(signedIn.status()).toBe(200);
        expect((await session.send("POST","/auth/logout")).status()).toBe(204);
        expect((await session.send("GET","/auth/me")).status()).toBe(401);
      } finally { await session.client.dispose(); }
    }
    const anonymous = await request.newContext({baseURL:server.baseURL});
    try {
      for (const endpoint of ["register","login","logout"]) expect((await anonymous.post("/api/auth/"+endpoint)).status()).toBe(403);
      const csrf = (await (await anonymous.get("/api/auth/csrf")).json()).token;
      expect((await anonymous.post("/api/auth/login",{headers:{"X-CSRF-Token":csrf},data:{email:emails.reporter,password:"incorrect password"}})).status()).toBe(401);
    } finally { await anonymous.dispose(); }
  } finally { await server.close(); }
});
