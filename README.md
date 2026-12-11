# Orbit

Orbit is a local project ticketing workspace with boards, sortable lists, backlogs, sprints, ticket history, and project dashboards.

## Start locally

Use Node.js 22.12+ or Node.js 24+ and run these commands from the repository root.

```sh
npm install
npm run seed
npm run dev
```

Open [Orbit](http://localhost:5173). Sign in with **alex@orbit.test** and **OrbitDemo123!**. The seed creates three projects, eight users, 60 tickets, and an active sprint. Seeding skips an existing database with user records.

| Role | Demo email |
| --- | --- |
| Administrator | alex@orbit.test |
| Project Manager | maya@orbit.test |
| Developer | jordan@orbit.test |
| Reporter | casey@orbit.test |

All seeded users use the same demo password. Use a fresh database and provision an administrator through a trusted operator for real deployments. Demo credentials are public.

## Feature tour

- Start in Website Redesign. Move tickets by their grip, add a ticket from a column heading, or group the board by assignee or priority.
- Open List for sorting and bulk edits. Open Backlog for drag-order prioritization. Use the filter bar to save named project views.
- Open a ticket to edit properties, preview Markdown, add links and subtasks, upload PNG, JPEG, or PDF files up to 10 MB, or view activity. Use `@email@domain` to mention a project member in a comment.
- Choose a sprint to view its tickets and point burndown. Use ticket properties or list bulk actions to add or remove sprint membership.
- Use My Work for assignment, overdue, recent, and mention views. Open Dashboard for project metrics, and use the bell to review notifications.
- Press Ctrl/Cmd+K or / to search, C to create, J/K to move through ticket controls, or ? for help.
- Project settings manage membership, labels, and archiving. Administration manages roles and shows audit events. Export CSV above the board or list.

## Checks and build

```sh
npm test
npx playwright install chromium
npm run e2e
npm run build
npm start
```

The end-to-end tests seed a separate SQLite database and start their own Vite and API servers. Stop any running development server before the browser tests so ports 5173 and 3001 are available.

The compiled build is served at http://127.0.0.1:3001. For deployment use HTTPS, set `NODE_ENV=production` and a persistent `JWT_SECRET` of at least 32 characters, and proxy requests to the loopback listener. `PORT` changes the API listener. Back up `prisma/orbit.db` and use reviewed migrations for deployed databases.

See [ARCHITECTURE.md](ARCHITECTURE.md) and [DECISIONS.md](DECISIONS.md).
