import { resolve } from "node:path";

export const databaseUrl = process.env.ORBIT_DATABASE_URL ?? ("file:"+resolve("prisma/orbit.db").replaceAll("\\","/"));
