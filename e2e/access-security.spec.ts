import { project, ticket } from "./support/data";
import { test, expect, emails } from "./support/test";

test("S6 the project member picker exposes only IDs and names",async ({account})=>{
  const manager=await account("manager"), admin=await account("admin"), developer=await account("developer");
  const picker=await manager.send("GET","/people");
  expect(picker.status()).toBe(200);
  const people=await picker.json() as Array<{id:number;name:string}>;
  expect(people.some(person=>person.name==="Jordan Lee"&&Number.isInteger(person.id))).toBe(true);
  expect((await manager.send("GET","/admin/users")).status()).toBe(403);
  expect((await developer.send("GET","/people")).status()).toBe(403);
  const directory=await admin.send("GET","/admin/users");
  expect(directory.status()).toBe(200);
  expect(await directory.json()).toEqual(expect.arrayContaining([expect.objectContaining({email:emails.developer,role:"Developer"})]));
  expect(people.every(person=>Object.keys(person).length===2&&"id" in person&&"name" in person)).toBe(true);
});

test("S8 removed members cannot delete saved views or mark hidden notifications read",async ({orbit,account})=>{
  const developer=await account("developer"), admin=await account("admin");
  const userId=developer.userId!;
  const former=project(orbit.db,[userId]), current=project(orbit.db,[userId]);
  const formerTicket=ticket(orbit.db,former.id,admin.userId!);
  const currentTicket=ticket(orbit.db,current.id,admin.userId!);
  const view=await developer.send("POST",former.path+"/views",{data:{name:"Former project",filters:{}}});
  expect(view.status()).toBe(200);
  const {id:viewId}=await view.json();
  const other=await developer.send("POST",current.path+"/views",{data:{name:"Current project",filters:{}}});
  expect(other.status()).toBe(200);
  const own=orbit.db.prepare("INSERT INTO Notice (userId,ticketId,kind,message) VALUES (?,?,'mention','Scope check')");
  const hiddenOne=Number(own.run(userId,formerTicket.id).lastInsertRowid);
  const hiddenTwo=Number(own.run(userId,formerTicket.id).lastInsertRowid);
  const visible=Number(own.run(userId,currentTicket.id).lastInsertRowid);
  expect((await admin.send("PATCH",former.path,{data:{memberChanges:{remove:[userId]}}})).status()).toBe(200);
  expect((await developer.send("GET",former.path+"/views")).status()).toBe(404);
  expect((await developer.send("DELETE","/views/"+(await other.json()).id)).status()).toBe(204);
  const deletion=await developer.send("DELETE","/views/"+viewId);
  expect((await developer.send("POST","/notifications/read",{data:{id:hiddenOne}})).status()).toBe(204);
  expect((await developer.send("POST","/notifications/read",{data:{}})).status()).toBe(204);
  const state=orbit.db.prepare("SELECT read FROM Notice WHERE id=?");
  expect(state.get(visible)).toEqual({read:1});
  expect({viewStatus:deletion.status(),hiddenOne:state.get(hiddenOne),hiddenTwo:state.get(hiddenTwo)}).toEqual({
    viewStatus:404,hiddenOne:{read:0},hiddenTwo:{read:0}
  });
});
