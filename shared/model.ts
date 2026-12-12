import { z } from "zod";

export const roles = ["Admin", "Project Manager", "Developer", "Reporter"] as const;
export const statuses = ["Backlog", "To Do", "In Progress", "In Review", "Done"] as const;
export const priorities = ["Low", "Medium", "High", "Critical"] as const;
export const types = ["Bug", "Feature", "Task", "Improvement"] as const;
export const noticeTypes = ["assignment", "mention", "comment", "status", "due"] as const;
export const id = z.number().int().positive();
export const color = z.string().regex(/^#[a-fA-F0-9]{6}$/);
export const name = z.string().trim().min(1).max(80);
export const date = z.iso.date();
export const credentials = z.object({email:z.email().max(200).transform(value=>value.toLowerCase()),password:z.string().min(8).max(64).refine(value=>new TextEncoder().encode(value).length<=72,"Use at most 72 bytes")});
const projectFields = z.object({name,key:z.string().trim().regex(/^[A-Z][A-Z0-9]{1,7}$/),description:z.string().max(4000),color,memberIds:z.array(id).max(1000),archived:z.boolean()});
const memberChanges = z.object({add:z.array(id).max(1000).default([]),remove:z.array(id).max(1000).default([])})
  .refine(({add,remove})=>!add.some(userId=>remove.includes(userId)),"A member cannot be both added and removed.");
export const projectPatch = projectFields.omit({memberIds:true}).partial().extend({memberChanges:memberChanges.optional()}).strict();
export const projectInput = projectFields.extend({description:projectFields.shape.description.default(""),memberIds:projectFields.shape.memberIds.default([]),archived:projectFields.shape.archived.default(false)});
const ticketFields = z.object({
  title:z.string().trim().min(1).max(200), description:z.string().max(40000),
  type:z.enum(types), status:z.enum(statuses), priority:z.enum(priorities),
  assigneeId:id.nullable(), parentId:id.nullable(), sprintId:id.nullable(),
  estimate:z.number().int().min(0).max(100).nullable(), dueDate:date.nullable(), labelIds:z.array(id).max(30)
});
export const ticketPatch = ticketFields.partial();
export const ticketInput = ticketFields.extend({
  description:ticketFields.shape.description.default(""),type:ticketFields.shape.type.default("Task"),
  status:ticketFields.shape.status.default("Backlog"),priority:ticketFields.shape.priority.default("Medium"),
  assigneeId:ticketFields.shape.assigneeId.default(null),parentId:ticketFields.shape.parentId.default(null),
  sprintId:ticketFields.shape.sprintId.default(null),estimate:ticketFields.shape.estimate.default(null),
  dueDate:ticketFields.shape.dueDate.default(null),labelIds:ticketFields.shape.labelIds.default([])
});
export const filterInput = z.object({status:z.enum(statuses).optional(), priority:z.enum(priorities).optional(),type:z.enum(types).optional(),assigneeId:id.optional(),labelId:id.optional(),sprintId:id.optional(),due:z.enum(["overdue","upcoming","none"]).optional()});
export type Filters = z.infer<typeof filterInput>;
export type TicketInput = z.infer<typeof ticketInput>;
