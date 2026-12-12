# Orbit

**A full-stack issue tracker and sprint workspace for software teams.**

Orbit brings the path from backlog to delivery into one workspace. Teams can triage work, move tickets across a keyboard-accessible Kanban board, plan sprints, and investigate changes through ticket history and project dashboards.

![Orbit's Website Redesign Kanban board with five workflow columns, an active project sidebar, and ticket cards](docs/orbit-board.jpg)

## What to explore

| Workflow | What Orbit supports |
| --- | --- |
| Triage and planning | Project boards, paginated ticket lists, drag-to-reorder backlogs, bulk updates, saved views, sprint membership, and CSV exports |
| Ticket collaboration | Markdown descriptions, linked tickets and subtasks, comments, mentions, followers, attachments, and activity history |
| Visibility and reporting | Personal work queues, in-app notifications, project dashboards, and ticket activity histories |
| Team administration | Project membership, labels, archives, four access roles, and an audit log |
| User experience | Responsive navigation, command search, keyboard shortcuts, light and dark themes, and reduced-motion support |

## Run the demo

Use Node.js 22.12+ or Node.js 24+. Set `ORBIT_DEMO_PASSWORD` before running the commands below.

```sh
npm ci
npm run seed
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). The demo seed creates **3 projects, 8 users, 60 tickets, and an active sprint**. Re-running the seed skips a database that already has users.

| Role | Demo sign-in |
| --- | --- |
| Administrator | `alex@orbit.test` |
| Project Manager | `maya@orbit.test` |
| Developer | `jordan@orbit.test` |
| Reporter | `casey@orbit.test` |

Sign in using the demo password you supplied to the seed. Start in **Website Redesign**, open any ticket, then try **Backlog**, **Sprints**, and **Dashboard**. Press **Ctrl/Cmd+K** or **/** to search and **?** for keyboard help. Use `@email@domain` to mention a project member. Attachments accept valid PNG, JPEG, and unencrypted PDF files up to 10 MiB. Images also have a 16-megapixel limit.

## Technology stack

| Layer | Tools |
| --- | --- |
| Frontend | React 19, TypeScript, React Router, TanStack Query, Tailwind CSS 4, custom CSS, dnd-kit, Recharts, Lucide, React Markdown |
| API | Node.js, Express 5, REST, Zod, Multer, Sharp, pdf-lib |
| Data | Prisma ORM 7, SQLite, Prisma’s better-sqlite3 adapter, Node.js `node:sqlite` for database initialization |
| Authentication and security | Bcrypt via bcryptjs, JWT via jsonwebtoken, HTTP-only cookies, CSRF tokens, cookie-parser, Helmet, express-rate-limit, role and project membership checks |
| Build and development | Vite, Vite React and Tailwind plugins, TypeScript compiler, tsx, npm, npm lockfile, concurrently |
| Testing and delivery | Vitest, Playwright with Chromium, Git, GitHub pull requests, GitHub Actions |

## Architecture highlights

- **Shared contracts.** The React application and Express API share TypeScript field definitions and Zod validation. TanStack Query handles server state and optimistic board moves.
- **Authorization at the API.** Protected routes enforce both user role and project membership. Mutations include CSRF checks, and uploaded files are validated for size and content type.
- **Consistent ticket history.** Prisma transactions group ticket mutations with their associated activity and notification records. Ticket numbers are generated per project.
- **Reproducible local setup.** A checked-in SQL baseline initializes SQLite. The browser tests seed a separate database and exercise real API and UI flows.

[Architecture notes](ARCHITECTURE.md) · [Design decisions](DECISIONS.md) · [GitHub Actions](https://github.com/youcefghud63/Ticketing-System/actions)

## Verification

```sh
npm run build
npm test
npx playwright install chromium
npm run e2e
```

GitHub Actions runs the build, unit tests, and browser/API regression tests on pull requests and pushes to `main`. Browser tests start their own local server and disposable SQLite database. See [TESTS.md](TESTS.md) for coverage and expected failures.

## Production build

Run `npm run build` and `npm start` to serve the compiled app at [http://127.0.0.1:3001](http://127.0.0.1:3001). Use HTTPS and a reverse proxy for deployment, set `NODE_ENV=production` and a persistent `JWT_SECRET` of at least 32 characters, and set `ORBIT_ADMIN_EMAIL` and `ORBIT_ADMIN_PASSWORD` through your secret store. Set `ORBIT_ADMIN_NAME` if you want a display name other than Administrator. Run `npm run admin:bootstrap` once to initialize the database and create the first administrator. Clear the bootstrap password from the runtime environment afterwards. The demo seed refuses to run in production. `PORT` changes the bind port. Back up `prisma/orbit.db` and apply reviewed migrations.

Set `ORBIT_TRUSTED_PROXIES` to a comma-separated list of the actual reverse proxy IP addresses or CIDRs, such as `127.0.0.1/32` for a local proxy. Leave it unset for direct connections. Have the edge proxy overwrite untrusted forwarding headers. Login and signup share a per-client IP bucket within each app process. [Express proxy configuration](https://expressjs.com/en/guide/behind-proxies/)

## Not implemented

- Historical sprint burndown. Orbit tracks current sprint membership and estimates. It does not store the daily history needed to reconstruct remaining work.
- Project-wide ticket list column sorting. Lists use the project’s backlog order across pages. Editors can change that order in the backlog.
