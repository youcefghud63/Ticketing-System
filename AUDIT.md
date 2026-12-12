# Orbit code audit

## Scope and verification

- Audited the committed Orbit tree at `ebb5ff2`, including the React UI, Express API, shared schemas, Prisma and SQL baseline, tests, tooling, CI, and deployment documentation.
- Ran the production frontend build and Vitest. All **3 unit tests passed**. Ran the **5 checked-in Playwright cases**, unmodified, in Chromium against the compiled app using an isolated SQLite database and a temporary runner configuration. All passed. The default Vite-based Playwright harness on ports 5173 and 3001 was not used in that check.
- Exercised **38 protected API method/path combinations** anonymously with a valid anonymous CSRF token. All returned **401**. Exercised **25 project or owned-object combinations** with an authenticated projectless manager. All returned **404**. Also checked non-admin access to admin routes, reporter create/edit boundaries, comment ownership, foreign parent/link/assignee/bulk IDs, missing CSRF, archive behavior, upload boundaries, and ticket pagination. The route map below separates dynamic coverage from source conclusions. Admin's cross-project access is explicit in `server/core.ts:26`.
- Followed every rendered control family from JSX through its state handler or API endpoint. Ran the major workflows in Chromium with disposable data. The coverage table distinguishes executed checks from source tracing. This is not an exhaustive replay of every option and cross-product of UI states.
- Scanned the tracked tree and **10 commits reachable from local refs and reflogs** for common token formats, embedded URL credentials, private keys, and sensitive filenames. The pattern scan returned zero credential matches and the history path scan found no environment files, SQLite databases, private key files, or local runtime logs. The pre-S1 tree contained a shared demo password. Rotate passwords for all accounts that used that value, including legacy demo administrators. The current seed requires an environment-supplied password. This was a pattern scan of locally available history, not a guarantee about remote-only or unreachable objects.
- **Reproduced** means observed at runtime. **Source** means traced to the responsible path. Conditional risks are labeled explicitly. No confirmed critical issue or broad cross-project read/write bypass was found in the tested cases.

## Security

| ID | Location | Severity | What's wrong and evidence | Minimal fix |
| --- | --- | --- | --- | --- |
| S1 | `server/seed.ts`, `server/bootstrap-admin.ts`, `README.md` | High | **Fixed.** Production refuses demo seeding before database initialization. A dedicated command takes administrator credentials from the environment. | Verified production refusal and first-admin provisioning in Playwright. |
| S2 | `server/attachment-validation.ts`, `server/tickets.ts` | Medium | **Fixed.** Images are decoded with warning failures and a pixel limit. PDF validation checks the version, final cross-reference marker, catalog, and page tree. Stored files are forced downloads with a sanitized basename and a verified extension, including legacy attachments. Conflicting declared MIME types return 415. | Valid PNG, JPEG, and PDF round-trip tests pass. Truncated or structurally damaged fixtures are rejected without storage. |
| S3 | `server/upload-limits.ts`, `server/tickets.ts` | Medium | **Fixed.** Upload requests have per-account rate and concurrency limits, a process concurrency cap, and a project byte quota checked in the storage transaction. | Verified quota isolation, rate rejection, and reuse of concurrency slots. |
| S4 | `server/index.ts`, `src/api.ts` | Medium | **Fixed.** CSRF tokens are MAC-authenticated against the session cookie and are rotated at registration, sign-in, and sign-out. | Valid writes succeed, prior anonymous tokens are replaced, and another session cannot authorize a write with the copied cookie and token. |
| S5 | `server/index.ts`, `server/projects.ts`, `prisma/migrations/0002_sessions/migration.sql` | Medium | **Fixed.** JWTs require an active session record. Logout revokes the current session, a role change revokes the user sessions, and account deletion cascades to sessions. | Captured-token replay, parallel sign-in, role reassignment, and account removal are covered. |
| S6 | `server/projects.ts`, `src/views.tsx` | Medium | **Fixed.** The member picker receives only IDs and display names. The full account directory remains admin-only. | Verified picker payload fields and admin directory access. |
| S7 | `server/core.ts`, `server/tickets.ts`, `server/projects.ts`, `server/workspace.ts` | Medium | **Fixed.** Project-scoped writes authorize inside their transaction. Independent resource reads include the project scope. Uploads recheck after multipart parsing inside the storage transaction. | Verified that an in-flight upload is denied after membership removal and no attachment is stored. |
| S8 | `server/workspace.ts` | Low | **Fixed.** Saved-view deletion and notification marking require ownership and current project access. | Verified that removing a member preserves their hidden rows and that accessible cleanup still succeeds. |
| S9 | `server/index.ts:41–46,84` | Low | **Source.** Duplicate signup returns 409, while a new address returns 201. Login uses a generic failure message, but registration still distinguishes existing addresses. | Use an invite or verified-registration flow with the same outward response for existing and new addresses. |

