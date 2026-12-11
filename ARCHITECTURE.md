# Architecture

Orbit is a same-origin React SPA and Express API. Vite proxies /api in development. The compiled frontend can be served by Express.

- src contains the UI, router, query client and design tokens.
- server contains authentication, authorization, REST handlers and the demo seed.
- shared contains field definitions and validation used on both sides.
- prisma defines the relational schema. SQLite is the local database. Switching providers requires a fresh migration history and a data export/import.
- /api/auth handles sessions. /api/projects scopes project data. /api/tickets, /api/sprints, /api/views, /api/notifications and /api/admin handle their respective resources.

Authorization starts with project membership and applies role checks to each mutation. Administrators can manage users and inspect the audit log. Ticket updates, generated numbers and activity records are written in transactions. Browser requests use same-origin cookies and a CSRF header.

The interface uses a neutral canvas, indigo accent, status and priority icons, a compact sidebar, and a project workspace. CSS variables hold light and dark palettes, spacing, typography and elevation.
