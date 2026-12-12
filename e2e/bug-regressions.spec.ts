import type { Page } from "@playwright/test";
import { test, expect, openSession, emails, type Session } from "./support/test";
import { project, ticket } from "./support/data";

async function visit(page:Page,actor:Session,path:string){
  await page.context().addCookies((await actor.client.storageState()).cookies);
  await page.goto(path);
}

test("B4 ticket route and unavailable projects never inherit another project",async({account,orbit,page})=>{
  const dev=await account("developer"),p=project(orbit.db),t=ticket(orbit.db,p.id,dev.userId!);
  await visit(page,dev,"/tickets/"+t.id);
  await expect(page.getByRole("heading",{name:t.title})).toBeVisible();
  await expect(page.locator(".project-switch")).toContainText(p.name);
  orbit.db.prepare("DELETE FROM Member WHERE projectId=? AND userId=?").run(p.id,dev.userId);
  await page.goto(p.path+"/board");
  await expect(page.getByText("Project not found")).toBeVisible();
  await expect(page.locator(".top-create")).toHaveCount(0);
  orbit.db.prepare("DELETE FROM Project WHERE id=?").run(p.id);
  await page.reload();
  await expect(page.locator(".project-switch")).toContainText("Select a project");
});

test("B5 equal display names have separate dashboard groups",async({account,orbit,page})=>{
  const a=await account("developer"),b=await account("manager"),p=project(orbit.db);
  orbit.db.prepare("UPDATE User SET name='Same name' WHERE id in (?,?)").run(a.userId,b.userId);
  try{
    for(const actor of [a,b])ticket(orbit.db,p.id,a.userId!,{assignee:actor.userId!});
    await visit(page,a,p.path+"/dashboard");
    const section=page.locator("section.chart").filter({hasText:"Tickets by assignee"});
    await expect(section.locator(".recharts-bar-rectangle")).toHaveCount(2);
  }finally{
    orbit.db.prepare("UPDATE User SET name=? WHERE id=?").run("Jordan Lee",a.userId);
    orbit.db.prepare("UPDATE User SET name=? WHERE id=?").run("Maya Chen",b.userId);
  }
});

test("B6 related search paginates same-project candidates before applying the limit",async({account,orbit,page})=>{
  const a=await account("developer"),p=project(orbit.db),t=ticket(orbit.db,p.id,a.userId!);
  const others=Array.from({length:52},(_,i)=>ticket(orbit.db,p.id,a.userId!,{title:"Candidate "+i}));
  const foreign=project(orbit.db);
  for(let i=0;i<15;i++)ticket(orbit.db,foreign.id,a.userId!,{title:"Candidate foreign "+i});
  await visit(page,a,"/tickets/"+t.id);
  await page.getByRole("button",{name:"Link ticket"}).click();
  await page.getByLabel("Find ticket to link").fill("Candidate");
  await page.getByRole("button",{name:"More matching tickets"}).click();
  await page.getByLabel("Linked ticket").selectOption(String(others[51].id));
  await page.getByRole("button",{name:"Link",exact:true}).click();
  await expect(page.getByRole("link",{name:/Candidate 51/})).toBeVisible();
});

test("B8 a preference is pending until its write completes",async({account,page})=>{
  const a=await account("developer");
  await visit(page,a,"/settings");
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve});
  await page.route("**/api/preferences",async route=>{
    if(route.request().method()==="PATCH")await gate;
    await route.continue();
  });
  const box=page.getByRole("checkbox",{name:"Upcoming due dates"});
  try{await box.click();await expect(box).toBeDisabled({timeout:1200})}finally{release()}
  await expect(box).toBeEnabled();
});

test("B9 mobile account menu is accessible after opening it in the drawer",async({account,page})=>{
  await page.setViewportSize({width:390,height:800});
  await visit(page,await account("developer"),"/work");
  await page.getByLabel("Open navigation").click();
  await page.locator(".sidebar-user").click();
  await expect(page.locator(".drawer-backdrop")).toHaveCount(0);
  await expect(page.getByLabel("Close user menu")).toBeFocused();
});
test("B10 banner animations finish without requiring OS reduced motion",async({account,orbit,page})=>{
  await page.emulateMedia({reducedMotion:"no-preference"});
  await visit(page,await account("developer"),project(orbit.db).path+"/list");
  await expect(page.locator(".project-orbit")).toBeVisible();
  expect(await page.locator(".project-orbit").evaluate(el=>el.getAnimations({subtree:true}).every(a=>a.effect?.getTiming().iterations!==Infinity))).toBe(true);
});

test("B11 archived records allow only a standalone restore",async({account,orbit})=>{
  const a=await account("admin"),p=project(orbit.db,[],true);
  for(const data of [{name:"Changed"},{archived:false,name:"Changed"}])
    expect((await a.send("PATCH",p.path,{data})).status()).toBe(409);
  expect((await a.send("PATCH",p.path,{data:{archived:false}})).status()).toBe(200);
  expect(orbit.db.prepare("SELECT name FROM Project WHERE id=?").get(p.id)).toEqual({name:p.name});
});

test("B12 exactly 50 accounts do not offer an empty second admin page",async({account,orbit,page})=>{
  const a=await account("admin"),db=orbit.db;
  const n=Number(db.prepare("SELECT count(*) AS n FROM User").get()!.n);
  const insert=db.prepare("INSERT INTO User (email,name,password,role,preferences) VALUES (?,'Identical','unused','Reporter','{}')");
  for(let i=n;i<50;i++)insert.run("b12"+i+"@orbit.test");
  await visit(page,a,"/admin");
  await expect(page.locator(".admin-row")).toHaveCount(50);
  await expect(page.getByRole("button",{name:"Next page"})).toHaveCount(0);
});

