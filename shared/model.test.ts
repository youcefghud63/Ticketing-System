import { describe, expect, it } from "vitest";
import { credentials, filterInput, projectInput, ticketInput, ticketPatch } from "./model";

describe("workspace input validation",()=>{
  it("normalizes account identifiers and enforces bcrypt byte limits",()=>{
    expect(credentials.parse({email:"A@EXAMPLE.COM",password:"longpassword"}).email).toBe("a@example.com");
    expect(credentials.safeParse({email:"a@example.com",password:"🪐".repeat(19)}).success).toBe(false);
  });
  it("applies ticket defaults and accepts an explicit unassignment",()=>{
    expect(ticketInput.parse({title:"  Fix navigation  "})).toMatchObject({title:"Fix navigation",status:"Backlog",type:"Task",assigneeId:null});
    expect(ticketPatch.parse({assigneeId:null})).toEqual({assigneeId:null});
  });
  it("rejects unsupported statuses, IDs and impossible dates",()=>{
    expect(filterInput.safeParse({status:"Closed"}).success).toBe(false);
    expect(ticketInput.safeParse({title:"Ticket",parentId:0,estimate:-1}).success).toBe(false);
    expect(ticketInput.safeParse({title:"Ticket",dueDate:"2026-02-31"}).success).toBe(false);
    expect(projectInput.safeParse({name:"Demo",key:"web",color:"#ffffff"}).success).toBe(false);
  });
});
