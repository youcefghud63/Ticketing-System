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
