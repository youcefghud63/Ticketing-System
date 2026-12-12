# Orbit safety-net tests

The tests run the existing Express application and Chromium against SQLite. Test data can be inserted directly to build controlled fixtures. Assertions read actual HTTP responses, browser state, download bytes, persisted records, or observed SQL from the running app. No application source changes were needed.

## Run

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run e2e
```

The Playwright worker fixture creates a fresh temporary SQLite database and starts its own Express process on a free loopback port. Special production, time-boundary, and SQL-trace cases create a separate server and database. Teardown stops the process and removes its database directory. The suite serves the compiled web bundle, so build it first. GitHub Actions runs the build, unit tests, and the entire Playwright suite, including the expected failures.

## Coverage

- **T1:** All 44 method/path entries in the updated route map, including anonymous and authenticated calls, a non-member, Reporter, Developer, Project Manager, and Admin. Additional cases cover project membership for managers, ownership of comments/views/notifications, cross-project IDs in paths and payloads, and archived project writes. Public auth routes are exercised separately so actor testing does not exhaust the login limit on the main test server.
- **T2:** Valid PNG and PDF round trips, malformed/truncated files, spoofed MIME, oversized and multi-file uploads, and production cookie flags. The session test covers registration, failed access without a session, CSRF, logout, and signing in again.
- **T3/T4:** 53-ticket pagination through API and Chromium, navigation with selection, saved-view deletion, member removal, notification pagination, completed and boundary-date overdue behavior, CSV escaping, and project-scoped metrics and dashboard totals.
- **T5:** Temporary database files are scoped to a Playwright worker or dedicated scenario and cleaned up on teardown. No suite writes to the application database.

The feature audit suite exercises persisted audit details, notification navigation, sprint and swimlane ticket creation, and attachment deletion through the running app. The authorization matrix covers the new attachment removal endpoint, including archived projects.

## Audit regression status

Every regression runs. Open cases use an expected-failure annotation. Playwright's `test.fail` annotation is set after fixture and workflow checks, immediately before the desired behavior is asserted. An unexpected pass fails CI and tells you to remove the annotation once the fix is in place.

| Audit ID | Test | Verified current behavior |
| --- | --- | --- |
| B7 | `e2e/workflow-safety.spec.ts` | Fixed. A name-only save preserves the off-directory member and assignment. Explicit removals are covered separately. |
| B1 | `e2e/workflow-safety.spec.ts` | Fixed. Navigation resets page and selection. |
| B2 | `e2e/workflow-safety.spec.ts` | Fixed. Deleting a saved view clears its filters. |
| B3 | `e2e/workflow-safety.spec.ts` | Fixed. Overdue excludes Done and uses UTC on both sides. |
| S1 | `e2e/security.spec.ts` | Fixed. Production rejects demo seeding. Environment-driven bootstrap creates one administrator. |
| S2 | `e2e/security.spec.ts`, four malformed cases | Fixed. Prefix-only PNG/PDF, corrupt PNG image data, and invalid PDF references are rejected without storage. Filename normalization and explicit MIME mismatch are covered by `e2e/attachment-names.spec.ts`. |
| S7 | `e2e/security.spec.ts` | Fixed. The upload is denied after membership revocation and leaves no stored attachment. |
| C1 | `e2e/proxy-rate-limit.spec.ts` | Fixed. Exhausting one client bucket through a trusted proxy leaves the other client unaffected. Default trust ignores forwarding headers. |
| S5 | `e2e/session-security.spec.ts` | Fixed. A captured token fails after logout or a role change. Account removal deletes its sessions. |
| S4 | `e2e/session-security.spec.ts` | Fixed. CSRF rotates with authentication and matching credentials from another session are denied. |
| S6 | `e2e/access-security.spec.ts` | Fixed. Picker records include only ID and name. Email and role remain in the admin directory. |
| S8 | `e2e/access-security.spec.ts` | Fixed. Removing membership blocks saved-view deletion and leaves hidden notifications unchanged on single and bulk read marking. |
| S3 | `e2e/upload-limits.spec.ts` | Fixed. Project quota, per-account rate limits, and reusable upload slots are covered. |
| C5 | `e2e/repository-security.spec.ts` | Fixed. Git ignores local environment files and CI includes a redacted full-history scan. |
| B4–B6, B8–B12 | `e2e/bug-regressions.spec.ts` | Project context, dashboard identity, ticket search pagination, pending controls, mobile focus, bounded motion, archive restoration and admin pagination. |
| P1 | `e2e/security.spec.ts` | A repeated notification read prepares 58 SQL statements after five due tickets are added. The budget in this fixture is 33. |

The bug regressions also exercise stale ticket revisions, optimistic drag rollback, access removal, expired sessions and title length boundaries.

## Mutation evidence

Five samples were rerun in a disposable copy. Each temporary mutation caused the matching test to exit **1** with an assertion failure. Restoring the original bytes and rerunning the same test exited **0** with one pass. The disposable copy was removed.

| Test | Temporary change | What failed |
| --- | --- | --- |
| T1 unauthenticated identity | Return 403 instead of 401 for a missing session | The anonymous assertion received 403 and expected 401. |
| T2 upload limit | Raise the limit from 10 MiB to 11 MiB | The oversized upload returned 204 instead of 413. |
| T3 ticket pagination | Reduce the ticket page size from 50 to 49 | The ordered first page no longer matched its 50 expected IDs. |
| T4 CSV escaping | Remove formula-prefix handling | The exported cell no longer contained the expected protective apostrophe. |
| T4 project metrics | Remove project scope from the metrics query | The response returned more than the two expected project rows. |

Local verification completed with 3 passing Vitest tests and 131 Playwright cases. The Playwright result contained 130 ordinary passes and 1 expected failure, with zero unexpected failures or skips.