Upload reference: [OWASP file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).

## Broken/fake features

| ID | Location | Severity | What's wrong and evidence | Minimal fix |
| --- | --- | --- | --- | --- |
| F1 | `src/views.tsx`, `server/workspace.ts` | Medium | **Removed.** Sprint planning no longer presents a reconstructed burndown. The dashboard metrics endpoint omits the chart-specific fields. | Verified sprint selection and ticket creation without the chart. |
| F2 | `server/projects.ts`, `server/workspace.ts`, `server/tickets.ts` | Medium | **Fixed.** Label changes, sprint creation, watch changes, automatic unassignment and backlog rank changes now write audit entries in their mutation transaction. | Regression checks persisted details, idempotent watch updates and the administrator’s audit view. |
| F3 | `src/project.tsx` | Medium | **Removed.** Ticket lists use the server’s stable backlog order. Page-local column sorting and its controls are gone. | Browser coverage checks the table headers. Pagination and drag ordering retain separate coverage. |
| F4 | `src/shell.tsx`, `server/workspace.ts` | Medium | **Fixed.** The bell offers previous and next pages, with availability determined by a scoped extra row. | An older notification opens its ticket and is marked read. |
| F5 | `src/project.tsx`, `src/shell.tsx`, `src/ticket.tsx` | Low | **Fixed.** Sprint selection follows the URL. Creation forms use the current sprint or the clicked swimlane and column as editable defaults. | Browser coverage creates tickets from both sprint entry points and from priority and assignee lanes. |
| F6 | `server/tickets.ts`, `src/ticket.tsx` | Low | **Fixed.** A project editor can remove an attachment and the deletion is recorded in ticket activity. | Browser upload/removal plus role, project and archive boundary tests. |

## Bugs

| ID | Location | Severity | What's wrong and evidence | Minimal fix |
| --- | --- | --- | --- | --- |
| B1 | `src/project.tsx`, `src/shell.tsx` | Medium | **Fixed.** View changes reset the page and selection. Refetches clamp the last page and discard invisible selected IDs. | Covered by `e2e/workflow-safety.spec.ts`. |
| B2 | `src/project.tsx` | Low | **Fixed.** Deleting the active saved view clears the applied filters and selection. | Covered by `e2e/workflow-safety.spec.ts`. |
| B3 | `shared/due.ts`, `server/tickets.ts`, `server/workspace.ts`, `src/project.tsx` | Medium | **Fixed.** The list, My Work and browser use the UTC calendar date and exclude completed tickets. | Covered by `e2e/workflow-safety.spec.ts`. |
| B4 | `src/shell.tsx` | Medium | **Fixed.** A ticket determines its project context. Unavailable project and ticket routes no longer inherit the remembered project. | Covered by `e2e/bug-regressions.spec.ts`. |
| B5 | `server/workspace.ts`, `src/views.tsx`, `src/project.tsx` | Low | **Fixed.** Assignee groups use user IDs. Equal display names remain separate in boards and metrics. | Covered by `e2e/bug-regressions.spec.ts`. |
| B6 | `server/tickets.ts`, `src/ticket.tsx` | Medium | **Fixed.** Parent and link pickers use project-scoped search and ID cursor pagination, including unfiltered browsing. | Covered by `e2e/bug-regressions.spec.ts`. |
| B7 | `src/views.tsx`, `server/projects.ts` | High | **Fixed.** Project saves send explicit additions and removals. Existing members are displayed independently of the directory cap. Unrelated saves preserve membership, assignments, and watches. | Verified the capped-directory regression and scoped removal. |
| B8 | `src/views.tsx`, `src/ticket.tsx` | Low | **Fixed.** Preference and label controls indicate pending writes until the response and refresh finish. | Covered by `e2e/bug-regressions.spec.ts`. |
| B9 | `src/shell.tsx` | Low | **Fixed.** The sidebar account button closes the drawer and moves focus to the account menu. | Covered by `e2e/bug-regressions.spec.ts`. |
| B10 | `src/orbit.css` | Low | **Fixed.** Decorative banner motion finishes after the entrance animation. | Covered by `e2e/bug-regressions.spec.ts`. |
| B11 | `server/projects.ts`, `src/views.tsx` | Low | **Fixed.** Archived project metadata and membership are frozen. A standalone restore is permitted. Personal saved views retain their own lifecycle. | Covered by `e2e/bug-regressions.spec.ts`. |
| B12 | `server/projects.ts`, `src/views.tsx` | Low | **Fixed.** Admin pagination checks one additional row. User ordering includes ID to break ties. | Covered by `e2e/bug-regressions.spec.ts`. |

