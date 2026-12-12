import bcrypt from "bcryptjs";
import { credentials, name } from "../shared/model";
import { db } from "./core";

async function bootstrap() {
  const input = credentials.extend({name}).safeParse({
    email: process.env.ORBIT_ADMIN_EMAIL,
    name: process.env.ORBIT_ADMIN_NAME ?? "Administrator",
    password: process.env.ORBIT_ADMIN_PASSWORD
  });
  if (!input.success) throw new Error("Set ORBIT_ADMIN_EMAIL and ORBIT_ADMIN_PASSWORD to valid credentials. ORBIT_ADMIN_NAME is optional.");

  await import("./init-db");
  const password = await bcrypt.hash(input.data.password, 12);
  await db.$transaction(async tx => {
    if (await tx.user.findFirst({where:{role:"Admin"},select:{id:true}})) throw new Error("An administrator already exists.");
    if (await tx.user.findUnique({where:{email:input.data.email},select:{id:true}})) throw new Error("The email address is already registered.");
    await tx.user.create({data:{email:input.data.email,name:input.data.name,password,role:"Admin",preferences:{}}});
  });
  console.log("Administrator created.");
}

bootstrap().catch(error => {
  console.error(error instanceof Error ? error.message : "Administrator bootstrap failed.");
  process.exitCode = 1;
}).finally(() => db.$disconnect());