test("concurrent editors cannot overwrite a stale ticket revision",async({account,orbit})=>{
  const a=await account("developer"),b=await account("manager"),p=project(orbit.db),t=ticket(orbit.db,p.id,a.userId!);
  const path="/tickets/"+t.id;
  const before=await (await b.send("GET",path)).json();
  const edit=(actor:Session,title:string)=>actor.send("PATCH",path,{data:{title,expectedUpdatedAt:before.updatedAt}});
  expect((await edit(a,"First edit")).status()).toBe(200);
  expect((await edit(b,"Stale edit")).status()).toBe(409);
  expect((await (await b.send("GET",path)).json()).title).toBe("First edit");
});

test("expired sessions during an action return to sign-in",async({orbit,page})=>{
  const a=await openSession(orbit.baseURL,emails.developer);
  try{
    await visit(page,a,"/settings");
    const box=page.getByRole("checkbox",{name:"Upcoming due dates"});
    await expect(box).toBeVisible();
    const cookie=(await a.client.storageState()).cookies.find(c=>c.name==="orbit_session")!;
    const {jti}=JSON.parse(Buffer.from(cookie.value.split(".")[1],"base64url").toString());
    orbit.db.prepare("UPDATE Session SET expiresAt=? WHERE id=?").run("2000-01-01T00:00:00.000Z",jti);
    await box.click();
    await expect(page.getByRole("heading",{name:"Sign in to Orbit"})).toBeVisible();
  }finally{await a.client.dispose()}
});

test("empty and oversized titles are rejected with visible feedback",async({account,orbit,page})=>{
  const a=await account("developer"),p=project(orbit.db),t=ticket(orbit.db,p.id,a.userId!);
  for(const title of ["","   ","x".repeat(201)]){
    expect((await a.send("PATCH","/tickets/"+t.id,{data:{title}})).status()).toBe(400);
  }
  await visit(page,a,"/tickets/"+t.id);
  await page.getByLabel("Edit title").click();
  await page.getByLabel("Title",{exact:true}).fill("   ");
  await page.getByRole("button",{name:"Save",exact:true}).click();
  await expect(page.getByRole("alert")).toBeVisible();
});

test("a failed drag restores its card after the optimistic board move",async({account,orbit,page})=>{
  const actor=await account("developer"),p=project(orbit.db),t=ticket(orbit.db,p.id,actor.userId!);
  await visit(page,actor,p.path+"/board");
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve});
  await page.route("**/api/tickets/"+t.id,async route=>{
    if(route.request().method()!=="PATCH")return route.continue();
    await gate;
    await route.abort("failed");
  });
  const source=page.getByRole("region",{name:"Backlog column"}),target=page.getByRole("region",{name:"To Do column"});
  const move=source.getByRole("button",{name:"Move "+p.key+"-"+t.number});
  await move.focus();await page.keyboard.press("Space");
  await expect(move).toHaveAttribute("aria-pressed","true");
  await expect.poll(async()=>{
    if((await target.getAttribute("class"))?.includes("drop-target"))return true;
    await page.keyboard.press("ArrowRight");return false;
  }).toBe(true);
  try{
    await page.keyboard.press("Space");
    await expect(target.getByRole("button",{name:t.title,exact:true})).toBeVisible();
  }finally{release()}
  await expect(source.getByRole("button",{name:t.title,exact:true})).toBeVisible();
  expect(orbit.db.prepare("SELECT status FROM Ticket WHERE id=?").get(t.id)).toEqual({status:"Backlog"});
});

test("a ticket edit after membership removal clears stale controls",async({account,orbit,page})=>{
  const dev=await account("developer"),admin=await account("admin"),p=project(orbit.db),t=ticket(orbit.db,p.id,dev.userId!);
  await visit(page,dev,"/tickets/"+t.id);
  await page.getByLabel("Edit title").click();
  await page.getByRole("textbox",{name:"Title",exact:true}).fill("Stale member edit");
  expect((await admin.send("PATCH",p.path,{data:{memberChanges:{remove:[dev.userId]}}})).status()).toBe(200);
  await page.getByRole("button",{name:"Save",exact:true}).click();
  await expect(page.locator(".top-create")).toHaveCount(0);
  await expect(page.getByRole("textbox",{name:"Title",exact:true})).toHaveCount(0);
  expect(orbit.db.prepare("SELECT title FROM Ticket WHERE id=?").get(t.id)).toEqual({title:t.title});
});

test("B8 label changes lock the label set until the write is visible",async({account,orbit,page})=>{
  const a=await account("developer"),p=project(orbit.db),t=ticket(orbit.db,p.id,a.userId!);
  orbit.db.prepare("INSERT INTO Label (name,color,projectId) VALUES ('Review','#112233',?)").run(p.id);
  await visit(page,a,"/tickets/"+t.id);
  const label=page.getByRole("checkbox",{name:"Review",exact:true});
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve});
  await page.route("**/api/tickets/"+t.id,async route=>{
    if(route.request().method()==="PATCH")await gate;
    await route.continue();
  });
  try{await label.click();await expect(label).toBeDisabled()}finally{release()}
  await expect(label).toBeEnabled();
  await expect(label).toBeChecked();
  await page.reload();await expect(label).toBeChecked();
});