## Duplicated code

| ID | Location | Severity | What's wrong and evidence | Minimal fix |
| --- | --- | --- | --- | --- |
| D1 | `src/ticket-options.tsx` | Low | **Resolved.** Ticket forms, rows, filters and bulk controls share option rendering and ID conversion. | Callers retain their empty labels and permission rules. |
| D2 | `src/api.ts`, `src/project.tsx` | Low | **Resolved.** Ticket updates share revision handling and error formatting. Board moves and reorders share a query rollback helper. | The interrupted drag regression passed. |
| D3 | `shared/due.ts` | Low | **Resolved.** The API, reminder lookup and browser share the UTC calendar policy. | Completed-ticket and UTC boundary regressions passed. |
| D4 | `src/style.css`, `src/orbit.css` | Low | **Resolved.** Layout and breakpoint rules are consolidated in the base stylesheet. Theme and motion rules live in Orbit styles. | Compared 164 elements at widths of 1280, 954 and 390 pixels with no differences in measured styles or geometry. |

## Oversized files/functions

| ID | Location | Severity | What's wrong and evidence | Minimal fix |
| --- | --- | --- | --- | --- |
| O1 | `server/ticket-discussion.ts`, `server/ticket-files.ts` | Medium | **Resolved.** Comments, watches, links, exports and attachments have focused registration functions. | The API matrix and upload suite passed with the existing authorization guards. |
| O2 | `src/shell.tsx` | Medium | **Resolved.** Workspace delegates keyboard shortcuts, sidebar navigation and account and notification menus. | Mobile navigation and account focus regressions passed. |
| O3 | `src/project.tsx`, `src/ticket.tsx` | Medium | **Resolved.** Project queries and pagination use a shared controller. Ticket properties, relationships, attachments and updates have separate components. | ProjectView and TicketContent each fit within 200 lines. |
| O4 | `src/orbit-art.css`, `src/views.tsx`, `src/settings.tsx` | Low | **Resolved.** Artwork has its own stylesheet. Settings and administration are separate from the work and reporting views. | Existing route exports and browser workflows were verified. |

## Performance

| ID | Location | Severity | What's wrong and evidence | Minimal fix |
| --- | --- | --- | --- | --- |
| P1 | `server/workspace.ts:77–83`, `server/core.ts:42–51`, `src/shell.tsx:50` | High | **Measured.** A notification GET prepares and runs queries per due ticket, then does the same lookups and upserts again on each poll. In a seeded fixture, adding **5** due tickets changed **28** prepared statements to **58**. The next poll still prepared **58**, with no new inserts. Writes occurred during GET on the first two polls. This was a query count, not a throughput or latency benchmark. | Read settings once, batch-check and insert deduplicated reminders, and separate reminder generation from the notification GET. |
| P2 | `server/tickets.ts:36–55,122–150,153–162`, `server/core.ts:42–51` | Medium | **Source.** Bulk updates repeat ticket reads, relation validation, writes, audit inserts, and notification fan-out per row. Each eligible watcher adds a sequential insert/upsert. Reordering issues one update per ticket inside the transaction. | Preload affected rows and validate shared inputs once. Batch eligible notification and history creation and use set-based rank updates where practical. |
| P3 | `server/projects.ts:6–11`, `server/tickets.ts:106–114`, `server/workspace.ts:32–35,71–75` | Medium | **Source.** Project listing includes every member, label, and sprint for every visible project. Ticket detail returns all comments, activity, attachments, and links. Saved views and metrics have no pagination. These are unbounded nested payloads, even though the main ticket list is paginated. | Fetch project summaries first. Load the selected project's details separately, paginate ticket activity and comments, and return bounded aggregates from metrics. |
| P4 | `server/workspace.ts:48–54,62–68`, `src/shell.tsx:138–147`, `src/ticket.tsx:108–112` | Medium | **Source.** Global search performs substring scans on descriptions and titles, while My Work takes up to 250 matching comments with full ticket relations and filters/deduplicates afterward. Parent search can run on every keystroke. The search result caps limit response size without bounding the scan. | Debounce both pickers, narrow returned fields, index mentions as relations, and use a project-scoped full-text index for text search if target workloads justify it. |
| P5 | `src/api.ts:41–50`, `src/project.tsx:29–38`, `src/views.tsx:15–23,32–51` | Medium | **Source.** Every successful mutation invalidates every cached query, including notifications and unrelated project panels. Dashboard and sprint chart calculations repeatedly scan full ticket arrays client-side. | Invalidate only affected list, detail, and aggregate keys. Compute dashboard and sprint buckets on the server or in a memoized pass. |
| P6 | `server/tickets.ts:75,78–89`, `prisma/schema.prisma:102–105` | Low | **Source and runtime.** Page 1 returned 50 and page 2 returned 3 distinct tickets. The sampled list used **10** prepared statements both at zero and five tickets, so the sampled list did not exhibit N+1. Deep offset pages can still be costly. CSV uses 200-row keyset batches, but ignores stream backpressure. | Use a stable rank/ID cursor for high offsets and await drain when the CSV response buffer fills. Review an index on project, rank and ID against real query plans. |

