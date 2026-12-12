import { TicketOptions } from "./ticket-options";
import { useInfiniteQuery } from "@tanstack/react-query";
import { lazy, Suspense, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Bell, BellOff, ExternalLink, FileText, Link2, Paperclip, Pencil, Plus, Trash2 } from "lucide-react";

import { ticketInput, ticketPatch, types } from "../shared/model";
import {
  canEditTickets,
  optionalId,
  ticketUpdate,
  api,
  dateOnly,
  formatTime,
  ref,
  useAction,
  useApi,
  type Detail,
  type Project,
  type TicketRef,
  type User,
} from "./api";
import { Avatar, Empty, ErrorText, IconButton, Loading, Modal, Options, StatusIcon, TypeIcon } from "./ui";

const Markdown = lazy(() => import("./markdown"));
function TicketMarkdown({ children }: { children: string }) {
  return (
    <Suspense fallback={<span className="muted">Loading Markdown…</span>}>
      <Markdown>{children}</Markdown>
    </Suspense>
  );
}
function Description({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [preview, setPreview] = useState(false);
  return (
    <div className="description-editor">
      <div className="between">
        <strong>Description</strong>
        <button className="text-button" type="button" onClick={() => setPreview(!preview)}>
          {preview ? "Write Markdown" : "Preview Markdown"}
        </button>
      </div>
      {preview ? (
        <div className="markdown preview">
          <TicketMarkdown>{value || "*No description yet.*"}</TicketMarkdown>
        </div>
      ) : (
        <textarea
          aria-label="Description"
          placeholder="Write a description in Markdown…"
          rows={4}
          maxLength={40000}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}
export type TicketDefaults = {
  status: string;
  priority?: string;
  assigneeId?: number | null;
  sprintId?: number | null;
};
export function TicketForm({
  project,
  defaults,
  close,
}: {
  project: Project;
  defaults: TicketDefaults;
  close: () => void;
}) {
  const [description, setDescription] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const action = useAction();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const parsed = ticketInput.safeParse({
      ...Object.fromEntries(data),
      description,
      assigneeId: optionalId(data.get("assigneeId")),
      sprintId: optionalId(data.get("sprintId")),
      dueDate: data.get("dueDate") || null,
      estimate: data.get("estimate") === "" ? null : Number(data.get("estimate")),
      labelIds: data.getAll("labelIds").map(Number),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    setError("");
    setBusy(true);
    if (await action("/projects/" + project.id + "/tickets", "POST", parsed.data, "Ticket created")) close();
    else setBusy(false);
  }
  return (
    <Modal title="New ticket" close={close}>
      <form className="form-stack dialog-content" onSubmit={submit}>
        <div className="muted">{project.name}</div>
        <label>
          Title
          <input name="title" autoFocus required maxLength={200} placeholder="What needs to be done?" />
        </label>
        <Description value={description} onChange={setDescription} />
        <div className="fields">
          <label>
            Status
            <select name="status" defaultValue={defaults.status}>
              <TicketOptions project={project} field="status" />
            </select>
          </label>
          <label>
            Type
            <select name="type">
              <Options values={["Task", "Bug", "Feature", "Improvement"]} />
            </select>
          </label>
          <label>
            Priority
            <select name="priority" defaultValue={defaults.priority ?? "Medium"}>
              <TicketOptions project={project} field="priority" />
            </select>
          </label>
          <label>
            Assignee
            <select name="assigneeId" defaultValue={defaults.assigneeId ?? ""}>
              <TicketOptions project={project} field="assigneeId" empty="Unassigned" />
            </select>
          </label>
          <label>
            Due date
            <input name="dueDate" type="date" />
          </label>
          <label>
            Story points
            <input name="estimate" type="number" min={0} max={100} />
          </label>
          <label>
            Sprint
            <select name="sprintId" defaultValue={defaults.sprintId ?? ""}>
              <TicketOptions project={project} field="sprintId" empty="No sprint" />
            </select>
          </label>
        </div>
        {!!project.labels.length && (
          <fieldset>
            <legend>Labels</legend>
            <div className="check-list">
              {project.labels.map((label) => (
                <label key={label.id}>
                  <input type="checkbox" name="labelIds" value={label.id} />
                  {label.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {error && <ErrorText error={new Error(error)} />}
        <div className="form-actions">
          <button type="button" className="button" onClick={close}>
            Cancel
          </button>
          <button className="button primary" disabled={busy}>
            Create ticket
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function TicketDetail({
  id,
  user,
  projects,
  side = false,
}: {
  id: number;
  user: User;
  projects: Project[];
  side?: boolean;
}) {
  const query = useApi<Detail>("/tickets/" + id, Number.isSafeInteger(id) && id > 0),
    ticket = query.data;
  if (!Number.isSafeInteger(id) || id <= 0) return <Empty title="Ticket not found" />;
  if (query.isPending) return <Loading />;
  if (query.error || !ticket) return <ErrorText error={query.error} />;
  const project = projects.find((project) => project.id === ticket.project.id);
  if (!project) return <Empty title="Project not found" />;
  return <TicketContent key={ticket.id} ticket={ticket} project={project} user={user} side={side} />;
}
function TicketContent({
  ticket,
  project,
  user,
  side,
}: {
  ticket: Detail;
  project: Project;
  user: User;
  side: boolean;
}) {
  const action = useAction(),
    path = "/tickets/" + ticket.id,
    editable = canEditTickets(user, project);
  const [desc, setDesc] = useState<string | null>(null),
    [title, setTitle] = useState<string | null>(null);
  const [validation, setValidation] = useState("");
  const titleVersion = useRef(ticket.updatedAt),
    descriptionVersion = useRef(ticket.updatedAt);
  const patch = async (fields: Record<string, unknown>, expectedUpdatedAt = ticket.updatedAt) => {
    const validated = ticketPatch.safeParse(fields);
    if (!validated.success) {
      setValidation(validated.error.issues[0].message);
      return false;
    }
    setValidation("");
    return action(path, "PATCH", ticketUpdate({ updatedAt: expectedUpdatedAt }, validated.data));
  };
  return (
    <article className="ticket-detail">
      <div className="between detail-ref">
        <span>
          <TypeIcon type={ticket.type} /> {ref(ticket)}
        </span>
        <span className="inline">
          {editable && (
            <IconButton
              label={ticket.watches.length ? "Unfollow ticket" : "Follow ticket"}
              onClick={() =>
                void action(
                  path + "/watch",
                  "PUT",
                  { enabled: !ticket.watches.length },
                  ticket.watches.length ? "Unfollowed ticket" : "Following ticket",
                )
              }
            >
              {ticket.watches.length ? <BellOff size={17} /> : <Bell size={17} />}
            </IconButton>
          )}
          {side ? (
            <Link className="icon-button" title="Open full page" aria-label="Open full page" to={path}>
              <ExternalLink size={17} />
            </Link>
          ) : (
            <Link className="button" to={"/projects/" + project.id + "/board"}>
              Open board
            </Link>
          )}
        </span>
      </div>
      {validation && <p role="alert">{validation}</p>}
      {title !== null ? (
        <form
          className="inline"
          onSubmit={async (event) => {
            event.preventDefault();
            if (await patch({ title }, titleVersion.current)) setTitle(null);
          }}
        >
          <input
            autoFocus
            aria-label="Title"
            required
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button className="button primary">Save</button>
          <button className="button" type="button" onClick={() => setTitle(null)}>
            Cancel
          </button>
        </form>
      ) : (
        <div className="inline">
          <h1>{ticket.title}</h1>
          {editable && (
            <IconButton
              label="Edit title"
              onClick={() => {
                titleVersion.current = ticket.updatedAt;
                setTitle(ticket.title);
              }}
            >
              <Pencil size={15} />
            </IconButton>
          )}
        </div>
      )}
      <div className="detail-grid">
        <section>
          {desc === null ? (
            <>
              <div className="between">
                <h2>Description</h2>
                {editable && (
                  <IconButton
                    label="Edit description"
                    onClick={() => {
                      descriptionVersion.current = ticket.updatedAt;
                      setDesc(ticket.description);
                    }}
                  >
                    <Pencil size={15} />
                  </IconButton>
                )}
              </div>
              <div className="markdown">
                <TicketMarkdown>{ticket.description || "*No description yet.*"}</TicketMarkdown>
              </div>
            </>
          ) : (
            <>
              <Description value={desc} onChange={setDesc} />
              <div className="form-actions">
                <button className="button" onClick={() => setDesc(null)}>
                  Cancel
                </button>
                <button
                  className="button primary"
                  onClick={async () => {
                    if (await patch({ description: desc }, descriptionVersion.current)) setDesc(null);
                  }}
                >
                  Save description
                </button>
              </div>
            </>
          )}
          <TicketRelations {...{ ticket, project, editable, patch }} />
          <TicketAttachments ticket={ticket} editable={editable} />
          <TicketUpdates {...{ ticket, user, editable }} />
        </section>
        <TicketProperties {...{ ticket, project, editable, patch }} />
      </div>
    </article>
  );
}
function RelatedRow({
  label,
  ticket,
  project,
  remove,
}: {
  label: string;
  ticket: TicketRef;
  project: Project;
  remove?: () => void;
}) {
  return (
    <div className="related-row">
      <small>{label}</small>
      <Link to={"/tickets/" + ticket.id}>
        {project.key}-{ticket.number} · {ticket.title}
      </Link>
      {remove && (
        <IconButton label="Remove link" onClick={remove}>
          <Trash2 size={15} />
        </IconButton>
      )}
    </div>
  );
}
function useCandidates(project: Project, ticket: Detail, search: string, enabled = true) {
  const path =
    "/projects/" +
    project.id +
    "/ticket-candidates?exclude=" +
    ticket.id +
    "&q=" +
    encodeURIComponent(search.trim());
  const query = useInfiniteQuery({
    queryKey: [path],
    enabled,
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api<{ items: TicketRef[]; nextCursor: number | null }>(path + "&after=" + pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  return {
    rows: query.data?.pages.flatMap((page) => page.items) ?? [],
    controls: (
      <>
        {query.error && <ErrorText error={query.error} />}
        {query.hasNextPage && (
          <button
            type="button"
            className="button"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            More matching tickets
          </button>
        )}
      </>
    ),
  };
}
function RelatedPicker({
  project,
  ticket,
  onSave,
}: {
  project: Project;
  ticket: Detail;
  onSave: (id: number, kind: string) => void;
}) {
  const [search, setSearch] = useState(""),
    candidates = useCandidates(project, ticket, search);
  return (
    <form
      className="related-picker"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        onSave(Number(data.get("ticket")), String(data.get("kind")));
      }}
    >
      <input
        aria-label="Find ticket to link"
        maxLength={100}
        placeholder="Find by title or ID"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <select aria-label="Link kind" name="kind">
        <Options values={["relates to", "blocks", "blocked by"]} />
      </select>
      <select aria-label="Linked ticket" name="ticket" required defaultValue="">
        <option value="">Select ticket</option>
        {candidates.rows.map((row) => (
          <option key={row.id} value={row.id}>
            {project.key}-{row.number} · {row.title}
          </option>
        ))}
      </select>
      {candidates.controls}
      <button className="button primary">Link</button>
    </form>
  );
}
function ParentPicker({
  project,
  ticket,
  onSave,
}: {
  project: Project;
  ticket: Detail;
  onSave: (id: number | null) => void;
}) {
  const [open, setOpen] = useState(false),
    [search, setSearch] = useState("");
  const candidates = useCandidates(project, ticket, search, open);
  if (!open)
    return (
      <button className="text-button" onClick={() => setOpen(true)}>
        {ticket.parent ? "Change parent" : "Set parent ticket"}
      </button>
    );
  return (
    <div className="related-picker">
      <input
        aria-label="Find parent"
        maxLength={100}
        placeholder="Find by title or ID"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <select
        aria-label="Parent ticket"
        value={ticket.parentId ?? ""}
        onChange={(e) => onSave(optionalId(e.target.value))}
      >
        <option value="">No parent</option>
        {ticket.parent && !candidates.rows.some((c) => c.id === ticket.parentId) && (
          <option value={ticket.parent.id}>{ticket.parent.title}</option>
        )}
        {candidates.rows.map((row) => (
          <option key={row.id} value={row.id}>
            {row.title}
          </option>
        ))}
      </select>
      {candidates.controls}
      <button className="button" onClick={() => setOpen(false)}>
        Close
      </button>
    </div>
  );
}
function Comments({ ticket, editable, user }: { ticket: Detail; editable: boolean; user: User }) {
  const [text, setText] = useState(""),
    [edit, setEdit] = useState<{ id: number; body: string } | null>(null),
    [pending, setPending] = useState(false);
  const action = useAction(),
    path = "/tickets/" + ticket.id + "/comments";
  return (
    <div className="comment-list">
      {!ticket.comments.length && <p className="muted">No comments yet.</p>}
      {ticket.comments.map((comment) => (
        <article className="comment" key={comment.id}>
          <div className="between">
            <span className="inline">
              <Avatar user={comment.author} />
              <strong>{comment.author.name}</strong>
              <small>{formatTime(comment.createdAt)}</small>
            </span>
            {editable && (comment.author.id === user.id || user.role === "Admin") && (
              <span className="inline">
                <IconButton label="Edit comment" onClick={() => setEdit({ id: comment.id, body: comment.body })}>
                  <Pencil size={14} />
                </IconButton>
                <IconButton
                  label="Delete comment"
                  onClick={() => {
                    if (window.confirm("Delete this comment?"))
                      void action(path + "/" + comment.id, "DELETE", undefined, "Comment deleted");
                  }}
                >
                  <Trash2 size={14} />
                </IconButton>
              </span>
            )}
          </div>
          {edit?.id === comment.id ? (
            <form
              className="form-stack"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await action(path + "/" + comment.id, "PATCH", { body: edit.body }, "Comment updated"))
                  setEdit(null);
              }}
            >
              <textarea
                aria-label="Edit comment"
                required
                maxLength={12000}
                value={edit.body}
                onChange={(e) => setEdit({ ...edit, body: e.target.value })}
              />
              <div className="form-actions">
                <button type="button" className="button" onClick={() => setEdit(null)}>
                  Cancel
                </button>
                <button className="button primary">Save comment</button>
              </div>
            </form>
          ) : (
            <div className="markdown">
              <TicketMarkdown>{comment.body}</TicketMarkdown>
            </div>
          )}
        </article>
      ))}
      {editable && (
        <form
          className="form-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setPending(true);
            if (await action(path, "POST", { body: text }, "Comment posted")) setText("");
            setPending(false);
          }}
        >
          <textarea
            aria-label="Comment"
            placeholder="Write a comment…"
            required
            maxLength={12000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="between">
            <small className="muted">Mention someone with @name@example.com</small>
            <button className="button primary" disabled={pending || !text.trim()}>
              <Plus size={15} /> Comment
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

type TicketSection = { ticket: Detail; editable: boolean };
type TicketEditor = TicketSection & {
  project: Project;
  patch: (fields: Record<string, unknown>) => Promise<boolean>;
};

function TicketProperties({ ticket, project, editable, patch }: TicketEditor) {
  const [savingLabels, setSavingLabels] = useState(false);
  return (
    <aside className="properties">
      <h2>Properties</h2>
      <fieldset disabled={!editable}>
        <label>
          <span>
            <StatusIcon status={ticket.status} /> Status
          </span>
          <select
            aria-label="Status"
            value={ticket.status}
            onChange={(e) => void patch({ status: e.target.value })}
          >
            <TicketOptions project={project} field="status" />
          </select>
        </label>
        <label>
          Type
          <select value={ticket.type} onChange={(e) => void patch({ type: e.target.value })}>
            <Options values={types} />
          </select>
        </label>
        <label>
          Priority
          <select value={ticket.priority} onChange={(e) => void patch({ priority: e.target.value })}>
            <TicketOptions project={project} field="priority" />
          </select>
        </label>
        <label>
          Assignee
          <select
            value={ticket.assigneeId ?? ""}
            onChange={(e) => void patch({ assigneeId: optionalId(e.target.value) })}
          >
            <TicketOptions project={project} field="assigneeId" empty="Unassigned" />
          </select>
        </label>
        <label>
          Reporter
          <span className="inline">
            <Avatar user={ticket.reporter} /> {ticket.reporter.name}
          </span>
        </label>
        <label>
          Due date
          <input
            key={ticket.dueDate ?? "undated"}
            type="date"
            defaultValue={dateOnly(ticket.dueDate)}
            onBlur={(e) => {
              if (e.target.value !== dateOnly(ticket.dueDate)) void patch({ dueDate: e.target.value || null });
            }}
          />
        </label>
        <label>
          Story points
          <input
            key={ticket.estimate ?? "unestimated"}
            type="number"
            min={0}
            max={100}
            defaultValue={ticket.estimate ?? ""}
            onBlur={(e) => {
              const estimate = e.target.value === "" ? null : Number(e.target.value);
              if (e.target.validity.valid && estimate !== ticket.estimate) void patch({ estimate });
            }}
          />
        </label>
        <label>
          Sprint
          <select
            value={ticket.sprintId ?? ""}
            onChange={(e) => void patch({ sprintId: optionalId(e.target.value) })}
          >
            <TicketOptions project={project} field="sprintId" empty="No sprint" />
          </select>
        </label>
        <div className="details-labels">
          <strong>Labels</strong>
          {project.labels.map((label) => (
            <label key={label.id}>
              <input
                type="checkbox"
                checked={ticket.labels.some((item) => item.id === label.id)}
                disabled={savingLabels}
                aria-busy={savingLabels}
                onChange={async (e) => {
                  setSavingLabels(true);
                  try {
                    await patch({
                      labelIds: e.target.checked
                        ? [...ticket.labels.map((item) => item.id), label.id]
                        : ticket.labels.filter((item) => item.id !== label.id).map((item) => item.id),
                    });
                  } finally {
                    setSavingLabels(false);
                  }
                }}
              />
              {label.name}
            </label>
          ))}
        </div>
      </fieldset>
    </aside>
  );
}

function TicketRelations({ ticket, project, editable, patch }: TicketEditor) {
  const [linkOpen, setLinkOpen] = useState(false);
  const action = useAction(),
    path = "/tickets/" + ticket.id;
  return (
    <div className="detail-section">
      <div className="between">
        <h2>Related tickets</h2>
        {editable && (
          <button className="button" onClick={() => setLinkOpen(!linkOpen)}>
            <Link2 size={15} /> Link ticket
          </button>
        )}
      </div>
      {linkOpen && (
        <RelatedPicker
          project={project}
          ticket={ticket}
          onSave={async (targetId, kind) => {
            if (await action(path + "/links", "POST", { targetId, kind }, "Linked ticket")) setLinkOpen(false);
          }}
        />
      )}
      {ticket.parent && <RelatedRow label="Parent" project={project} ticket={ticket.parent} />}
      {ticket.subtasks.map((child) => (
        <RelatedRow key={child.id} label="Subtask" project={project} ticket={child} />
      ))}
      {ticket.outgoing.map((link) => (
        <RelatedRow
          key={"out" + link.targetId + link.kind}
          label={link.kind}
          project={project}
          ticket={link.target}
          remove={editable ? () => void action(path + "/links", "DELETE", link) : undefined}
        />
      ))}
      {ticket.incoming.map((link) => (
        <RelatedRow
          key={"in" + link.sourceId + link.kind}
          label={link.kind === "blocks" ? "blocked by" : link.kind}
          project={project}
          ticket={link.source}
          remove={editable ? () => void action(path + "/links", "DELETE", link) : undefined}
        />
      ))}
      {editable && (
        <ParentPicker project={project} ticket={ticket} onSave={(id) => void patch({ parentId: id })} />
      )}
      {!editable &&
        !ticket.parent &&
        !ticket.subtasks.length &&
        !ticket.incoming.length &&
        !ticket.outgoing.length && <p className="muted">No related tickets.</p>}
    </div>
  );
}

function TicketAttachments({ ticket, editable }: TicketSection) {
  const action = useAction(),
    path = "/tickets/" + ticket.id;
  return (
    <div className="detail-section">
      <h2>Attachments</h2>
      {ticket.attachments.map((file) => (
        <div key={file.id} className="between">
          <a className="attachment" href={"/api/attachments/" + file.id}>
            <FileText size={17} />
            {file.name}
            <small>{Math.ceil(file.size / 1024)} KB</small>
          </a>
          {editable && (
            <IconButton
              label={"Remove " + file.name}
              onClick={() => void action("/attachments/" + file.id, "DELETE", undefined, "Attachment removed")}
            >
              <Trash2 size={16} />
            </IconButton>
          )}
        </div>
      ))}
      {!ticket.attachments.length && <p className="muted">No attachments yet.</p>}
      {editable && (
        <label className="button file-label">
          <Paperclip size={16} /> Attach file{" "}
          <input
            type="file"
            aria-label="Attach a PNG, JPEG or PDF file"
            accept="image/png,image/jpeg,application/pdf"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) {
                const data = new FormData();
                data.set("file", file);
                await action(path + "/attachments", "POST", data, "File attached");
              }
            }}
          />
        </label>
      )}
    </div>
  );
}

function TicketUpdates({ ticket, user, editable }: TicketSection & { user: User }) {
  const [tab, setTab] = useState("Comments");
  return (
    <div className="detail-section">
      <div className="tabs" aria-label="Ticket updates">
        {["Comments", "Activity"].map((item) => (
          <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>
            {item}
          </button>
        ))}
      </div>
      {tab === "Comments" ? (
        <Comments ticket={ticket} editable={editable} user={user} />
      ) : (
        <div className="activity-list">
          {ticket.activity.map((item) => (
            <div key={item.id}>
              <Avatar user={item.actor} />
              <div>
                <strong>{item.actor.name}</strong> · {item.action}
                <small>{formatTime(item.createdAt)}</small>
                {item.detail !== null && (
                  <details>
                    <summary>Change details</summary>
                    <pre>{JSON.stringify(item.detail, null, 2)}</pre>
                  </details>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
