import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const database = "file:"+resolve("prisma/orbit-e2e.db").replaceAll("\\","/");
export default defineConfig({
  testDir:"./e2e",
  use:{baseURL:"http://127.0.0.1:5173",...devices["Desktop Chrome"]},
  webServer:{
    command:"npm run seed && npm run dev",
    env:{ORBIT_DATABASE_URL:database},
    url:"http://127.0.0.1:5173",
    timeout:90000,
    reuseExistingServer:false
  },
  fullyParallel:false
});
