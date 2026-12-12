import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  Activity,
  Bell,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Command,
  FolderKanban,
  Layers3,
  ListFilter,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  Shield,
  Sun,
  Timer,
  X,
} from "lucide-react";
import { credentials, name } from "../shared/model";
import {
  api,
  errorMessage,
  ApiError,
  manager,
  ref,
  ToastContext,
  useAction,
  useApi,
  type Notice,
  type Project,
  type Ticket,
  type User,
} from "./api";
import { Avatar, Empty, ErrorText, IconButton, Loading, Modal, Toast, TypeIcon } from "./ui";
import { TicketForm, TicketDetail, type TicketDefaults } from "./ticket";
import { ProjectView } from "./project";
import { Dashboard, Personal, Preferences, ProjectSettings, Admin } from "./views";

function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true">
        <span className="brand-arc" />
        <span className="brand-arc" />
      </span>
      Orbit
    </span>
  );
}
function Auth() {
  const client = useQueryClient(),
    [register, setRegister] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const values = Object.fromEntries(new FormData(event.currentTarget));
      const result = (register ? credentials.extend({ name }) : credentials).safeParse(values);
      if (!result.success) throw new Error(result.error.issues[0].message);
      const user = await api<User>("/auth/" + (register ? "register" : "login"), "POST", result.data);
      client.setQueryData(["/auth/me"], user);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth">
      <section className="auth-panel">
        <Brand />
        <h1>{register ? "Create an account" : "Sign in to Orbit"}</h1>
        <p>Plan projects and track work with your team.</p>
        <form onSubmit={submit} className="form-stack">
          {register && (
            <label>
              Name
              <input name="name" required maxLength={80} autoComplete="name" />
            </label>
          )}
          <label>
            Email
            <input name="email" type="email" required autoComplete="email" placeholder="you@example.com" />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              required
              minLength={8}
              maxLength={64}
              autoComplete={register ? "new-password" : "current-password"}
            />
          </label>
          {error && <ErrorText error={new Error(error)} />}
          <button className="button primary" disabled={busy}>
            {busy ? "Signing in…" : register ? "Create account" : "Sign in"}
          </button>
        </form>
        <button
          className="text-button"
          onClick={() => {
            setRegister(!register);
            setError("");
          }}
        >
          {register ? "Already have an account? Sign in" : "New to Orbit? Create an account"}
        </button>
      </section>
    </main>
  );
}
export function App() {
  const me = useApi<User | null>("/auth/me"),
    cache = useQueryClient();
  useEffect(() => {
    function expired() {
      cache.setQueryData(["/auth/me"], null);
      cache.removeQueries({ predicate: (q) => q.queryKey[0] !== "/auth/me" });
    }
    window.addEventListener("orbit-session-expired", expired);
    return () => window.removeEventListener("orbit-session-expired", expired);
  }, [cache]);
  const [toast, setToast] = useState<{ message: string; isError: boolean } | null>(null);
  const [theme, setTheme] = useState(() => localStorage.getItem("orbit-theme") ?? "system");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("orbit-theme", theme);
  }, [theme]);
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 3800);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  return (
    <ToastContext.Provider value={(message, isError = false) => setToast({ message, isError })}>
      {me.isPending ? (
        <Loading />
      ) : me.data ? (
        <Workspace user={me.data} theme={theme} setTheme={setTheme} />
      ) : me.data === null || (me.error instanceof ApiError && me.error.status === 401) ? (
        <Auth />
      ) : (
        <ErrorText error={me.error} />
      )}
      {toast && <Toast {...toast} />}
    </ToastContext.Provider>
  );
}
const projectNav = [
  ["board", "Board", FolderKanban],
  ["list", "List", ListFilter],
  ["backlog", "Backlog", Layers3],
  ["sprints", "Sprints", Timer],
  ["dashboard", "Dashboard", ChartNoAxesColumn],
] as const;
function useWorkspaceKeys(
  active: Project | undefined,
  selectedSprint: number | null | undefined,
  setCreate: (value: TicketDefaults) => void,
  setSearch: (open: boolean) => void,
  setHelp: (open: boolean) => void,
) {
  useEffect(() => {
    function key(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      const editing = target.matches("input,textarea,select,[contenteditable=true]");
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearch(true);
        return;
      }
      if (editing || document.querySelector("dialog[open]") || event.metaKey || event.ctrlKey || event.altKey)
        return;
      if (event.key === "/") {
        event.preventDefault();
        setSearch(true);
      }
      if (event.key.toLowerCase() === "c" && active && !active.archived)
        setCreate({ status: "Backlog", sprintId: selectedSprint });
      if (event.key === "?") setHelp(true);
      if (["j", "k"].includes(event.key.toLowerCase())) {
        const rows = [...document.querySelectorAll<HTMLElement>("[data-ticket-focus]")];
        if (!rows.length) return;
        const index = rows.indexOf(document.activeElement as HTMLElement);
        rows[Math.max(0, Math.min(rows.length - 1, index + (event.key.toLowerCase() === "j" ? 1 : -1)))].focus();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [active, selectedSprint]);
}
function Sidebar({
  active,
  projects,
  user,
  drawer,
  setDrawer,
  setHelp,
  menu,
  setMenu,
  setNewProject,
}: {
  active?: Project;
  projects: Project[];
  user: User;
  drawer: boolean;
  menu: boolean;
  setDrawer: (open: boolean) => void;
  setHelp: (open: boolean) => void;
  setMenu: (open: boolean) => void;
  setNewProject: (open: boolean) => void;
}) {
  const [projectsOpen, setProjectsOpen] = useState(false);
  const base = active ? "/projects/" + active.id : "";
  return (
    <>
      {" "}
      {drawer && (
        <button className="drawer-backdrop" aria-label="Close navigation" onClick={() => setDrawer(false)} />
      )}
      <aside className={"sidebar " + (drawer ? "drawer-open" : "")}>
        <div className="sidebar-brand">
          <Brand />
          <IconButton label="Keyboard shortcuts" onClick={() => setHelp(true)}>
            <CircleHelp size={16} />
          </IconButton>
        </div>
        <div className="workspace-label">WORKSPACE</div>
        <div className="switch-wrap">
          <button
            className="project-switch"
            onClick={() => setProjectsOpen(!projectsOpen)}
            aria-expanded={projectsOpen}
          >
            <span className="project-symbol" style={{ background: active?.color ?? "var(--accent)" }}>
              {active?.key.slice(0, 1) ?? "O"}
            </span>
            <span>
              <strong>{active?.name ?? "Select a project"}</strong>
              <small>{active?.archived ? "Archived project" : "Project workspace"}</small>
            </span>
            <ChevronDown size={14} />
          </button>
          {projectsOpen && (
            <div className="popover project-menu">
              {projects.map((project) => (
                <Link
                  key={project.id}
                  to={"/projects/" + project.id + "/board"}
                  onClick={() => {
                    setProjectsOpen(false);
                    setDrawer(false);
                  }}
                >
                  <span className="project-dot" style={{ background: project.color }} />
                  {project.name}
                  {project.archived ? " (Archived)" : ""}
                </Link>
              ))}
              {manager(user) && (
                <button
                  onClick={() => {
                    setProjectsOpen(false);
                    setNewProject(true);
                  }}
                >
                  <Plus size={16} />
                  New project
                </button>
              )}
            </div>
          )}
        </div>
        <nav aria-label="Main navigation" onClick={() => setDrawer(false)}>
          <NavLink to="/work">
            <Activity size={17} /> My Work
          </NavLink>
          {active && (
            <>
              <div className="workspace-label project-label">PROJECT</div>
              {projectNav.map(([path, label, Icon]) => (
                <NavLink key={path} to={base + "/" + path}>
                  <Icon size={17} />
                  {label}
                </NavLink>
              ))}
              {manager(user) && (
                <NavLink to={base + "/settings"}>
                  <Settings size={17} />
                  Project settings
                </NavLink>
              )}
            </>
          )}
          {user.role === "Admin" && (
            <NavLink to="/admin">
              <Shield size={17} />
              Administration
            </NavLink>
          )}
        </nav>
        <div className="sidebar-bottom">
          <NavLink to="/settings" onClick={() => setDrawer(false)}>
            <Settings size={16} /> Settings
          </NavLink>
          <button
            className="sidebar-user"
            onClick={() => {
              setDrawer(false);
              setMenu(true);
            }}
            aria-expanded={menu}
          >
            <Avatar user={user} size={32} />
            <span>
              <strong>{user.name}</strong>
              <small>{user.role}</small>
            </span>
            <ChevronDown size={14} />
          </button>
        </div>
      </aside>
    </>
  );
}

function NotificationMenu() {
  const [notice, setNotice] = useState(false);
  const navigate = useNavigate(),
    action = useAction();
  const [noticePage, setNoticePage] = useState(1);
  const notices = useApi<{ items: Notice[]; unread: number; hasMore: boolean }>(
    "/notifications?page=" + noticePage,
    true,
    30000,
  );
  return (
    <div className="anchor">
      <IconButton
        label={`Notifications (${notices.data?.unread ?? 0} unread)`}
        onClick={() => {
          setNoticePage(1);
          setNotice(!notice);
        }}
      >
        <Bell size={18} />
        {!!notices.data?.unread && <span className="notice-count">{notices.data.unread}</span>}
      </IconButton>
      {notice && (
        <div className="popover notifications">
          <div className="popover-heading">
            <strong>Notifications</strong>
            <button className="text-button" onClick={() => void action("/notifications/read", "POST", {})}>
              Mark all read
            </button>
          </div>
          {notices.error && <ErrorText error={notices.error} />}
          {notices.data && !notices.data.items.length && <Empty title="You’re all caught up" />}
          {notices.data?.items.map((item) => (
            <button
              key={item.id}
              onClick={async () => {
                if (!(await action("/notifications/read", "POST", { id: item.id }))) return;
                setNotice(false);
                navigate("/tickets/" + item.ticketId);
              }}
            >
              <span className={item.read ? "notice-read" : "notice-unread"} />
              <span>
                {item.message}
                <small>{new Date(item.createdAt).toLocaleDateString()}</small>
              </span>
            </button>
          ))}
          {(noticePage > 1 || notices.data?.hasMore) && (
            <div className="pagination">
              <button disabled={noticePage === 1} onClick={() => setNoticePage((n) => n - 1)}>
                Previous notifications
              </button>
              <button disabled={!notices.data?.hasMore} onClick={() => setNoticePage((n) => n + 1)}>
                Next notifications
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AccountMenu({
  user,
  menu,
  setMenu,
  theme,
  setTheme,
  logout,
}: {
  user: User;
  menu: boolean;
  setMenu: (open: boolean) => void;
  theme: string;
  setTheme: (theme: string) => void;
  logout: () => Promise<void>;
}) {
  const accountMenu = useRef<HTMLDivElement>(null);
  const dark =
    theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    if (menu) accountMenu.current?.querySelector("button")?.focus();
  }, [menu]);
  return (
    <div className="anchor">
      <IconButton label="User menu" onClick={() => setMenu(!menu)}>
        <Avatar user={user} size={28} />
      </IconButton>
      {menu && (
        <div className="popover account-menu" ref={accountMenu}>
          <div className="popover-heading">
            {user.name}
            <IconButton label="Close user menu" onClick={() => setMenu(false)}>
              <X size={15} />
            </IconButton>
          </div>
          <button onClick={() => setTheme(dark ? "light" : "dark")}>
            {dark ? <Sun size={16} /> : <Moon size={16} />} {dark ? "Light mode" : "Dark mode"}
          </button>
          <Link to="/settings" onClick={() => setMenu(false)}>
            <Settings size={16} /> Settings
          </Link>
          <button onClick={logout}>
            <LogOut size={16} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

function Workspace({ user, theme, setTheme }: { user: User; theme: string; setTheme: (theme: string) => void }) {
  const query = useApi<Project[]>("/projects"),
    projects = query.data ?? [],
    loc = useLocation(),
    navigate = useNavigate(),
    cache = useQueryClient();
  const routeProject = Number(loc.pathname.match(/^\/projects\/(\d+)/)?.[1]);
  const ticketRoute = /^\/tickets\/([^/]+)\/?$/.exec(loc.pathname);
  const opened = useApi<{ project: { id: number } }>(
    "/tickets/" + ticketRoute?.[1],
    !!ticketRoute && /^\d+$/.test(ticketRoute[1]),
  );
  const active = loc.pathname.startsWith("/projects/")
    ? projects.find((project) => project.id === routeProject)
    : ticketRoute
      ? projects.find((project) => project.id === opened.data?.project.id)
      : (projects.find((project) => project.id === Number(sessionStorage.getItem("orbit-project"))) ??
        projects.find((project) => project.key === "WEB") ??
        projects[0]);
  const selectedSprint = loc.pathname.endsWith("/sprints")
    ? active?.sprints.find((item) => item.id === Number(new URLSearchParams(loc.search).get("sprint")))?.id
    : null;
  const [create, setCreate] = useState<TicketDefaults | null>(null),
    [search, setSearch] = useState(false),
    [help, setHelp] = useState(false),
    [menu, setMenu] = useState(false),
    [drawer, setDrawer] = useState(false),
    [newProject, setNewProject] = useState(false);
  const action = useAction();
  useEffect(() => {
    if (active) sessionStorage.setItem("orbit-project", String(active.id));
  }, [active]);
  useWorkspaceKeys(active, selectedSprint, setCreate, setSearch, setHelp);
  async function logout() {
    if (await action("/auth/logout", "POST")) {
      await cache.cancelQueries();
      cache.removeQueries({ predicate: (query) => query.queryKey[0] !== "/auth/me" });
      cache.setQueryData(["/auth/me"], null);
      navigate("/");
    }
  }
  const base = active ? "/projects/" + active.id : "";
  const currentView = projectNav.find(([key]) => loc.pathname.endsWith("/" + key));
  const SectionIcon = currentView?.[2];
  const section =
    currentView?.[1] ??
    (loc.pathname.includes("settings")
      ? "Settings"
      : loc.pathname.includes("admin")
        ? "Admin"
        : loc.pathname.includes("tickets")
          ? "Ticket"
          : "My Work");
  return (
    <div className="shell">
      <Sidebar {...{ active, projects, user, drawer, setDrawer, setHelp, menu, setMenu, setNewProject }} />
      <div className="main-shell">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setDrawer(true)}>
            <Menu size={20} />
          </button>
          <div className="breadcrumbs" aria-label="Current location">
            {routeProject && active ? (
              <>
                <span className="project-dot" style={{ background: active.color }} />
                {active.name}
                <ChevronRight size={13} />
              </>
            ) : null}
            <strong key={section}>
              {SectionIcon && <SectionIcon size={14} aria-hidden="true" />}
              {section}
            </strong>
          </div>
          <div className="top-actions">
            <button
              className="button search-trigger"
              aria-label="Search workspace"
              onClick={() => setSearch(true)}
            >
              <Search size={16} />
              <span>Search anything…</span>
              <kbd>Ctrl K</kbd>
            </button>
            {active && !active.archived && (
              <button
                className="button primary top-create"
                aria-label="New ticket"
                onClick={() => setCreate({ status: "Backlog", sprintId: selectedSprint })}
              >
                <Plus size={17} /> <span>New ticket</span>
              </button>
            )}
            <NotificationMenu />
            <AccountMenu {...{ user, menu, setMenu, theme, setTheme, logout }} />
          </div>
        </header>
        {query.isPending ? (
          <Loading />
        ) : query.error ? (
          <ErrorText error={query.error} />
        ) : (
          <Routes>
            <Route path="/" element={<Navigate replace to={active ? base + "/board" : "/work"} />} />
            <Route path="/work" element={<Personal />} />
            <Route path="/settings" element={<Preferences theme={theme} setTheme={setTheme} />} />
            <Route
              path="/admin"
              element={user.role === "Admin" ? <Admin /> : <Empty title="Administrator access required" />}
            />
            <Route path="/tickets/:ticketId" element={<FullTicket user={user} projects={projects} />} />
            <Route
              path="/projects/:projectId/:section"
              element={<ProjectRoute user={user} projects={projects} onCreate={setCreate} />}
            />
            <Route
              path="*"
              element={
                <Empty title="Page not found">
                  <Link to="/">Return home</Link>
                </Empty>
              }
            />
          </Routes>
        )}
      </div>
      {create && active && <TicketForm project={active} defaults={create} close={() => setCreate(null)} />}
      {newProject && (
        <Modal title="New project" close={() => setNewProject(false)}>
          <ProjectSettings user={user} onSaved={() => setNewProject(false)} />
        </Modal>
      )}
      {search && <Palette close={() => setSearch(false)} />}
      {help && (
        <Modal title="Keyboard shortcuts" close={() => setHelp(false)}>
          <dl className="shortcuts">
            <dt>Search</dt>
            <dd>
              <kbd>Ctrl / ⌘ K</kbd> <kbd>/</kbd>
            </dd>
            <dt>New ticket</dt>
            <dd>
              <kbd>C</kbd>
            </dd>
            <dt>Next / previous ticket</dt>
            <dd>
              <kbd>J</kbd> <kbd>K</kbd>
            </dd>
            <dt>Shortcut help</dt>
            <dd>
              <kbd>?</kbd>
            </dd>
          </dl>
        </Modal>
      )}
    </div>
  );
}
function ProjectRoute({
  user,
  projects,
  onCreate,
}: {
  user: User;
  projects: Project[];
  onCreate: (defaults: TicketDefaults) => void;
}) {
  const { projectId, section } = useParams(),
    project = projects.find((p) => p.id === Number(projectId));
  if (!project) return <Empty title="Project not found" />;
  if (section === "settings")
    return manager(user) ? (
      <main className="page">
        <ProjectSettings key={project.id} project={project} user={user} />
      </main>
    ) : (
      <Empty title="Project manager access required" />
    );
  if (section === "dashboard") return <Dashboard project={project} />;
  if (!["board", "list", "backlog", "sprints"].includes(section ?? "")) return <Empty title="View not found" />;
  return (
    <ProjectView
      key={project.id + ":" + section}
      project={project}
      user={user}
      view={section!}
      onCreate={onCreate}
    />
  );
}
function FullTicket({ user, projects }: { user: User; projects: Project[] }) {
  const { ticketId } = useParams();
  return (
    <main className="page full-ticket">
      <TicketDetail key={ticketId} id={Number(ticketId)} user={user} projects={projects} />
    </main>
  );
}
function Palette({ close }: { close: () => void }) {
  const [value, setValue] = useState(""),
    [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(value.trim()), 190);
    return () => clearTimeout(timer);
  }, [value]);
  const result = useApi<{ tickets: Ticket[]; projects: Project[]; users: User[] }>(
    "/search?q=" + encodeURIComponent(q),
    !!q,
  );
  return (
    <Modal title="Search workspace" close={close}>
      <div className="palette">
        <label className="palette-input">
          <Search size={19} />
          <input
            autoFocus
            aria-label="Search tickets, projects and people"
            maxLength={100}
            placeholder="Search tickets, projects, and people…"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <Command size={16} />
        </label>
        {q && result.isPending && <Loading />}
        {result.error && <ErrorText error={result.error} />}
        {q && result.data && (
          <div className="palette-results">
            {!result.data.tickets.length && !result.data.projects.length && !result.data.users.length && (
              <Empty title="No matching results" />
            )}
            {result.data.tickets.map((ticket) => (
              <Link key={ticket.id} to={"/tickets/" + ticket.id} onClick={close}>
                <TypeIcon type={ticket.type} />
                <small>{ref(ticket)}</small>
                {ticket.title}
              </Link>
            ))}
            {result.data.projects.map((project) => (
              <Link key={project.id} to={"/projects/" + project.id + "/board"} onClick={close}>
                <span className="project-dot" style={{ background: project.color }} />
                {project.name}
              </Link>
            ))}
            {result.data.users.map((user) => (
              <div key={user.id}>
                <Avatar user={user} />
                <span>{user.name}</span>
                <small>{user.email}</small>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
