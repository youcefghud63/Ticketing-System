import { test, expect } from "./support/test";
import { png, project, ticket } from "./support/data";

test("F2 project and ticket mutations reach the administrator audit log",async({account,orbit,page})=>{
  const admin=await account("admin"), dev=await account("developer"), p=project(orbit.db);
  const a=ticket(orbit.db,p.id,dev.userId!,{assignee:dev.userId!}), b=ticket(orbit.db,p.id,dev.userId!);
  const send=async(method:string,path:string,data:unknown,expected:number)=>{
    const result=await admin.send(method,path,{data});
    expect(result.status(),await result.text()).toBe(expected);
    return result;
  };
  const label=await (await send("POST",p.path+"/labels",{name:"First label",color:"#555555"},201)).json();
  await send("PATCH",p.path+"/labels/"+label.id,{name:"Final label"},200);
  await send("DELETE",p.path+"/labels/"+label.id,undefined,204);
  await send("POST",p.path+"/sprints",{name:"Planning",startsAt:"2026-01-01",endsAt:"2026-01-07"},201);
  await send("POST",p.path+"/reorder",{ids:[b.id,a.id]},204);
  for(const enabled of [true,false,true,true]){
    expect((await dev.send("PUT","/tickets/"+a.id+"/watch",{data:{enabled}})).status()).toBe(204);
  }
  await send("PATCH",p.path,{memberChanges:{remove:[dev.userId]}},200);
  const audit=await (await admin.send("GET","/admin/audit")).json();
  const event=(action:string, detail:Record<string,unknown>, ticketId:number|null=null)=>expect.objectContaining({action,ticketId,detail:expect.objectContaining(detail)});
  expect(audit).toEqual(expect.arrayContaining([
    event("Created label",{projectId:p.id,label:expect.objectContaining({id:label.id})}),
    event("Updated label",{before:expect.objectContaining({name:"First label"}),after:expect.objectContaining({name:"Final label"})}),
    event("Deleted label",{label:expect.objectContaining({id:label.id,name:"Final label"})}),
    event("Created sprint",{projectId:p.id,name:"Planning"}),
    event("Changed backlog rank",{from:1,to:2},a.id),event("Changed backlog rank",{from:2,to:1},b.id),
    event("Stopped watching",{userId:dev.userId},a.id),event("Removed former member watch",{userId:dev.userId},a.id),
    event("Unassigned removed member",{from:dev.userId,to:null},a.id)
  ]));
  expect(audit.filter((row:{ticketId:number;action:string})=>row.ticketId===a.id&&row.action==="Started watching")).toHaveLength(2);
  await page.context().addCookies((await admin.client.storageState()).cookies);
  await page.goto("/admin");
  await page.getByRole("button",{name:"Audit log"}).click();
  const row=page.locator(".admin-row").filter({hasText:"Unassigned removed member"}).first();
  await row.getByText("Change details").click();
  await expect(row.locator("pre")).toContainText('"from": '+dev.userId);
  await expect(row.getByRole("link")).toHaveAttribute("href","/tickets/"+a.id);
});

