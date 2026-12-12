import type { Page } from "@playwright/test";
import { demoPassword, expect, test } from "./support/test";
import { makePdf } from "./support/data";

async function login(page:Page,email="alex@orbit.test"){
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(demoPassword);
  await page.getByRole("button",{name:"Sign in",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Website Redesign"})).toBeVisible();
}
test("creates a ticket, locates it in search, and edits its status and comments",async({page})=>{
  await login(page);
  const title="E2E navigation "+Date.now();
  await page.getByRole("button",{name:"New ticket",exact:true}).click();
  const dialog=page.getByRole("dialog");
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByRole("button",{name:"Create ticket"}).click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press("Control+k");
  await page.getByRole("textbox",{name:"Search tickets, projects and people"}).fill(title);
  await page.getByRole("link",{name:new RegExp(title)}).click();
  await expect(page.getByRole("heading",{name:title})).toBeVisible();
  await page.getByLabel("Status",{exact:true}).selectOption("In Progress");
  await expect(page.getByLabel("Status",{exact:true})).toHaveValue("In Progress");
  await page.getByRole("textbox",{name:"Comment",exact:true}).fill("Verified in Chromium.");
  await page.getByRole("button",{name:"Comment",exact:true}).click();
  await expect(page.getByText("Verified in Chromium.",{exact:true})).toBeVisible();
});
test("reporters can open tickets but cannot edit them",async({page})=>{
  await login(page,"casey@orbit.test");
  await page.getByRole("button",{name:"Define navigation information architecture"}).click();
  const dialog=page.getByRole("dialog");
  await expect(dialog.getByRole("heading",{name:"Define navigation information architecture"})).toBeVisible();
  await expect(dialog.getByRole("button",{name:"Edit title"})).toHaveCount(0);
  await expect(dialog.getByLabel("Status",{exact:true})).toBeDisabled();
  await dialog.getByRole("button",{name:"Close",exact:true}).click();
  await page.getByRole("button",{name:"User menu"}).click();
  await page.getByRole("button",{name:"Sign out"}).click();
  await expect(page.getByRole("heading",{name:"Sign in to Orbit"})).toBeVisible();
});

test("reporter registration starts without project access and CSRF protects writes",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"New to Orbit? Create an account"}).click();
  await page.getByLabel("Name",{exact:true}).fill("E2E Reporter");
  await page.getByLabel("Email").fill("reporter-"+Date.now()+"@orbit.test");
  await page.getByLabel("Password").fill(demoPassword);
  await page.getByRole("button",{name:"Create account",exact:true}).click();
  await expect(page.getByRole("heading",{name:"My Work"})).toBeVisible();
  expect((await page.request.get("/api/projects")).status()).toBe(200);
  expect(await (await page.request.get("/api/projects")).json()).toEqual([]);
  expect((await page.request.get("/api/tickets/1")).status()).toBe(404);
  expect((await page.request.post("/api/auth/logout")).status()).toBe(403);
  const {token}=await (await page.request.get("/api/auth/csrf")).json();
  expect((await page.request.patch("/api/tickets/1",{data:{status:"Done"},headers:{"X-CSRF-Token":token}})).status()).toBe(403);
});

test("board supports keyboard moves and stays navigable on mobile in dark mode",async({page})=>{
  await page.emulateMedia({reducedMotion:"reduce"});
  await login(page);
  const move=page.getByRole("button",{name:"Move WEB-2",exact:true});
  const statuses=["Backlog","To Do","In Progress","In Review","Done"];
  const current=await move.locator("xpath=ancestor::section[@aria-label][1]").getAttribute("aria-label");
  const index=statuses.findIndex(status=>status+" column"===current);
  const direction=index===statuses.length-1?-1:1;
  await move.focus();
  const target=page.getByRole("region",{name:statuses[index+direction]+" column"});
  await page.keyboard.press("Space");
  await expect(move).toHaveAttribute("aria-pressed","true");
  // The keyboard sensor attaches its key listener asynchronously after pickup.
  await expect.poll(async()=>{
    if((await target.getAttribute("class"))?.includes("drop-target")) return true;
    await page.keyboard.press(direction===1?"ArrowRight":"ArrowLeft");
    return false;
  },{intervals:[100,250]}).toBe(true);
  await page.keyboard.press("Space");
  await expect(target.getByRole("button",{name:"Move WEB-2",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"User menu"}).click();
  await page.getByRole("button",{name:"Dark mode"}).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await page.getByRole("button",{name:"Close user menu"}).click();
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button",{name:"Open navigation"}).click();
  await page.getByRole("navigation").getByRole("link",{name:"Backlog",exact:true}).click();
  await expect(page.getByRole("table")).toBeVisible();
});

test("project API records sprint, ticket, attachment and archival changes",async({page})=>{
  await login(page);
  const {token}=await (await page.request.get("/api/auth/csrf")).json();
  const headers={"X-CSRF-Token":token};
  const key="Q"+Date.now().toString(36).slice(-6).toUpperCase();
  const created=await page.request.post("/api/projects",{headers,data:{key,name:"QA "+key,color:"#624bd3"}});
  expect(created.status()).toBe(201);
  const project=await created.json();
  const base="/api/projects/"+project.id;
  const sprintResponse=await page.request.post(base+"/sprints",{headers,data:{name:"QA sprint",startsAt:"2026-01-01",endsAt:"2026-01-07"}});
  expect(sprintResponse.status()).toBe(201);
  const sprint=await sprintResponse.json();
  const sprintPath="/api/sprints/"+sprint.id;
  expect((await page.request.patch(sprintPath,{headers,data:{status:"Active"}})).ok()).toBeTruthy();
  const parentResponse=await page.request.post(base+"/tickets",{headers,data:{title:"Parent ticket"}});
  expect(parentResponse.status()).toBe(201);
  const parent=await parentResponse.json();
  const childResponse=await page.request.post(base+"/tickets",{headers,data:{title:"Child ticket",parentId:parent.id,sprintId:sprint.id,labelIds:[]}});
  expect(childResponse.status()).toBe(201);
  const child=await childResponse.json(), ticketPath="/api/tickets/"+child.id;
  expect([parent.number,child.number]).toEqual([1,2]);
  expect((await page.request.post(ticketPath+"/links",{headers,data:{targetId:parent.id,kind:"blocked by"}})).status()).toBe(204);
  expect((await page.request.post(ticketPath+"/attachments",{headers,multipart:{file:{name:"notes.pdf",mimeType:"application/pdf",buffer:makePdf()}}})).status()).toBe(204);
  expect((await page.request.post(ticketPath+"/attachments",{headers,multipart:{file:{name:"notes.pdf",mimeType:"application/pdf",buffer:Buffer.from("plain text")}}})).status()).toBe(415);
  const detail=await (await page.request.get(ticketPath)).json();
  expect(detail.parent.id).toBe(parent.id);
  expect(detail.incoming[0].sourceId).toBe(parent.id);
  expect(detail.activity.map((event:{action:string})=>event.action)).toContain("Uploaded attachment");
  expect((await page.request.get("/api/attachments/"+detail.attachments[0].id)).headers()["content-disposition"]).toContain("attachment");
  expect(await (await page.request.get(base+"/export")).text()).toContain(key+"-2");
  expect((await page.request.patch(sprintPath,{headers,data:{status:"Completed"}})).ok()).toBeTruthy();
  expect((await page.request.patch(base,{headers,data:{archived:true}})).ok()).toBeTruthy();
  expect((await page.request.patch(ticketPath,{headers,data:{status:"Done"}})).status()).toBe(409);
  expect((await page.request.get(ticketPath)).status()).toBe(200);
});
