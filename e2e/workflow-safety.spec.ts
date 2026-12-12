import type { Page } from "@playwright/test";
import { test, expect, emails, openSession, type Session } from "./support/test";
import { startOrbit } from "./support/server";
import { project, ticket, userId } from "./support/data";

async function visit(page:Page, session:Session, path:string) {
  await page.context().addCookies((await session.client.storageState()).cookies);
  await page.goto(path);
}

test("T3 ticket pagination returns stable, disjoint pages and a project-local total",async ({orbit,account,page}) => {
  const dev=await account("developer"), id=dev.userId!;
  const p=project(orbit.db), other=project(orbit.db);
  const tickets=Array.from({length:53},(_,n)=>ticket(orbit.db,p.id,id,{title:"Page ticket "+(n+1)}));
  ticket(orbit.db,other.id,id,{title:"Other project's ticket"});
  for(const [pageNumber,expected] of [[1,tickets.slice(0,50)],[2,tickets.slice(50)],[3,[]]] as const){
    const data=await (await dev.send("GET",p.path+"/tickets?page="+pageNumber)).json();
    expect(data).toMatchObject({total:53,page:pageNumber});
    expect(data.tickets.map((row:{id:number})=>row.id)).toEqual(expected.map(row=>row.id));
  }
  await visit(page,dev,p.path+"/list");
  await expect(page.getByText("Page 1 of 2")).toBeVisible();
  await page.getByRole("button",{name:"Next page"}).click();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await expect(page.getByRole("button",{name:"Page ticket 53",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Page ticket 1",exact:true})).toHaveCount(0);
});

test("B1 switching to Backlog resets pagination and selection",async ({orbit,account,page}) => {
  const dev=await account("developer"), p=project(orbit.db);
  ticket(orbit.db,p.id,dev.userId!,{title:"Only backlog ticket"});
  for(let n=0;n<52;n++) ticket(orbit.db,p.id,dev.userId!,{title:"Completed "+n,status:"Done"});
  await visit(page,dev,p.path+"/list");
  await page.getByRole("button",{name:"Next page"}).click();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await page.getByRole("checkbox",{name:"Select "+p.key+"-51",exact:true}).check();
  await expect(page.getByText("1 selected")).toBeVisible();
  const backlog=page.getByRole("navigation").getByRole("link",{name:"Backlog",exact:true});
  await backlog.click();
  await expect(page).toHaveURL(new RegExp(p.path+"/backlog$"));
  test.fail(true,"B1: route changes keep the previous view's page and selected IDs");
  await expect(page.getByRole("button",{name:"Only backlog ticket",exact:true})).toBeVisible({timeout:2500});
  await expect(page.getByText("1 selected")).toHaveCount(0);
});

test("T3 changing views makes a list-only ticket unavailable for selection in Backlog",async ({orbit,account,page}) => {
  const dev=await account("developer"), p=project(orbit.db);
  ticket(orbit.db,p.id,dev.userId!,{title:"Visible in backlog"});
  const done=ticket(orbit.db,p.id,dev.userId!,{title:"List only",status:"Done"});
  await visit(page,dev,p.path+"/list");
  await page.getByRole("checkbox",{name:"Select "+p.key+"-"+done.number,exact:true}).check();
  await expect(page.getByText("1 selected")).toBeVisible();
  await page.getByRole("navigation").getByRole("link",{name:"Backlog",exact:true}).click();
  await expect(page.getByRole("button",{name:"Visible in backlog",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"List only",exact:true})).toHaveCount(0);
  await expect(page.getByRole("checkbox",{name:"Select "+p.key+"-"+done.number,exact:true})).toHaveCount(0);
});

test("B2 deleting the applied view clears its filters in the browser",async ({orbit,account,page}) => {
  const dev=await account("developer"), p=project(orbit.db);
  ticket(orbit.db,p.id,dev.userId!,{title:"Critical item",priority:"Critical"});
  ticket(orbit.db,p.id,dev.userId!,{title:"Low item",priority:"Low"});
  const created=await dev.send("POST",p.path+"/views",{data:{name:"Critical only",filters:{priority:"Critical"}}});
  expect(created.status()).toBe(200);
  await visit(page,dev,p.path+"/list");
  const views=page.getByLabel("Saved views");
  await views.selectOption({label:"Critical only"});
  await expect(page.getByRole("button",{name:"Critical item",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Low item",exact:true})).toHaveCount(0);
  await page.getByRole("button",{name:/^Filter/}).click();
  await page.getByRole("button",{name:"Save view",exact:true}).click();
  await page.getByRole("button",{name:"Delete selected view",exact:true}).click();
  await expect(views).toHaveValue("");
  await expect.poll(async()=>await (await dev.send("GET",p.path+"/views")).json()).toEqual([]);
  test.fail(true,"B2: deleting the applied view leaves the old filters attached");
  await expect(page.getByRole("button",{name:"Low item",exact:true})).toBeVisible({timeout:2500});
});

test("T3 explicitly removing a member revokes access and clears removed assignments and watches",async ({orbit,account}) => {
  const dev=await account("developer"), admin=await account("admin");
  const p=project(orbit.db,[dev.userId!]);
  const t=ticket(orbit.db,p.id,admin.userId!,{assignee:dev.userId!});
  const path="/tickets/"+t.id;
  expect((await dev.send("PUT",path+"/watch",{data:{enabled:true}})).status()).toBe(204);
  const previous=await (await dev.send("GET",path)).json();
  expect(previous).toMatchObject({assigneeId:dev.userId,watches:[{userId:dev.userId}]});
  const update=await admin.send("PATCH",p.path,{data:{memberChanges:{add:[admin.userId],remove:[dev.userId]}}});
  expect(update.status()).toBe(200);
  expect((await update.json()).members.map((row:{userId:number})=>row.userId)).toEqual([admin.userId]);
  expect((await dev.send("GET",path)).status()).toBe(404);
  expect((await (await admin.send("GET",path)).json()).assigneeId).toBeNull();
  expect(orbit.db.prepare("SELECT count(*) AS n FROM Watch WHERE ticketId=?").get(t.id)).toEqual({n:0});
});

test("B7 saving only the project name preserves members outside the directory cap",async ({orbit,account,page}) => {
  const admin=await account("admin");
  const insert=orbit.db.prepare("INSERT INTO User (email,name,password,role,preferences) VALUES (?,?,?,'Developer','{}')");
  let omitted=0;
  orbit.db.exec("BEGIN");
  try {
    for(let n=0;n<1002;n++){
      const entry=String(n).padStart(4,"0");
      omitted=Number(insert.run("scale-"+entry+"@audit.test","ZZZ "+entry,"unused test value").lastInsertRowid);
    }
    orbit.db.exec("COMMIT");
  } catch (error) {
    orbit.db.exec("ROLLBACK");
    throw error;
  }
  try {
    const p=project(orbit.db,[admin.userId!,omitted]);
    const t=ticket(orbit.db,p.id,admin.userId!,{assignee:omitted});
    orbit.db.prepare("INSERT INTO Watch (ticketId,userId) VALUES (?,?)").run(t.id,omitted);
    const before=await (await admin.send("GET","/tickets/"+t.id)).json();
    expect(before.assigneeId).toBe(omitted);
    await visit(page,admin,p.path+"/settings");
    await expect(page.getByRole("checkbox",{name:"ZZZ 1001"})).toBeChecked();
    await page.getByLabel("Name",{exact:true}).fill("Only the name changed");
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==="PATCH"&&r.url().endsWith("/api"+p.path)),
      page.getByRole("button",{name:"Save project",exact:true}).click()
    ]);
    expect(response.status()).toBe(200);
    const saved=await response.json();
    expect(saved.name).toBe("Only the name changed");
    const assigned=await (await admin.send("GET","/tickets/"+t.id)).json();
    expect(response.request().postDataJSON()).not.toHaveProperty("memberChanges");
    expect(response.request().postDataJSON()).not.toHaveProperty("memberIds");
    expect({retained:saved.members.some((row:{userId:number})=>row.userId===omitted),assignee:assigned.assigneeId}).toEqual({retained:true,assignee:omitted});
    expect(orbit.db.prepare("SELECT userId FROM Watch WHERE ticketId=?").get(t.id)).toEqual({userId:omitted});
  } finally { orbit.db.prepare("DELETE FROM User WHERE email LIKE ?").run("scale-%@audit.test"); }
});

test("T4 CSV export escapes delimiters, quotes, newlines and formula-leading cells",async ({orbit,account}) => {
  const dev=await account("developer"), p=project(orbit.db);
  ticket(orbit.db,p.id,dev.userId!,{title:'=SUM(1,2)',description:'A "quoted", cell\nsecond line'});
  const other=project(orbit.db);
  ticket(orbit.db,other.id,dev.userId!,{title:"Other project CSV"});
  const csv=await dev.send("GET",p.path+"/export");
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-type"]).toContain("text/csv");
  const text=await csv.text();
  expect(text).toMatch(/^ID,Title,Description,Type,Status,Priority,Assignee,Reporter,Labels,Due date,Estimate\r\n/);
  expect(text).toContain('"'+p.key+'-1","\'=SUM(1,2)","A ""quoted"", cell\nsecond line","Task"');
  expect(text).not.toContain("Other project CSV");
});

test("T4 metrics select the right project and dashboard computes resolution duration",async ({orbit,account,page}) => {
  const dev=await account("developer"), p=project(orbit.db);
  const created="2026-12-01T12:00:00.000Z", resolved="2026-12-03T12:00:00.000Z";
  ticket(orbit.db,p.id,dev.userId!,{status:"Done",priority:"High",estimate:5,created,resolved,assignee:dev.userId!});
  ticket(orbit.db,p.id,dev.userId!,{status:"To Do",priority:"Low",estimate:2});
  ticket(orbit.db,project(orbit.db).id,dev.userId!,{status:"Done",estimate:100});
  const metrics=await (await dev.send("GET",p.path+"/metrics")).json();
  expect(metrics).toHaveLength(2);
  expect(metrics[0]).not.toHaveProperty("sprintId");
  expect(metrics[0]).not.toHaveProperty("estimate");
  expect(metrics).toEqual(expect.arrayContaining([
    expect.objectContaining({status:"Done",priority:"High",createdAt:created,resolvedAt:resolved,assignee:{name:"Jordan Lee"}}),
    expect.objectContaining({status:"To Do",priority:"Low",resolvedAt:null,assignee:null})
  ]));
  await visit(page,dev,p.path+"/dashboard");
  const summary=(label:string)=>page.locator(".stats .panel").filter({has:page.getByText(label,{exact:true})});
  await expect(summary("Total tickets").locator("strong")).toHaveText("2");
  await expect(summary("Resolved").locator("strong")).toHaveText("1");
  await expect(summary("Average resolution time").locator("strong")).toHaveText("2.0 days");
});

test("T3 notification pagination and owner-only mark-all preserve other accounts",async ({orbit,account}) => {
  const dev=await account("developer"), p=project(orbit.db), author=dev.userId!;
  const t=ticket(orbit.db,p.id,author);
  const insert=orbit.db.prepare("INSERT INTO Notice (userId,ticketId,kind,message) VALUES (?,?,?,?)");
  const ids=Array.from({length:33},(_,n)=>Number(insert.run(author,t.id,"comment","Audit notice "+n).lastInsertRowid));
  const other=Number(insert.run(userId(orbit.db,emails.manager),t.id,"comment","Other notice").lastInsertRowid);
  expect((await dev.send("PATCH","/preferences",{data:{due:false}})).status()).toBe(200);
  const first=await (await dev.send("GET","/notifications")).json(), second=await (await dev.send("GET","/notifications?page=2")).json();
  expect(first.items).toHaveLength(30);
  expect(first.items.map((row:{id:number})=>row.id)).toEqual(ids.slice(3).reverse());
  expect(second.items.slice(0,3).map((row:{id:number})=>row.id)).toEqual(ids.slice(0,3).reverse());
  const mark=await dev.send("POST","/notifications/read",{data:{}});
  expect(mark.status()).toBe(204);
  expect((await (await dev.send("GET","/notifications")).json()).unread).toBe(0);
  expect(orbit.db.prepare("SELECT read FROM Notice WHERE id=?").get(other)).toEqual({read:0});
});

test.describe("T4 calendar boundaries",()=>{
  test.use({timezoneId:"America/Los_Angeles"});
  const now="2026-12-02T02:00:00.000Z"; // December 1 in the browser's configured zone.

  test("T4 My Work includes past incomplete tickets and excludes Done, today, and undated",async () => {
    const server=await startOrbit({now});
    try {
      const dev=await openSession(server.baseURL,emails.developer);
      try {
        const p=project(server.db), id=dev.userId!;
        const overdue=ticket(server.db,p.id,id,{due:"2026-11-30",assignee:id});
        ticket(server.db,p.id,id,{due:"2026-11-30",status:"Done",assignee:id});
        ticket(server.db,p.id,id,{due:"2026-12-02",assignee:id});
        ticket(server.db,p.id,id,{assignee:id});
        const result=await (await dev.send("GET","/me/work")).json();
        expect(result.overdue.filter((row:{project:{id:number}})=>row.project.id===p.id).map((row:{id:number})=>row.id)).toEqual([overdue.id]);
      } finally { await dev.client.dispose(); }
    } finally { await server.close(); }
  });

  test("B3 completed tickets are excluded from the overdue filter",async ({orbit,account}) => {
    const dev=await account("developer"), p=project(orbit.db), id=dev.userId!;
    const open=ticket(orbit.db,p.id,id,{due:"2020-01-01",assignee:id});
    ticket(orbit.db,p.id,id,{status:"Done",due:"2020-01-01",assignee:id});
    const response=await dev.send("GET",p.path+"/tickets?due=overdue");
    expect(response.status()).toBe(200);
    const data=await response.json();
    expect(data.tickets.some((row:{id:number})=>row.id===open.id)).toBe(true);
    test.fail(true,"B3: the project filter includes completed tickets");
    expect(data.tickets.map((row:{id:number})=>row.id)).toEqual([open.id]);
  });

  test("B3 the API and UI agree at a UTC versus local date boundary",async ({page}) => {
    const server=await startOrbit({now});
    try {
      const dev=await openSession(server.baseURL,emails.developer);
      try {
        const p=project(server.db), id=dev.userId!;
        const t=ticket(server.db,p.id,id,{title:"Boundary ticket",due:"2026-12-01",assignee:id});
        // Freeze the browser just for its calendar comparison.
        await page.clock.setFixedTime(new Date(now));
        await visit(page,dev,server.baseURL+p.path+"/list");
        const row=page.getByRole("row").filter({hasText:t.title});
        await expect(row).toBeVisible();
        const badge=await row.locator("td").last().evaluate(node=>node.classList.contains("overdue"));
        const response=await dev.send("GET",p.path+"/tickets?due=overdue");
        expect(response.status()).toBe(200);
        const {tickets}=await response.json();
        test.fail(true,"B3: the project filter and browser compare different calendar days");
        expect(tickets.some((item:{id:number})=>item.id===t.id)).toBe(badge);
      } finally { await dev.client.dispose(); }
    } finally { await server.close(); }
  });
});
