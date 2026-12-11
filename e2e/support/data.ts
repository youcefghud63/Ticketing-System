import { randomBytes } from "node:crypto";
import { deflateSync, crc32 } from "node:zlib";
import type { Orbit } from "./server";
import { emails } from "./test";

type Db = Orbit["db"];

export function userId(db: Db, email: string) {
  const row = db.prepare("SELECT id FROM User WHERE email=?").get(email) as { id: number };
  return row.id;
}

export function project(db: Db, memberIds = [emails.reporter, emails.developer, emails.manager].map(email => userId(db,email)), archived = false) {
  const key = "Q" + randomBytes(3).toString("hex").toUpperCase();
  const id = Number(db.prepare("INSERT INTO Project (key,name,color,archived) VALUES (?,?,?,?)").run(key,"Test workspace "+key,"#624bd3",Number(archived)).lastInsertRowid);
  const member = db.prepare("INSERT INTO Member (projectId,userId) VALUES (?,?)");
  for (const idOfMember of memberIds) member.run(id,idOfMember);
  return { id, key, path: "/projects/"+id, name: "Test workspace "+key };
}

type TicketFields = { title?: string; status?: string; priority?: string; description?: string; due?: string; created?: string; resolved?: string; assignee?: number; sprint?: number; estimate?: number };
export function ticket(db: Db, projectId: number, reporter: number, fields: TicketFields = {}) {
  const { title = "Fixture ticket", status = "Backlog", priority = "Medium", description = "", due, created = "2026-12-01T10:00:00.000Z", resolved, assignee, sprint, estimate } = fields;
  const { sequence } = db.prepare("UPDATE Project SET sequence=sequence+1 WHERE id=? RETURNING sequence").get(projectId) as {sequence:number};
  const sql = `INSERT INTO Ticket (projectId,number,title,description,type,status,priority,rank,dueDate,createdAt,updatedAt,resolvedAt,reporterId,assigneeId,sprintId,estimate)
    VALUES (?,?,?,?,'Task',?,?,?,?,?,?,?,?,?,?,?)`;
  const result = db.prepare(sql).run(projectId,sequence,title,description,status,priority,sequence,due ? new Date(due).toISOString() : null,created,created,resolved??null,reporter,assignee??null,sprint??null,estimate??null);
  return { id: Number(result.lastInsertRowid), number: sequence, title };
}

function pngChunk(name: string, data: Buffer) {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(name), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, checksum]);
}

export const png = Buffer.concat([
  Buffer.from([137,80,78,71,13,10,26,10]),
  pngChunk("IHDR", Buffer.from([0,0,0,1,0,0,0,1,8,2,0,0,0])),
  pngChunk("IDAT", deflateSync(Buffer.from([0,255,255,255]))),
  pngChunk("IEND", Buffer.alloc(0))
]);

export function makePdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Resources << >> /Contents 4 0 R >>",
    "<< /Length 0 >>\nstream\nendstream"
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += (index + 1) + " 0 obj\n" + object + "\nendobj\n";
    return offset;
  });
  const xref = pdf.length;
  pdf += "xref\n0 5\n0000000000 65535 f \n";
  pdf += offsets.map(offset => String(offset).padStart(10,"0") + " 00000 n \n").join("");
  return Buffer.from(pdf + "trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
}