test("F4 an older notification opens its ticket and is marked read",async({account,page,orbit})=>{
  const actor=await account("reporter"),p=project(orbit.db),t=ticket(orbit.db,p.id,actor.userId!);
  const insert=orbit.db.prepare("INSERT INTO Notice(userId,ticketId,kind,message) VALUES (?,?,'comment',?)");
  const older=insert.run(actor.userId,t.id,"Older page notification").lastInsertRowid;
  for(let i=0;i<30;i++)insert.run(actor.userId,t.id,"Recent notification "+i);
  await page.context().addCookies((await actor.client.storageState()).cookies);
  await page.goto(p.path+"/board");
  await page.getByRole("button",{name:/Notifications \(/}).click();
  await expect(page.getByText("Older page notification")).toHaveCount(0);
  await page.getByRole("button",{name:"Next notifications"}).click();
  await expect(page.getByRole("button",{name:"Previous notifications"})).toBeEnabled();
  await page.getByRole("button",{name:/Older page notification/}).click();
  await expect(page).toHaveURL(new RegExp("/tickets/"+t.id+"$"));
  expect(orbit.db.prepare("SELECT read FROM Notice WHERE id=?").get(older)).toEqual({read:1});
});

test("F1 F3 F5 sprint creation uses the selected sprint from both entry points",async({page,orbit,account})=>{
  const actor=await account("manager"),p=project(orbit.db);
  const result=await actor.send("POST",p.path+"/sprints",{data:{name:"Delivery sprint",startsAt:"2026-01-01",endsAt:"2026-01-07"}});
  expect(result.status()).toBe(201);
  const sprint=await result.json();
  await page.context().addCookies((await actor.client.storageState()).cookies);
  await page.goto(p.path+"/sprints");
  await page.getByRole("button",{name:/Delivery sprint/}).click();
  await expect(page.getByRole("button",{name:"Start sprint"})).toBeVisible();
  await expect(page.getByText(/burndown/i)).toHaveCount(0);
  for(const [entry,title] of [[page.locator("main"),"From sprint"],[page.locator("header.topbar"),"From header"]] as const){
    await entry.getByRole("button",{name:"New ticket",exact:true}).click();
    const dialog=page.getByRole("dialog");
    await expect(dialog.getByRole("combobox",{name:"Sprint",exact:true})).toHaveValue(String(sprint.id));
    await dialog.getByLabel("Title",{exact:true}).fill(title);
    await dialog.getByRole("button",{name:"Create ticket"}).click();
    await expect(page.getByRole("row").filter({hasText:title})).toBeVisible();
    expect(orbit.db.prepare("SELECT sprintId FROM Ticket WHERE projectId=? AND title=?").get(p.id,title)).toEqual({sprintId:sprint.id});
  }
  await expect(page.getByRole("columnheader",{name:"Priority"})).toBeVisible();
  await expect(page.locator("thead button")).toHaveCount(0);
});

test("F5 swimlane forms persist the chosen column, assignee and priority defaults",async({account,page,orbit})=>{
  const actor=await account("developer"),p=project(orbit.db);
  ticket(orbit.db,p.id,actor.userId!,{assignee:actor.userId!});
  await page.context().addCookies((await actor.client.storageState()).cookies);
  await page.goto(p.path+"/board");
  for(const [group,lane,field,value] of [["Assignee","Jordan Lee","Assignee",String(actor.userId)],["Priority","Critical","Priority","Critical"]]){
    await page.getByLabel("Group board by").selectOption(group);
    const section=page.locator(".board-lane").filter({has:page.getByRole("heading",{name:lane,exact:true})});
    await section.getByRole("button",{name:"New In Review ticket"}).click();
    const dialog=page.getByRole("dialog");
    await expect(dialog.getByRole("combobox",{name:field,exact:true})).toHaveValue(value);
    await dialog.getByLabel("Title").fill("New in "+lane);
    await dialog.getByRole("button",{name:"Create ticket"}).click();
    await expect(section.getByRole("region",{name:"In Review column"}).getByRole("button",{name:"New in "+lane,exact:true})).toBeVisible();
  }
});

test("F6 removing an upload in ticket details deletes the stored file and records activity",async({account,page,orbit})=>{
  const actor=await account("developer"),p=project(orbit.db),t=ticket(orbit.db,p.id,actor.userId!);
  await page.context().addCookies((await actor.client.storageState()).cookies);
  await page.goto("/tickets/"+t.id);
  await page.getByLabel("Attach a PNG, JPEG or PDF file").setInputFiles({name:"remove-me.png",mimeType:"image/png",buffer:png});
  const file=page.getByRole("link",{name:/remove-me\.png/});
  await expect(file).toBeVisible();
  const path=(await file.getAttribute("href"))!.replace(/^\/api/,"");
  await page.getByRole("button",{name:"Remove remove-me.png"}).click();
  await expect(file).toHaveCount(0);
  expect((await actor.send("GET",path)).status()).toBe(404);
  expect(orbit.db.prepare("SELECT count(*) AS n FROM Attachment WHERE ticketId=?").get(t.id)).toEqual({n:0});
  await page.getByRole("button",{name:"Activity",exact:true}).click();
  await expect(page.locator(".activity-list").getByText(/Removed attachment/).first()).toBeVisible();
});