## Missing tests

| ID | Location | Severity | What's wrong and evidence | Minimal fix |
| --- | --- | --- | --- | --- |
| T1 | `e2e/authorization.spec.ts`, `e2e/access-security.spec.ts` | High | **Fixed.** CI executes allowed and denied cases across the API route map, including ownership and current project membership. | The full suite also checks cross-project payloads, archived mutations and revocation. |
| T2 | `e2e/workspace.spec.ts:83–113`, `server/index.ts:20–66`, `server/tickets.ts:226–245` | Medium | **Source.** Existing upload coverage checks a PDF prefix and plain text. It does not assert complete format validation, max size, multipart count, cookie flags in production, token rotation, or logout revocation. | Add benign valid and malformed upload fixtures plus a production-header and session-lifecycle integration test. |
| T3 | `e2e/workspace.spec.ts:10–113`, `src/project.tsx:15–69`, `src/views.tsx:55–100` | Medium | **Source.** No committed regression tests cover more than 50 tickets, switching views with selected IDs, saved-view deletion, project membership changes, notification pagination, or the five preferences. | Add fixtures that cross page boundaries and a few browser cases that assert persistence and scope, not just that controls render. |
| T4 | `shared/model.test.ts:4–18`, `src/views.tsx:15–23,46–52`, `server/tickets.ts:14–18` | Medium | **Source.** The three Vitest cases validate schemas only. They do not test dates/time zones, completed overdue exclusions, burndown semantics, CSV escaping, or metrics correctness. | Add focused unit and API cases for each calculation and its boundary conditions. |
| T5 | `playwright.config.ts:4–15`, `e2e/workspace.spec.ts:10,41,83` | Low | **Source.** The standard browser runner reuses a fixed test database across runs, and tests add data that is not cleaned up. This can hide first-run bugs and eventually make ordering or result-count assumptions unstable. | Allocate a fresh test database per run or worker and clean up after the suite. |

## Config/deployment risks

