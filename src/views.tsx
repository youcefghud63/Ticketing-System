import { lazy, Suspense, useState } from "react";
import { Link } from "react-router-dom";
import { Activity, ArrowUpRight, CalendarDays, CheckCircle2, CircleDot, Plus, Timer } from "lucide-react";
import { priorities, statuses } from "../shared/model";
import {
  dateOnly,
  formatDate,
  manager,
  ref,
  useAction,
  useApi,
  type Metric,
  type Project,
  type Ticket,
  type User,
} from "./api";
import { Empty, ErrorText, Loading, Modal, StatusIcon, TypeIcon } from "./ui";

export { Admin, Preferences, ProjectSettings } from "./settings";

export function Personal() {
  const result = useApi<Record<"mine" | "overdue" | "updated" | "mentions", Ticket[]>>("/me/work");
  const sections = [
    ["mine", "Assigned to me", CircleDot],
    ["overdue", "Overdue", Timer],
    ["updated", "Recently updated", Activity],
    ["mentions", "Mentions", ArrowUpRight],
  ] as const;
  return (
    <main className="page">
      <header className="page-heading">
        <h1>My Work</h1>
        <p>Your assignments and activity across projects.</p>
      </header>
      {result.isPending ? (
        <Loading />
      ) : result.error ? (
        <ErrorText error={result.error} />
      ) : (
        <div className="work-grid">
          {sections.map(([key, label, Icon]) => (
            <section className="panel" key={key}>
              <h2>
                <Icon size={17} />
                {label}
              </h2>
              {result.data?.[key].length ? (
                result.data[key].map((ticket, index) => (
                  <Link className="work-row" to={"/tickets/" + ticket.id} key={ticket.id + ":" + index}>
                    <TypeIcon type={ticket.type} />
                    <small>{ref(ticket)}</small>
                    <span>{ticket.title}</span>
                    <StatusIcon status={ticket.status} />
                  </Link>
                ))
              ) : (
                <Empty title={key === "overdue" ? "You’re up to date" : "No tickets here yet"} />
              )}
            </section>
          ))}
        </div>
      )}
    </main>
  );
}
const Bars = lazy(() => import("./charts"));
const Lines = lazy(() => import("./charts").then((module) => ({ default: module.Lines })));
export function Dashboard({ project }: { project: Project }) {
  const query = useApi<Metric[]>("/projects/" + project.id + "/metrics"),
    items = query.data ?? [];
  const finished = items.filter((item) => item.resolvedAt);
  const average = finished.length
    ? finished.reduce(
        (sum, item) => sum + (+new Date(item.resolvedAt!) - +new Date(item.createdAt)) / 86400000,
        0,
      ) / finished.length
    : 0;
  const group = (values: string[], key: (item: Metric) => string) =>
    values.map((name) => ({ name, count: items.filter((item) => key(item) === name).length }));
  const assignees = new Map<number, { name: string; count: number }>();
  for (const { assignee } of items) {
    const id = assignee?.id ?? 0,
      entry = assignees.get(id);
    if (entry) entry.count++;
    else assignees.set(id, { name: assignee?.name ?? "Unassigned", count: 1 });
  }
  const nameCounts = new Map<string, number>();
  for (const { name } of assignees.values()) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  const people = [...assignees]
    .map(([id, entry]) => ({
      ...entry,
      name: nameCounts.get(entry.name)! > 1 ? entry.name + " (#" + id + ")" : entry.name,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const trend = Array.from({ length: 14 }, (_, index) => {
    const day = new Date(Date.now() - (13 - index) * 86400000).toISOString().slice(0, 10);
    return {
      name: formatDate(day),
      Created: items.filter((item) => dateOnly(item.createdAt) === day).length,
      Resolved: items.filter((item) => dateOnly(item.resolvedAt) === day).length,
    };
  });
  return (
    <main className="page">
      <header className="page-heading">
        <h1>Project dashboard</h1>
        <p>{project.name}</p>
      </header>
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorText error={query.error} />
      ) : !items.length ? (
        <Empty title="Create a ticket to see project metrics">
          <Link to={"/projects/" + project.id + "/board"}>Open board</Link>
        </Empty>
      ) : (
        <>
          <div className="stats">
            <section className="panel">
              <CircleDot size={18} />
              <div>
                <small>Total tickets</small>
                <strong>{items.length}</strong>
              </div>
            </section>
            <section className="panel">
              <CheckCircle2 size={18} />
              <div>
                <small>Resolved</small>
                <strong>{finished.length}</strong>
              </div>
            </section>
            <section className="panel">
              <Timer size={18} />
              <div>
                <small>Average resolution time</small>
                <strong>{finished.length ? average.toFixed(1) + " days" : "—"}</strong>
              </div>
            </section>
          </div>
          <div className="work-grid">
            <section className="panel chart">
              <h2>Tickets by status</h2>
              <Suspense fallback={<Loading />}>
                <Bars data={group([...statuses], (item) => item.status)} />
              </Suspense>
            </section>
            <section className="panel chart">
              <h2>Tickets by priority</h2>
              <Suspense fallback={<Loading />}>
                <Bars data={group([...priorities], (item) => item.priority)} />
              </Suspense>
            </section>
            <section className="panel chart">
              <h2>Tickets by assignee</h2>
              <Suspense fallback={<Loading />}>
                <Bars data={people} />
              </Suspense>
            </section>
            <section className="panel chart">
              <h2>Created vs. resolved · Last 14 days</h2>
              <Suspense fallback={<Loading />}>
                <Lines data={trend} keys={["Created", "Resolved"]} />
              </Suspense>
            </section>
          </div>
        </>
      )}
    </main>
  );
}
export function Sprints({
  project,
  user,
  sprint,
  select,
}: {
  project: Project;
  user: User;
  sprint: number | null;
  select: (id: number | null) => void;
}) {
  const [create, setCreate] = useState(false),
    action = useAction(),
    current = project.sprints.find((item) => item.id === sprint);
  const writable = manager(user) && !project.archived;
  return (
    <section className="sprints-section">
      <div className="between">
        <h2>Project sprints</h2>
        {writable && (
          <button className="button primary" onClick={() => setCreate(true)}>
            <Plus size={16} /> New sprint
          </button>
        )}
      </div>
      {project.sprints.length ? (
        <div className="sprint-cards">
          {project.sprints.map((item) => (
            <button
              className={"sprint-card " + (item.id === sprint ? "chosen" : "")}
              key={item.id}
              onClick={() => select(item.id === sprint ? null : item.id)}
            >
              <strong>{item.name}</strong>
              <span className="tag">{item.status}</span>
              <small>
                <CalendarDays size={14} />
                {formatDate(item.startsAt)} – {formatDate(item.endsAt)}
              </small>
            </button>
          ))}
        </div>
      ) : (
        <Empty title="No sprints yet" />
      )}
      {current && (
        <div className="panel">
          <div className="between">
            <h2>{current.name}</h2>
            {writable && current.status !== "Completed" && (
              <button
                className="button"
                onClick={() =>
                  void action(
                    "/sprints/" + current.id,
                    "PATCH",
                    { status: current.status === "Planned" ? "Active" : "Completed" },
                    current.status === "Planned" ? "Sprint started" : "Sprint completed",
                  )
                }
              >
                {current.status === "Planned" ? "Start sprint" : "Complete sprint"}
              </button>
            )}
          </div>
        </div>
      )}
      {create && (
        <Modal title="New sprint" close={() => setCreate(false)}>
          <form
            className="dialog-content form-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await action(
                  "/projects/" + project.id + "/sprints",
                  "POST",
                  Object.fromEntries(new FormData(e.currentTarget)),
                  "Sprint created",
                )
              )
                setCreate(false);
            }}
          >
            <label>
              Name
              <input name="name" autoFocus required maxLength={80} />
            </label>
            <div className="fields">
              <label>
                Start date
                <input type="date" name="startsAt" required />
              </label>
              <label>
                End date
                <input type="date" name="endsAt" required />
              </label>
            </div>
            <button className="button primary">Create sprint</button>
          </form>
        </Modal>
      )}
    </section>
  );
}
