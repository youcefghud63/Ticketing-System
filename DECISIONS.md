# Decisions

- **Orbit** is the app name. It gives the original interface a short workspace identity.
- **Registration starts as Reporter.** Membership and role assignments require an administrator or authorized project manager.
- **Managers and admins manage projects.** Developers maintain tickets and reporters can read and create tickets in their projects.
- **Archived projects are read-only.** Their history remains accessible.
- **Attachments are stored in SQLite.** This keeps local backups and authorization in one place.
- **Due reminders are generated when the notification center polls.** The local app can run without a separate worker.
- **Local initialization runs the checked-in SQLite baseline.** The seed only inserts demo records into an empty workspace and succeeds on machines where Prisma's schema push cannot run.
- **Burndown uses current sprint membership and ticket resolution dates.** It provides an overview without storing periodic sprint snapshots.
- **B7 project membership API.** PATCH accepts memberChanges with add and remove ID arrays instead of a replacement memberIds list. POST still accepts initial memberIds. No schema migration is required.
- **S2 attachment validation.** The upload API returns 415 for corrupt or unsupported content and for images over 16 megapixels. The existing byte limit, storage schema, and forced-download endpoint are unchanged.