| ID | Location | Severity | What's wrong and evidence | Minimal fix |
| --- | --- | --- | --- | --- |
| C1 | `server/index.ts`, `README.md` | High | **Proxy isolation fixed.** Explicit `ORBIT_TRUSTED_PROXIES` allows Express to resolve each client separately. No proxy is trusted by default. The limiter remains per-process. | The two-client reverse proxy test now passes. Multi-instance deployments still need a shared limiter store. |
| C2 | `server/index.ts:20–23,76–79,92–96`, `server/database-url.ts:3`, `package.json:8–10` | Medium | **Source and production-header check.** Running without `NODE_ENV=production` uses non-Secure cookies and a process-local fallback secret. The inspected production-mode response had Secure, HttpOnly, Strict cookies and a 12-hour session lifetime. The listener is loopback-only and static and database paths derive from the working directory. The package start command does not detect missing UI build output. | Provide a production start command or validated configuration. Make binding and absolute data paths explicit, fail early when required artifacts are missing, and use a strong secret from the deployed environment. |
| C3 | `server/init-db.ts:5–16`, `package.json:7`, `README.md:73` | Medium | **Source.** The only documented runnable initialization path couples the baseline with demo seeding. The initializer understands versions zero and one only, and there is no automated upgrade path or verified admin bootstrap. If the configured SQLite volume is ephemeral, data is lost on redeploy. | Provide separate init, migrate, and admin-provision commands. Use a durable volume and document backup and restore verification. |
| C4 | `server/index.ts:76–90`, `server/tickets.ts:78–89` | Low | **Source.** A CSV failure after headers are sent can fall into a JSON error handler that tries to set the status and body again. No production health/readiness route confirms the database and built UI are available. | Delegate errors after headers are sent and add a lightweight readiness check for the required database and frontend artifact. |
| C5 | `.gitignore`, `.github/workflows/ci.yml` | Low | **Fixed.** Local dotenv variants are ignored and scrubbed examples can be tracked. CI scans checked-out history with a digest-pinned Gitleaks image. | Regression checks cover the Git ignore behavior and CI configuration. |
| C6 | `.github/workflows/ci.yml:17–27` | Low | **Source.** CI intentionally checks out the PR head and verifies its SHA because this repository uses SHA-256. This validates the head tree but does not exercise an integration with concurrently changing `main`. A branch update while checkout is starting can fail the SHA assertion safely. | Keep the SHA assertion and document the SHA-256 constraint. Add a merged-result check if the repository can reliably fetch the merge ref. |

## API route map

Paths are relative to `/api`. Protected entries inherit JWT verification and current user lookup in `server/index.ts:58–73`. Non-GET/HEAD/OPTIONS methods also inherit the CSRF header check before route logic. CSRF issuance is public, registration and sign-in are public with CSRF and shared auth throttling, and logout clears the browser cookie with CSRF before JWT middleware. `GET /auth/me` requires a valid session and returns the caller only. The SPA fallback is outside `/api`.

| Method and path | Authorization and scope |
| --- | --- |
| `GET /auth/csrf`, `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` | Public/CSRF/session split described above. Registration grants Reporter. Passwords are hash-checked with bcrypt and omitted from responses. `server/index.ts:28–70` |
| `GET /projects`, `POST /projects`, `GET /people` | Listing scopes by member or admin. Creation requires manager/admin; validates member IDs. People returns picker IDs and names for managers/admins (S6). `server/projects.ts:6–23` |
| `PATCH /projects/:projectId` | Manager/admin and project scope. Archive policy exception covered in B11. `server/projects.ts:25–41` |
| `POST /projects/:projectId/labels`, `PATCH /projects/:projectId/labels/:labelId`, `DELETE /projects/:projectId/labels/:labelId` | Manager/admin, writable project, and target label must be in that project for update/delete. `server/projects.ts:43–61` |
| `GET /admin/users`, `PATCH /admin/users/:userId`, `GET /admin/audit` | Global administrator only. Self-role change is rejected. `server/projects.ts:63–84` |
| `GET /projects/:projectId/tickets`, `GET /projects/:projectId/ticket-candidates`, `GET /projects/:projectId/export`, `POST /projects/:projectId/tickets` | Read/export requires project scope. Creation requires writable project; Reporter may create. Label, parent, assignee, and sprint IDs are validated in the project. `server/tickets.ts:20–30,69–104` |
| `GET /tickets/:ticketId`, `PATCH /tickets/:ticketId` | Ticket lookup checks its project's scope. PATCH also requires editor, writable project, and related ID validation. Separate authorization and lookup covered in S7. `server/tickets.ts:106–120` |
| `POST /projects/:projectId/bulk`, `POST /projects/:projectId/reorder` | Editor and writable project. All IDs must belong to the project; reorder also restricts IDs to Backlog. `server/tickets.ts:122–151` |
| `POST /tickets/:ticketId/comments`, `PATCH /tickets/:ticketId/comments/:commentId`, `DELETE /tickets/:ticketId/comments/:commentId` | Editor and writable ticket. Edit/delete additionally require the comment to belong to the ticket and the actor to be its author or an admin. `server/tickets.ts:153–189` |
| `PUT /tickets/:ticketId/watch` | Editor and writable ticket. Upsert/delete affects only the actor's watch. `server/tickets.ts:191–198` |
| `POST /tickets/:ticketId/links`, `DELETE /tickets/:ticketId/links` | Editor and writable ticket. Creation requires a same-project target. Removal requires a stored edge touching the authorized ticket. `server/tickets.ts:200–224` |
| `POST /tickets/:ticketId/attachments`, `GET /attachments/:attachmentId`, `DELETE /attachments/:attachmentId` | Upload requires editor and writable ticket before multipart parsing. Download scopes the attachment through its ticket project. Deletion requires an editor and a writable project in the same transaction. See S2 and S3. `server/tickets.ts:226–246` |
| `POST /projects/:projectId/sprints`, `PATCH /sprints/:sprintId` | Manager/admin and writable project through project or sprint relation. Allowed transitions and one active sprint are checked. `server/workspace.ts:9–30` |
| `GET /projects/:projectId/views`, `POST /projects/:projectId/views`, `DELETE /views/:viewId` | List/save checks project membership and caller ownership; deletion requires ownership and current project access (S8). `server/workspace.ts:32–46` |
| `GET /search`, `GET /me/work`, `GET /projects/:projectId/metrics` | Search and My Work restrict project resources to visible projects; user search shares visible project membership outside admin. Metrics checks project access before selecting its tickets. `server/workspace.ts:48–75` |
| `GET /notifications`, `POST /notifications/read`, `GET /preferences`, `PATCH /preferences` | Notifications list checks current actor and project scope. Read marking checks ownership and current project access (S8). Preferences read/write only the caller's record. `server/workspace.ts:77–101` |

