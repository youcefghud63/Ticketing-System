import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { noticeTypes, projectInput, projectPatch, roles } from "../shared/model";
import { formatTime, useAction, useApi, type Audit, type Label, type Project, type User } from "./api";
import { Avatar, Empty, ErrorText, IconButton, Loading, Options } from "./ui";

export function Preferences({ theme, setTheme }: { theme: string; setTheme: (theme: string) => void }) {
  const query = useApi<Record<string, boolean>>("/preferences"),
    action = useAction();
  const [pending, setPending] = useState<string[]>([]);
  const names = {
    assignment: "Ticket assignments",
    mention: "Mentions in comments",
    comment: "Comments on watched tickets",
    status: "Ticket status changes",
    due: "Upcoming due dates",
  };
  return (
    <main className="page">
      <header className="page-heading">
        <h1>Settings</h1>
        <p>Manage your Orbit preferences.</p>
      </header>
      <section className="panel settings-panel">
        <h2>Appearance</h2>
        <label>
          Color theme
          <select value={theme} onChange={(e) => setTheme(e.target.value)}>
            <option value="system">Follow system</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </section>
      <section className="panel settings-panel">
        <h2>In-app notifications</h2>
        {query.isPending ? (
          <Loading />
        ) : query.error ? (
          <ErrorText error={query.error} />
        ) : (
          noticeTypes.map((kind) => (
            <label className="toggle-label" key={kind}>
              {names[kind]}
              <input
                type="checkbox"
                checked={query.data?.[kind] !== false}
                disabled={pending.includes(kind)}
                aria-busy={pending.includes(kind)}
                onChange={async (e) => {
                  setPending((keys) => [...keys, kind]);
                  try {
                    await action("/preferences", "PATCH", { [kind]: e.target.checked }, "Preferences updated");
                  } finally {
                    setPending((keys) => keys.filter((key) => key !== kind));
                  }
                }}
              />
            </label>
          ))
        )}
      </section>
    </main>
  );
}
export function ProjectSettings({
  project,
  user,
  onSaved,
}: {
  project?: Project;
  user: User;
  onSaved?: () => void;
}) {
  const people = useApi<Pick<User, "id" | "name">[]>("/people"),
    action = useAction(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [membershipDraft, setMembershipDraft] = useState<Record<number, boolean>>({});
  const existing = new Set(project?.members.map((member) => member.user.id));
  const picker = new Map(people.data?.map((person) => [person.id, person]));
  for (const member of project?.members ?? []) picker.set(member.user.id, member.user);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const changes = Object.entries(membershipDraft).map(([id, selected]) => ({ id: Number(id), selected }));
    const add = changes.filter((item) => item.selected).map((item) => item.id);
    const remove = changes.filter((item) => !item.selected).map((item) => item.id);
    const input = project
      ? projectPatch.safeParse({
          ...Object.fromEntries(fields),
          ...(changes.length ? { memberChanges: { add, remove } } : {}),
        })
      : projectInput.safeParse({ ...Object.fromEntries(fields), memberIds: add });
    if (!input.success) {
      setError(input.error.issues[0].message);
      return;
    }
    setError("");
    setBusy(true);
    if (
      await action(
        project ? "/projects/" + project.id : "/projects",
        project ? "PATCH" : "POST",
        input.data,
        project ? "Project updated" : "Project created",
      )
    ) {
      setMembershipDraft({});
      onSaved?.();
    }
    setBusy(false);
  }
  return (
    <div className={project ? "project-settings" : "dialog-content"}>
      {project && (
        <header className="page-heading">
          <h1>Project settings</h1>
          <p>{project.name}</p>
        </header>
      )}
      <form className={"form-stack " + (project ? "panel settings-panel" : "")} onSubmit={submit}>
        <fieldset disabled={project?.archived} className="form-stack">
          <div className="fields">
            <label>
              Name
              <input name="name" required maxLength={80} defaultValue={project?.name} />
            </label>
            <label>
              Short key
              <input
                name="key"
                required
                pattern="[A-Z][A-Z0-9]{1,7}"
                placeholder="WEB"
                maxLength={8}
                defaultValue={project?.key}
              />
            </label>
          </div>
          <label>
            Description
            <textarea name="description" rows={3} maxLength={4000} defaultValue={project?.description} />
          </label>
          <label>
            Project color
            <input name="color" type="color" defaultValue={project?.color ?? "#7662de"} />
          </label>
          <fieldset>
            <legend>Project members</legend>
            {people.error ? <ErrorText error={people.error} /> : people.isPending ? <Loading /> : null}
            <div className="check-list">
              {[...picker.values()].map((person) => (
                <label key={person.id}>
                  <input
                    type="checkbox"
                    disabled={person.id === user.id}
                    checked={person.id === user.id || (membershipDraft[person.id] ?? existing.has(person.id))}
                    onChange={(event) => {
                      const selected = event.target.checked;
                      setMembershipDraft((current) => {
                        const next = { ...current };
                        if (selected === existing.has(person.id)) delete next[person.id];
                        else next[person.id] = selected;
                        return next;
                      });
                    }}
                  />
                  <Avatar user={person} />
                  {person.name}
                </label>
              ))}
            </div>
          </fieldset>
          {error && <ErrorText error={new Error(error)} />}
          <div className="form-actions">
            <button className="button primary" disabled={busy || (!project && !people.data)}>
              {project ? "Save project" : "Create project"}
            </button>
          </div>
        </fieldset>
      </form>
      {project && (
        <>
          <section className="panel settings-panel">
            <h2>Labels</h2>
            {project.labels.map((label) => (
              <LabelForm key={label.id + label.name + label.color} project={project} label={label} />
            ))}
            {!project.archived && <LabelForm project={project} />}
          </section>
          <section className="panel settings-panel">
            <h2>{project.archived ? "Restore project" : "Archive project"}</h2>
            <button
              className={"button " + (project.archived ? "" : "danger")}
              onClick={() => {
                if (project.archived || window.confirm("Archive this project?"))
                  void action(
                    "/projects/" + project.id,
                    "PATCH",
                    { archived: !project.archived },
                    project.archived ? "Project restored" : "Project archived",
                  );
              }}
            >
              {project.archived ? "Restore project" : "Archive project"}
            </button>
          </section>
        </>
      )}
    </div>
  );
}
function LabelForm({ project, label }: { project: Project; label?: Label }) {
  const action = useAction(),
    base = "/projects/" + project.id + "/labels";
  return (
    <form
      className="label-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        if (
          (await action(
            label ? base + "/" + label.id : base,
            label ? "PATCH" : "POST",
            Object.fromEntries(new FormData(form)),
            label ? "Label updated" : "Label added",
          )) &&
          !label
        )
          form.reset();
      }}
    >
      <input
        aria-label={label ? "Label color" : "New label color"}
        type="color"
        name="color"
        defaultValue={label?.color ?? "#7662de"}
        disabled={project.archived}
      />
      <input
        aria-label={label ? "Label name" : "New label name"}
        name="name"
        maxLength={80}
        required
        defaultValue={label?.name}
        placeholder="New label"
        disabled={project.archived}
      />
      {!project.archived && (
        <>
          <button className="button">{label ? "Save" : "Add label"}</button>
          {label && (
            <IconButton
              label={"Delete " + label.name}
              onClick={() => {
                if (window.confirm("Delete this label from the project?"))
                  void action(base + "/" + label.id, "DELETE", undefined, "Label deleted");
              }}
            >
              <Trash2 size={16} />
            </IconButton>
          )}
        </>
      )}
    </form>
  );
}
export function Admin() {
  const [tab, setTab] = useState("Users"),
    [page, setPage] = useState(1),
    action = useAction(),
    me = useApi<User>("/auth/me");
  const users = useApi<{ items: User[]; hasMore: boolean }>(
      "/admin/users?pageInfo=1&page=" + page,
      tab === "Users",
    ),
    audit = useApi<{ items: Audit[]; hasMore: boolean }>(
      "/admin/audit?pageInfo=1&page=" + page,
      tab === "Audit log",
    );
  const query = tab === "Users" ? users : audit;
  return (
    <main className="page">
      <header className="page-heading">
        <h1>Administration</h1>
        <p>Manage workspace roles and review changes.</p>
      </header>
      <div className="tabs">
        {["Users", "Audit log"].map((item) => (
          <button
            key={item}
            className={tab === item ? "active" : ""}
            onClick={() => {
              setPage(1);
              setTab(item);
            }}
          >
            {item}
          </button>
        ))}
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorText error={query.error} />
      ) : (
        <section className="panel admin-panel">
          {tab === "Users"
            ? users.data?.items.map((user) => (
                <div key={user.id} className="admin-row">
                  <span className="inline">
                    <Avatar user={user} size={32} />
                    <span>
                      <strong>{user.name}</strong>
                      <small>{user.email}</small>
                    </span>
                  </span>
                  <select
                    aria-label={"Role for " + user.name}
                    value={user.role}
                    disabled={user.id === me.data?.id}
                    onChange={(e) =>
                      void action("/admin/users/" + user.id, "PATCH", { role: e.target.value }, "Role updated")
                    }
                  >
                    <Options values={roles} />
                  </select>
                </div>
              ))
            : audit.data?.items.map((item) => (
                <div key={item.id} className="admin-row">
                  <div>
                    <strong>{item.action}</strong>
                    <small>
                      {item.actor.name} · {formatTime(item.createdAt)}
                      {item.ticketId && (
                        <>
                          {" "}
                          · <Link to={"/tickets/" + item.ticketId}>Ticket {item.ticketId}</Link>
                        </>
                      )}
                    </small>
                    <details>
                      <summary>Change details</summary>
                      <pre>{JSON.stringify(item.detail, null, 2)}</pre>
                    </details>
                  </div>
                </div>
              ))}
          {!query.data?.items.length && <Empty title="No entries on this page" />}
        </section>
      )}
      {(page > 1 || query.data?.hasMore) && (
        <div className="pagination">
          <IconButton label="Previous page" onClick={() => setPage(page - 1)} disabled={page === 1}>
            <ChevronLeft size={17} />
          </IconButton>
          Page {page}
          <IconButton label="Next page" onClick={() => setPage(page + 1)} disabled={!query.data?.hasMore}>
            <ChevronRight size={17} />
          </IconButton>
        </div>
      )}
    </main>
  );
}
