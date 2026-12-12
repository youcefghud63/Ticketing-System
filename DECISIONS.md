# Decisions

- **Orbit** is the app name. It gives the original interface a short workspace identity.
- **Registration starts as Reporter.** Membership and role assignments require an administrator or authorized project manager.
- **Managers and admins manage projects.** Developers maintain tickets and reporters can read and create tickets in their projects.
- **Archived projects are read-only.** Their history remains accessible.
- **Attachments are stored in SQLite.** This keeps local backups and authorization in one place.
- **Due reminders are generated when the notification center polls.** The local app can run without a separate worker.
- **Local initialization runs the checked-in SQLite baseline.** The seed only inserts demo records into an empty workspace and succeeds on machines where Prisma's schema push cannot run.
- **B7 project membership API.** PATCH accepts memberChanges with add and remove ID arrays instead of a replacement memberIds list. POST still accepts initial memberIds. No schema migration is required.
- **S2 attachment validation.** The upload API returns 415 for corrupt or unsupported content and for images over 16 megapixels. The existing byte limit, storage schema, and forced-download endpoint are unchanged.
- **S5 session schema.** SQLite migration 0002 adds Session with an expiring ID and a cascading User foreign key. Apply it with `node --import tsx server/init-db.ts` before restarting an existing installation. Existing JWTs without a session ID require sign-in. No endpoint or response shape changes.
- **S4 CSRF API.** The CSRF endpoint retains its token JSON field. Registration, login and logout issue a replacement CSRF cookie and an X-CSRF-Token response header. The token is MAC-bound to the current session cookie. No schema change.
- **S6 directory API.** GET /api/people returns only id and name. GET /api/admin/users retains email and role for administrators. No schema change.
- **S8 scoped personal cleanup.** Saved-view deletion returns 404 after project access is lost. Read-marking keeps its 204 response for inaccessible IDs and skips hidden notices, including in bulk. Both operations still require ownership. No schema change.
- **S3 upload limits.** Uploads allow 20 attempts per account per 15 minutes, 2 concurrent uploads per account and 8 per process. The API returns 429 for throttled uploads and 413 when a project exceeds its storage quota. ORBIT_ATTACHMENT_QUOTA_BYTES controls the quota, which defaults to 100 MiB per project. Rate and concurrency limits are per process. SQLite storage and its schema are unchanged.
- **C5 repository secrets.** CI fetches full available history and runs a pinned Gitleaks container with read-only repository access and redacted output. Local environment variants are excluded except for .env.example. No API or schema change.
- **S2 download names.** Uploads and downloads derive the filename extension from validated content. Generic binary uploads are accepted after decoding. Conflicting explicit media types return 415. Existing SQLite rows require no migration.

- Sprint planning keeps current assignments, estimates and lifecycle controls. The historical burndown projection has been removed. The dashboard metrics API no longer projects sprint ID or estimate.
- Notification pages return up to 30 items, the global unread count and a `hasMore` flag. The bell uses the flag for navigation.
- Editors can remove an attachment with `DELETE /api/attachments/:attachmentId` in a writable project. Removal and the ticket activity entry commit together.

- Overdue means an unfinished ticket whose due date precedes the current UTC calendar date.
- Project archives permit a standalone `PATCH {"archived":false}` to restore. Project metadata and membership require restoration first. Members can manage personal saved views while they retain access.
- Ticket editors send `expectedUpdatedAt` on single-ticket PATCH requests. A stale revision returns 409 before any mutation. Existing API clients that omit the precondition retain unconditional PATCH behavior.
- The ticket candidate API accepts `q`, `exclude`, and an `after` ID on `GET /api/projects/:projectId/ticket-candidates`. It returns up to 50 items and a nullable continuation cursor. The dashboard metrics API includes the assignee ID.
- Admin users and audit lists support `pageInfo=1` for an items array and a hasMore flag. The default array response remains available.
