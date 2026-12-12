import { request } from "@playwright/test";
import { test, expect, emails, demoPassword, openSession } from "./support/test";

test("S5 logout invalidates the captured session but preserves a parallel sign-in",async ({orbit})=>{
  const signedIn=await openSession(orbit.baseURL,emails.developer);
  const captured=await request.newContext({baseURL:orbit.baseURL,storageState:await signedIn.client.storageState()});
  const parallel=await openSession(orbit.baseURL,emails.developer);
  try {
    expect((await captured.get("/api/auth/me")).status()).toBe(200);
    expect((await signedIn.send("POST","/auth/logout")).status()).toBe(204);
    expect((await signedIn.send("GET","/auth/me")).status()).toBe(401);
    expect((await parallel.send("GET","/auth/me")).status()).toBe(200);
    expect((await captured.get("/api/auth/me")).status()).toBe(401);
  } finally { await signedIn.client.dispose(); await captured.dispose(); await parallel.client.dispose(); }
});

test("S5 role changes invalidate previously issued sessions",async ({orbit,account})=>{
  const admin=await account("admin");
  const user=await openSession(orbit.baseURL,emails.reporter);
  const parallel=await openSession(orbit.baseURL,emails.reporter);
  try {
    expect((await user.send("GET","/auth/me")).status()).toBe(200);
    try {
      expect((await admin.send("PATCH","/admin/users/"+user.userId,{data:{role:"Developer"}})).status()).toBe(200);
      expect((await user.send("GET","/auth/me")).status()).toBe(401);
      expect((await parallel.send("GET","/auth/me")).status()).toBe(401);
    } finally {
      expect((await admin.send("PATCH","/admin/users/"+user.userId,{data:{role:"Reporter"}})).status()).toBe(200);
    }
  } finally { await user.client.dispose(); await parallel.client.dispose(); }
});

test("S5 removing a user invalidates the session",async ({orbit})=>{
  const user=await openSession(orbit.baseURL);
  try {
    const signup=await user.send("POST","/auth/register",{data:{name:"Deleted account",email:"deleted-session@audit.test",password:demoPassword}});
    expect(signup.status()).toBe(201);
    expect((await user.send("GET","/auth/me")).status()).toBe(200);
    const id=(await signup.json()).id;
    expect(orbit.db.prepare("SELECT count(*) AS n FROM Session WHERE userId=?").get(id)).toEqual({n:1});
    orbit.db.prepare("DELETE FROM User WHERE id=?").run(id);
    expect(orbit.db.prepare("SELECT count(*) AS n FROM Session WHERE userId=?").get(id)).toEqual({n:0});
    expect((await user.send("GET","/auth/me")).status()).toBe(401);
  } finally { await user.client.dispose(); }
});

async function csrfToken(session: Awaited<ReturnType<typeof openSession>>) {
  const response=await session.send("GET","/auth/csrf");
  expect(response.status()).toBe(200);
  return (await response.json()).token as string;
}

test("S4 sign-in and sign-out rotate CSRF tokens while fresh tokens still work",async ({orbit})=>{
  const session=await openSession(orbit.baseURL);
  try {
    const before=await csrfToken(session);
    expect((await session.send("POST","/auth/login",{data:{email:emails.developer,password:demoPassword}})).status()).toBe(200);
    const signedIn=await csrfToken(session);
    expect((await session.send("PATCH","/preferences",{headers:{"X-CSRF-Token":signedIn},data:{due:false}})).status()).toBe(200);
    expect((await session.send("POST","/auth/logout",{headers:{"X-CSRF-Token":signedIn}})).status()).toBe(204);
    const signedOut=await csrfToken(session);
    expect(new Set([before,signedIn,signedOut]).size).toBe(3);
  } finally { await session.client.dispose(); }
});

test("S4 a CSRF token from a parallel session cannot authorize a write",async ({orbit})=>{
  const first=await openSession(orbit.baseURL,emails.developer);
  const second=await openSession(orbit.baseURL,emails.developer);
  try {
    const firstToken=await csrfToken(first);
    const firstState=await first.client.storageState(), secondState=await second.client.storageState();
    const firstCookie=firstState.cookies.find(cookie=>cookie.name==="orbit_csrf");
    expect(firstCookie).toBeDefined();
    const swapped=await request.newContext({baseURL:orbit.baseURL,storageState:{
      origins:[],cookies:[...secondState.cookies.filter(cookie=>cookie.name!=="orbit_csrf"),firstCookie!]
    }});
    try {
      expect((await swapped.get("/api/auth/me")).status()).toBe(200);
      const response=await swapped.patch("/api/preferences",{headers:{"X-CSRF-Token":firstToken},data:{due:true}});
      expect(response.status()).toBe(403);
    } finally { await swapped.dispose(); }
  } finally { await first.client.dispose(); await second.client.dispose(); }
});
