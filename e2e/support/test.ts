import { test as base, request, expect, type APIRequestContext } from "@playwright/test";
import { demoPassword, startOrbit, type Orbit } from "./server";

export { demoPassword };
export const emails = { reporter: "casey@orbit.test", developer: "jordan@orbit.test", manager: "maya@orbit.test", admin: "alex@orbit.test", outsider: "sam@orbit.test" } as const;
export type Actor = "anonymous" | keyof typeof emails;
export type Session = Awaited<ReturnType<typeof openSession>>;

export async function openSession(baseURL: string, email?: string) {
  const client = await request.newContext({ baseURL });
  try {
    const csrf = await client.get("/api/auth/csrf");
    expect(csrf.status()).toBe(200);
    const { token } = await csrf.json();
    const headers = { "X-CSRF-Token": token as string };
    async function send(method:string,path:string,options:Parameters<APIRequestContext["fetch"]>[1]={}) {
      const response=await client.fetch("/api"+path,{...options,method,headers:{...headers,...options.headers}});
      const rotated=response.headers()["x-csrf-token"];
      if(response.ok()&&rotated) headers["X-CSRF-Token"]=rotated;
      return response;
    }
    let userId: number | null = null;
    if (email) {
      const response = await send("POST","/auth/login", { data: { email, password: demoPassword } });
      expect(response.status(), await response.text()).toBe(200);
      userId = (await response.json()).id;
    }
    return {
      client, headers, userId,
      send,
    };
  } catch (error) {
    await client.dispose();
    throw error;
  }
}

type Account = (actor: Actor) => Promise<Session>;
export const test = base.extend<object, { orbit: Orbit; account: Account }>({
  orbit: [async ({}, use) => {
    const orbit = await startOrbit();
    try { await use(orbit); } finally { await orbit.close(); }
  }, { scope: "worker" }],
  baseURL: async ({ orbit }, use) => { await use(orbit.baseURL); },
  account: [async ({ orbit }, use) => {
    const sessions = new Map<Actor, Session>();
    try {
      await use(async actor => {
        let session = sessions.get(actor);
        if (!session) {
          session = await openSession(orbit.baseURL, actor === "anonymous" ? undefined : emails[actor]);
          sessions.set(actor, session);
        }
        return session;
      });
    } finally {
      await Promise.all([...sessions.values()].map(session => session.client.dispose()));
    }
  }, { scope: "worker" }]
});
export { expect };
