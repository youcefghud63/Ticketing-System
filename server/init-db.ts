import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { databaseUrl } from "./database-url";

const database = new DatabaseSync(databaseUrl.replace(/^file:/,""));
try {
  database.exec("PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE;");
  const version = Number(database.prepare("PRAGMA user_version").get()?.user_version);
  const migrations = ["0001_initial", "0002_sessions"];
  if (!Number.isInteger(version) || version < 0 || version > migrations.length)
    throw new Error("This SQLite database uses an unsupported schema version.");
  for (let index = version; index < migrations.length; index++) {
    const sql = readFileSync(new URL("../prisma/migrations/" + migrations[index] + "/migration.sql",import.meta.url),"utf8");
    database.exec(sql);
    database.exec("PRAGMA user_version = " + (index + 1));
  }
  database.exec("COMMIT");
} finally {
  database.close();
}
