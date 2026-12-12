import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test, expect } from "./support/test";

test("C5 Git ignores local environment variants and permits the example",()=>{
  const windowsGit="C:/Program Files/Git/cmd/git.exe";
  const git=process.platform==="win32"&&existsSync(windowsGit)?windowsGit:"git";
  const paths=[".env",".env.local",".env.production","server/.env.development.local"];
  const outcome=spawnSync(git,["check-ignore","--no-index","--",...paths,".env.example"],{encoding:"utf8"});
  expect(outcome.error).toBeUndefined();
  expect(outcome.status).toBe(0);
  expect(outcome.stdout.trim().split(/\r?\n/)).toEqual(paths);
});

test("C5 CI runs a redacted secret scan against checked-out Git history",()=>{
  const workflow=readFileSync(".github/workflows/ci.yml","utf8");
  expect(workflow).toContain("pull_request:");
  expect(workflow).toMatch(/fetch-depth:\s*0/);
  expect(workflow).toMatch(/gitleaks\/gitleaks@sha256:[0-9a-f]{64}/);
  expect(workflow).toContain("git --redact --log-opts=--all /repo");
});
