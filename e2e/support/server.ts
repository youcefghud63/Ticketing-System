import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";

export const demoPassword = randomBytes(24).toString("base64url");

async function freePort(): Promise<number> {
  const socket = createServer();
  await new Promise<void>((ok, fail) => {
    socket.once("error", fail);
    socket.listen(0, "127.0.0.1", ok);
  });
  const address = socket.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  await new Promise<void>((ok, fail) => socket.close(error => error ? fail(error) : ok()));
  return address.port;
}

export async function startOrbit(options: { production?: boolean; seed?: boolean; trace?: boolean; now?: string; trustedProxies?: string; attachmentQuota?: number } = {}) {
  const folder = mkdtempSync(join(tmpdir(), "orbit-e2e-"));
  const filename = join(folder, "orbit.db");
  const traceLog = join(folder, "sql.log");
  let child: ReturnType<typeof spawn> | undefined;
  let db: DatabaseSync | undefined;
  let output = "";
  let seedStatus: number | null = null;
  async function close() {
    db?.close();
    if (child && child.exitCode === null && child.signalCode === null) {
      const process = child;
      const exited = new Promise<void>(ok => process.once("exit", () => ok()));
      process.kill();
      await exited;
    }
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }

  try {
    const port = await freePort();
    const baseURL = "http://127.0.0.1:" + port;
    const env = { ...process.env, PORT: String(port), NODE_ENV: options.production ? "production" : "test",
      ORBIT_ATTACHMENT_QUOTA_BYTES: String(options.attachmentQuota ?? 104857600),
      ORBIT_TRUSTED_PROXIES: options.trustedProxies ?? "", ORBIT_DEMO_PASSWORD: demoPassword, JWT_SECRET: randomBytes(48).toString("hex"), ORBIT_DATABASE_URL: "file:" + filename.replaceAll("\\", "/"),
      ORBIT_TEST_SQL_LOG: options.trace ? traceLog : "", ORBIT_TEST_NOW: options.now ?? "" };
    const args = ["--import", "tsx"];
    if (options.trace || options.now) args.push("--require", resolve("e2e/support/instrument.cjs"));
    for (const script of options.seed === false ? ["init-db"] : ["init-db", "seed"]) {
      const result = spawnSync(process.execPath, [...args, "server/" + script + ".ts"], { env, encoding: "utf8", timeout: 30000, windowsHide: true });
      if (script === "init-db" && result.status !== 0 || script === "seed" && !options.production && result.status !== 0)
        throw new Error(script + " failed\n" + result.stderr + result.stdout);
      if (result.error) throw result.error;
      if (script === "seed") seedStatus = result.status;
    }
    child = spawn(process.execPath, [...args, "server/index.ts"], { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout?.on("data", chunk => { output += String(chunk); });
    child.stderr?.on("data", chunk => { output += String(chunk); });
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) break;
      const ready = await fetch(baseURL + "/api/auth/csrf", { signal: AbortSignal.timeout(1000) }).catch(() => undefined);
      if (ready?.ok) {
        const connection = new DatabaseSync(filename);
        db = connection;
        connection.exec("PRAGMA foreign_keys = ON");
        return { baseURL, db: connection, close, seedStatus, runAdminBootstrap: (credentials: Record<string,string>) => spawnSync(process.execPath, [...args,"server/bootstrap-admin.ts"], {env:{...env,...credentials},encoding:"utf8",windowsHide:true,timeout:15000}), trace: () => readFileSync(traceLog, "utf8").trim().split("\n").filter(Boolean) };
      }
      await delay(100);
    }
    throw new Error("Orbit did not start\n" + output);
  } catch (error) {
    await close();
    throw error;
  }
}

export type Orbit = Awaited<ReturnType<typeof startOrbit>>;