## UI and pagination verification

| Area | Controls traced and runtime evidence |
| --- | --- |
| Account and shell | Registration/sign-in/sign-out, new ticket, sidebar project chooser and new project, account menu, help modal and keyboard bindings, notification open/read/mark-all, and all navigation links are wired in `src/shell.tsx:13–150`. The checked-in browser suite verified registration, sign-in/out, command search, theme menu, and mobile navigation. Targeted browser checks exercised project switching and creation. |
| Board, lists, filters and bulk | Display tabs, grouping, column add, card panel, sort headers, checkbox selection, bulk modes, export, filter inputs, save/select/delete views, clear, and pagination all have handlers in `src/project.tsx:15–162`. Chromium verified grouping, column create with intended status, keyboard card movement, filter/save/delete, Next page, row selection, bulk priority, and CSV download. All other bulk modes and filtered states were source-traced. B1, B2, F3 and F5 qualify the behavior. |
| Ticket detail | Open/close/full page, watcher, edit title and Markdown, related links/parent, upload/download, activity/comments including edit/delete, and property fields connect to handlers in `src/ticket.tsx:18–140`. Chromium verified the title, Markdown, watch toggles, comment create/edit/delete, and activity tab. The checked-in suite verified status edits. The API probes checked relation boundaries and upload/download authorization. |
| Project, sprint, admin and personal settings | Project save, directory picker, label add/save/delete, archive/restore, sprint form and controls, dashboard and My Work links, theme mode, five notification preferences, role change, and audit detail expansion are wired at `src/views.tsx:8–102`. Browser checks verified project save, label add/edit, sprint create/start/complete and chart rendering, dashboard/My Work rendering, and theme selection. See the targeted verification note below for the remaining settings. |
| Pagination | Tickets use page size 50, a total in the API response, and controls in all project ticket views. Admin lists fetch a continuation row to decide whether another page exists. Notifications use 30 rows per page with previous and next controls. Search and My Work are recent/top-N results, not paginators. Project lists, saved views, metrics and detail collections are unbounded. `server/tickets.ts:69–76`, `server/projects.ts:8,63–66,81–84`, `server/workspace.ts:32–35,48–83`, `src/project.tsx:66`, `src/views.tsx:90–100`. |

The targeted Chromium replay verified ticket type, priority, assignee, sprint, due date, story points and label handlers, an attachment upload, parent selection, link creation and removal, project save and creation, label creation and edit, sprint creation, theme selection, all five preference PATCH responses, a role change, audit log rendering, and marking notifications read. Some controls intentionally share a handler. For unexecuted alternatives, such as each bulk mode and all filter option combinations, the evidence is the wired handler and route review.

## Recommended fix order

1. Separate production admin provisioning from demo data. Fix project member preservation and proxy/rate-limit configuration.
2. Cover project authorization with committed matrix tests and make the sensitive writes transactional with their guards. Strengthen upload validation and session handling.
3. Batch reminder generation, fix pagination state and global sorting, then correct archive, overdue, and sprint-history semantics.
