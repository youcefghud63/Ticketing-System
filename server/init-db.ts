import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { databaseUrl } from "./database-url";

const database = new DatabaseSync(databaseUrl.replace(/^file:/,""));
try {
  database.exec("PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE;");
  const version = Number(database.prepare("PRAGMA user_version").get()?.user_version);
  if (version === 0) {
    const sql = readFileSync(new URL("../prisma/migrations/0001_initial/migration.sql",import.meta.url),"utf8");
    database.exec(sql);
    database.exec("PRAGMA user_version = 1");
  } else if (version !== 1) {
    throw new Error("This SQLite database uses an unsupported schema version.");
  }
  database.exec("COMMIT");
} finally {
  database.close();
}
