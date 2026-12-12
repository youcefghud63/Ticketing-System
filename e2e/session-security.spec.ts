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
