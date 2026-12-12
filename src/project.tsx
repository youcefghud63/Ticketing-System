import { TicketOptions } from "./ticket-options";
import { isOverdue } from "../shared/due";
import { useContext, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  GripVertical,
  List,
  MessageSquare,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import { priorities, statuses, types, type Filters } from "../shared/model";
import {
  errorMessage,
  canEditTickets,
  optionalId,
  ticketUpdate,
  api,
  formatDate,
  ref,
  ToastContext,
  useAction,
  useApi,
  type Project,
  type SavedView,
  type Ticket,
  type TicketPage,
  type User,
} from "./api";
import {
  Avatar,
  Empty,
  ErrorText,
  IconButton,
  Loading,
  Modal,
  Options,
  PriorityIcon,
  StatusIcon,
  TypeIcon,
} from "./ui";
import { TicketDetail, type TicketDefaults } from "./ticket";
import { Sprints } from "./views";

type OpenTicket = (id: number) => void;
function useProjectTickets(project: Project, view: string) {
  const [params, setParams] = useSearchParams();
  const [filters, setFilters] = useState<Filters>({});
  const [selectedView, setSelectedView] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const sprint = project.sprints.find((item) => item.id === Number(params.get("sprint")))?.id ?? null;
  const activeFilters = {
    ...filters,
    ...(view === "backlog" ? { status: "Backlog" } : view === "sprints" && sprint ? { sprintId: sprint } : {}),
  };
  const queryString = new URLSearchParams(
    Object.entries(activeFilters)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, String(value)]),
  );
  queryString.set("page", String(page));
  const base = "/projects/" + project.id,
    queryPath = base + "/tickets?" + queryString;
  const result = useApi<TicketPage>(queryPath, view !== "sprints" || sprint !== null);
  const views = useApi<SavedView[]>(base + "/views");
  const tickets = result.data?.tickets ?? [],
    ticketId = Number(params.get("ticket"));
  useEffect(() => {
    if (!result.data) return;
    const lastPage = Math.max(1, Math.ceil(result.data.total / 50));
    if (page > lastPage) setPage(lastPage);
    const visible = new Set(result.data.tickets.map((ticket) => ticket.id));
    setSelected((ids) => (ids.some((id) => !visible.has(id)) ? ids.filter((id) => visible.has(id)) : ids));
  }, [result.data, page]);
  function open(id: number) {
    setParams(
      (previous) => {
        previous.set("ticket", String(id));
        return previous;
      },
      { replace: true },
    );
  }
  function changeFilters(next: Filters) {
    setFilters(next);
    setPage(1);
    setSelected([]);
  }
  return {
    filters,
    selectedView,
    setSelectedView,
    page,
    setPage,
    selected,
    setSelected,
    sprint,
    activeFilters,
    base,
    queryPath,
    result,
    views,
    tickets,
    ticketId,
    open,
    changeFilters,
    setParams,
  };
}

function useTicketMoves(queryPath: string, base: string, tickets: Ticket[], filterStatus?: string) {
  const cache = useQueryClient(),
    toast = useContext(ToastContext),
    action = useAction();
  async function optimistic(update: (rows: Ticket[]) => Ticket[]) {
    const key = [queryPath];
    await cache.cancelQueries({ queryKey: key });
    const before = cache.getQueryData<TicketPage>(key);
    cache.setQueryData<TicketPage>(key, (current) =>
      current ? { ...current, tickets: update(current.tickets) } : current,
    );
    return () => cache.setQueryData(key, before);
  }
  async function move(ticketId: number, status: string) {
    const ticket = tickets.find((item) => item.id === ticketId);
    if (!ticket || ticket.status === status) return;
    const rollback = await optimistic((rows) =>
      rows.flatMap((row) => {
        if (row.id !== ticketId) return [row];
        return !filterStatus || filterStatus === status ? [{ ...row, status }] : [];
      }),
    );
    try {
      await api("/tickets/" + ticketId, "PATCH", ticketUpdate(ticket, { status }));
      toast("Moved to " + status);
    } catch (error) {
      rollback();
      toast(errorMessage(error), true);
    } finally {
      void cache.invalidateQueries();
    }
  }
  async function reorder(ids: number[]) {
    const rollback = await optimistic(() => ids.map((id) => tickets.find((ticket) => ticket.id === id)!));
    if (!(await action(base + "/reorder", "POST", { ids }, "Backlog order updated"))) rollback();
  }
  return { move, reorder };
}

export function ProjectView({
  project,
  user,
  view,
  onCreate,
}: {
  project: Project;
  user: User;
  view: string;
  onCreate: (defaults: TicketDefaults) => void;
}) {
  const {
    filters,
    selectedView,
    setSelectedView,
    page,
    setPage,
    selected,
    setSelected,
    sprint,
    activeFilters,
    base,
    queryPath,
    result,
    views,
    tickets,
    ticketId,
    open,
    changeFilters,
    setParams,
  } = useProjectTickets(project, view);
  const [visible, setVisible] = useState(false),
    [lane, setLane] = useState("None"),
    [saveOpen, setSaveOpen] = useState(false);
  const editable = canEditTickets(user, project);
  function goToPage(next: number) {
    setPage(next);
    setSelected([]);
  }
  const { move, reorder } = useTicketMoves(queryPath, base, tickets, activeFilters.status);
  return (
    <main className="project-page">
      <ProjectHeader project={project} base={base} view={view} reset={() => goToPage(1)} />
      {view === "sprints" && (
        <Sprints
          project={project}
          user={user}
          sprint={sprint}
          select={(id) => {
            setParams((previous) => {
              if (id) previous.set("sprint", String(id));
              else previous.delete("sprint");
              return previous;
            });
            setPage(1);
            setSelected([]);
          }}
        />
      )}
      {(view !== "sprints" || sprint !== null) && (
        <>
          <div className="view-toolbar">
            <div className="inline">
              <button
                className={"button " + (visible ? "pressed" : "")}
                onClick={() => setVisible(!visible)}
                aria-expanded={visible}
              >
                <SlidersHorizontal size={16} /> Filter{" "}
                {Object.keys(filters).length > 0 && <span className="count">{Object.keys(filters).length}</span>}
              </button>
              <select
                aria-label="Saved views"
                value={selectedView}
                onChange={(event) => {
                  const value = event.target.value;
                  setSelectedView(value);
                  changeFilters(views.data?.find((item) => String(item.id) === value)?.filters ?? {});
                }}
              >
                <option value="">All tickets</option>
                {views.data?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
              {visible && (
                <button className="text-button" onClick={() => setSaveOpen(true)}>
                  Save view
                </button>
              )}
            </div>
            <div className="inline">
              <span className="ticket-total">{result.data?.total ?? 0} tickets</span>
              {view === "board" && (
                <select aria-label="Group board by" value={lane} onChange={(e) => setLane(e.target.value)}>
                  <option value="None">Group: status</option>
                  <option value="Assignee">Swimlanes: assignee</option>
                  <option value="Priority">Swimlanes: priority</option>
                </select>
              )}
            </div>
          </div>
          {visible && (
            <FiltersBar
              project={project}
              filters={filters}
              change={(next) => {
                setSelectedView("");
                changeFilters(next);
              }}
              hideStatus={view === "backlog"}
              hideSprint={view === "sprints"}
            />
          )}
          {result.isPending ? (
            <Loading />
          ) : result.error ? (
            <ErrorText error={result.error} />
          ) : view === "board" ? (
            <Board
              tickets={tickets}
              lane={lane}
              open={open}
              onCreate={project.archived ? undefined : onCreate}
              editable={editable}
              move={move}
            />
          ) : tickets.length === 0 ? (
            <Empty title="No tickets in this view">
              {!project.archived && (
                <button
                  className="button"
                  onClick={() => onCreate({ status: "Backlog", sprintId: view === "sprints" ? sprint : null })}
                >
                  <Plus size={16} /> New ticket
                </button>
              )}
            </Empty>
          ) : (
            <>
              {editable && selected.length > 0 && (
                <Bulk project={project} ids={selected} finish={() => setSelected([])} />
              )}
              <TicketTable
                key={view}
                tickets={tickets}
                open={open}
                editable={editable}
                project={project}
                selected={selected}
                setSelected={setSelected}
                reorder={view === "backlog" && editable && Object.keys(filters).length === 0 ? reorder : undefined}
              />
            </>
          )}
          <TicketPagination page={page} total={result.data?.total ?? 0} goToPage={goToPage} />
        </>
      )}
      {ticketId > 0 && (
        <Modal
          title="Ticket details"
          side
          close={() =>
            setParams(
              (previous) => {
                previous.delete("ticket");
                return previous;
              },
              { replace: true },
            )
          }
        >
          <TicketDetail key={ticketId} id={ticketId} user={user} projects={[project]} side />
        </Modal>
      )}
      {saveOpen && (
        <SaveViewDialog
          base={base}
          filters={filters}
          selectedView={selectedView}
          close={() => setSaveOpen(false)}
          onDelete={() => {
            setSelectedView("");
            changeFilters({});
          }}
        />
      )}
    </main>
  );
}
function ProjectHeader({
  project,
  base,
  view,
  reset,
}: {
  project: Project;
  base: string;
  view: string;
  reset: () => void;
}) {
  return (
    <>
      {" "}
      <header className="project-header">
        <div className="project-orbit" aria-hidden="true">
          <span />
          <span />
          <span />
          <i />
        </div>
        <div className="project-title">
          <span className="large-project-symbol" style={{ background: project.color }}>
            <Columns3 size={23} />
          </span>
          <div>
            <div className="inline">
              <h1>{project.name}</h1>
              {project.archived && <span className="tag">Archived</span>}
            </div>
            <p>{project.description}</p>
          </div>
        </div>
        <a className="button export" aria-label="Export CSV" href={"/api" + base + "/export"}>
          <Download size={16} /> <span>Export CSV</span>
        </a>
      </header>
      <div className="project-tabs tabs">
        <Link className={view === "board" ? "active" : ""} to={base + "/board"} onClick={reset}>
          <Columns3 size={16} /> Board
        </Link>
        <Link className={view === "list" ? "active" : ""} to={base + "/list"} onClick={reset}>
          <List size={16} /> List
        </Link>
        {["backlog", "sprints"].includes(view) && (
          <span className="active">{view === "backlog" ? "Backlog" : "Sprints"}</span>
        )}
      </div>
    </>
  );
}

function TicketPagination({
  page,
  total,
  goToPage,
}: {
  page: number;
  total: number;
  goToPage: (page: number) => void;
}) {
  if (total <= 50) return null;
  return (
    <div className="pagination">
      <IconButton
        label="Previous page"
        disabled={page === 1}
        onClick={() => {
          goToPage(page - 1);
        }}
      >
        <ChevronLeft size={17} />
      </IconButton>
      <span>
        Page {page} of {Math.ceil(total / 50)}
      </span>
      <IconButton
        label="Next page"
        disabled={page * 50 >= total}
        onClick={() => {
          goToPage(page + 1);
        }}
      >
        <ChevronRight size={17} />
      </IconButton>
    </div>
  );
}

function SaveViewDialog({
  base,
  filters,
  selectedView,
  close,
  onDelete,
}: {
  base: string;
  filters: Filters;
  selectedView: string;
  close: () => void;
  onDelete: () => void;
}) {
  const action = useAction();
  return (
    <Modal title="Save filter view" close={() => close()}>
      <form
        className="dialog-content form-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const name = new FormData(e.currentTarget).get("name");
          if (await action(base + "/views", "POST", { name, filters }, "View saved")) close();
        }}
      >
        <label>
          View name
          <input name="name" autoFocus required maxLength={80} />
        </label>
        <div className="form-actions">
          {selectedView && (
            <button
              type="button"
              className="button danger"
              onClick={async () => {
                if (await action("/views/" + selectedView, "DELETE", undefined, "View deleted")) {
                  onDelete();
                  close();
                }
              }}
            >
              Delete selected view
            </button>
          )}
          <button className="button primary">Save view</button>
        </div>
      </form>
    </Modal>
  );
}

function FiltersBar({
  project,
  filters,
  change,
  hideStatus,
  hideSprint,
}: {
  project: Project;
  filters: Filters;
  change: (filters: Filters) => void;
  hideStatus: boolean;
  hideSprint: boolean;
}) {
  function select(key: keyof Filters, value: string, numeric = false) {
    const next = { ...filters };
    if (!value) delete next[key];
    else Object.assign(next, { [key]: numeric ? Number(value) : value });
    change(next);
  }
  return (
    <div className="filters-bar">
      {!hideStatus && (
        <label>
          Status
          <select value={filters.status ?? ""} onChange={(e) => select("status", e.target.value)}>
            <TicketOptions project={project} field="status" empty="Any status" />
          </select>
        </label>
      )}
      <label>
        Priority
        <select value={filters.priority ?? ""} onChange={(e) => select("priority", e.target.value)}>
          <TicketOptions project={project} field="priority" empty="Any priority" />
        </select>
      </label>
      <label>
        Type
        <select value={filters.type ?? ""} onChange={(e) => select("type", e.target.value)}>
          <option value="">Any type</option>
          <Options values={types} />
        </select>
      </label>
      <label>
        Assignee
        <select value={filters.assigneeId ?? ""} onChange={(e) => select("assigneeId", e.target.value, true)}>
          <TicketOptions project={project} field="assigneeId" empty="Anyone" />
        </select>
      </label>
      <label>
        Label
        <select value={filters.labelId ?? ""} onChange={(e) => select("labelId", e.target.value, true)}>
          <TicketOptions project={project} field="labelId" empty="Any label" />
        </select>
      </label>
      <label>
        Due date
        <select value={filters.due ?? ""} onChange={(e) => select("due", e.target.value)}>
          <option value="">Any date</option>
          <option value="overdue">Overdue</option>
          <option value="upcoming">Next 7 days</option>
          <option value="none">No due date</option>
        </select>
      </label>
      {!hideSprint && (
        <label>
          Sprint
          <select value={filters.sprintId ?? ""} onChange={(e) => select("sprintId", e.target.value, true)}>
            <TicketOptions project={project} field="sprintId" empty="Any sprint" />
          </select>
        </label>
      )}
      <button className="text-button" onClick={() => change({})}>
        Clear filters
      </button>
    </div>
  );
}
const boardCoordinates: KeyboardCoordinateGetter = (event, { context, currentCoordinates }) => {
  const offset = event.code === "ArrowRight" ? 1 : event.code === "ArrowLeft" ? -1 : 0;
  const current = context.over?.data.current ?? context.active?.data.current;
  if (!offset || !current || !context.collisionRect) return;
  event.preventDefault();
  const next = statuses[statuses.findIndex((status) => status === current.status) + offset];
  const target = context.droppableRects.get(current.lane + ":" + next);
  if (!target) return;
  return {
    x:
      currentCoordinates.x +
      target.left +
      target.width / 2 -
      context.collisionRect.left -
      context.collisionRect.width / 2,
    y: currentCoordinates.y,
  };
};

function Board({
  tickets,
  lane,
  open,
  onCreate,
  editable,
  move,
}: {
  tickets: Ticket[];
  lane: string;
  open: OpenTicket;
  onCreate?: (defaults: TicketDefaults) => void;
  editable: boolean;
  move: (id: number, status: string) => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: boardCoordinates }),
  );
  const assignees = new Map(
    tickets.map((ticket) => [String(ticket.assignee?.id ?? "unassigned"), ticket.assignee?.name ?? "Unassigned"]),
  );
  const lanes =
    lane === "None"
      ? [""]
      : lane === "Priority"
        ? [...priorities].reverse()
        : [...assignees.keys()].sort((a, b) => assignees.get(a)!.localeCompare(assignees.get(b)!));
  function groupOf(ticket: Ticket) {
    return lane === "Priority" ? ticket.priority : String(ticket.assignee?.id ?? "unassigned");
  }
  function defaults(status: string, group: string): TicketDefaults {
    if (lane === "Priority") return { status, priority: group };
    if (lane === "Assignee") return { status, assigneeId: Number(group) || null };
    return { status };
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={(args) =>
        closestCenter({
          ...args,
          droppableContainers: args.droppableContainers.filter(
            (column) => column.data.current?.lane === args.active.data.current?.lane,
          ),
        })
      }
      onDragEnd={(event) => {
        const status = event.over?.data.current?.status;
        if (status) move(Number(event.active.id), status);
      }}
    >
      <div className="board-scroll">
        {(lanes.length ? lanes : [""]).map((group) => (
          <section key={group} className="board-lane">
            {group && <h2>{lane === "Assignee" ? assignees.get(group) : group}</h2>}
            <div className="board">
              {statuses.map((status) => (
                <Column
                  key={status}
                  lane={group}
                  status={status}
                  tickets={tickets.filter(
                    (ticket) => ticket.status === status && (!group || group === groupOf(ticket)),
                  )}
                  open={open}
                  editable={editable}
                  onCreate={onCreate ? (status) => onCreate(defaults(status, group)) : undefined}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </DndContext>
  );
}
function Column({
  status,
  lane,
  tickets,
  open,
  onCreate,
  editable,
}: {
  status: string;
  lane: string;
  tickets: Ticket[];
  open: OpenTicket;
  onCreate?: (status: string) => void;
  editable: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: lane + ":" + status,
    data: { status, lane },
    disabled: !editable,
  });
  return (
    <section
      className={"column " + (isOver ? "drop-target" : "")}
      ref={setNodeRef}
      aria-label={status + " column"}
    >
      <div className="column-heading">
        <StatusIcon status={status} />
        <h2>{status}</h2>
        <span className="count">{tickets.length}</span>
        {onCreate && (
          <IconButton label={"New " + status + " ticket"} onClick={() => onCreate(status)}>
            <Plus size={16} />
          </IconButton>
        )}
      </div>
      <div className="column-cards">
        {tickets.map((ticket) => (
          <Card key={ticket.id} ticket={ticket} open={open} editable={editable} lane={lane} />
        ))}
        {!tickets.length && (
          <div className="column-empty">
            {onCreate ? (
              <button className="text-button" onClick={() => onCreate(status)}>
                <Plus size={15} /> Add ticket
              </button>
            ) : (
              "No tickets"
            )}
          </div>
        )}
      </div>
    </section>
  );
}
function Card({
  ticket,
  open,
  editable,
  lane,
}: {
  ticket: Ticket;
  open: OpenTicket;
  editable: boolean;
  lane: string;
}) {
  const { setNodeRef, setActivatorNodeRef, listeners, attributes, transform, isDragging } = useDraggable({
    id: ticket.id,
    disabled: !editable,
    data: { lane, status: ticket.status },
  });
  return (
    <article
      ref={setNodeRef}
      className={"ticket-card " + (isDragging ? "dragging" : "")}
      style={{ transform: CSS.Translate.toString(transform) }}
    >
      <div className="card-meta">
        <TypeIcon type={ticket.type} />
        <span>{ref(ticket)}</span>
        {editable && (
          <button
            className="drag-handle"
            aria-label={"Move " + ref(ticket)}
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
          >
            <GripVertical size={15} />
          </button>
        )}
        <PriorityIcon priority={ticket.priority} />
      </div>
      <button data-ticket-focus className="card-title" onClick={() => open(ticket.id)}>
        {ticket.title}
      </button>
      <div className="card-labels">
        {ticket.labels.map((label) => (
          <span
            className="label-pill"
            style={{ "--label-color": label.color } as React.CSSProperties}
            key={label.id}
          >
            <i />
            {label.name}
          </span>
        ))}
      </div>
      <div className="card-bottom">
        <div className="inline">
          {ticket.dueDate && (
            <span className={"due " + (isOverdue(ticket.dueDate, ticket.status) ? "overdue" : "")}>
              <CalendarDays size={13} />
              {formatDate(ticket.dueDate)}
            </span>
          )}
          {ticket._count.comments > 0 && (
            <span className="comments-count" title={ticket._count.comments + " comments"}>
              <MessageSquare size={13} />
              {ticket._count.comments}
            </span>
          )}
        </div>
        <Avatar user={ticket.assignee} />
      </div>
    </article>
  );
}
function TicketTable({
  tickets,
  open,
  editable,
  project,
  selected,
  setSelected,
  reorder,
}: {
  tickets: Ticket[];
  open: OpenTicket;
  editable: boolean;
  project: Project;
  selected: number[];
  setSelected: (ids: number[]) => void;
  reorder?: (ids: number[]) => void;
}) {
  const rows = tickets,
    action = useAction();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const canDrag = !!reorder;
  function drag(event: DragEndEvent) {
    if (event.over && event.active.id !== event.over.id && canDrag)
      reorder?.(
        arrayMove(
          rows.map((row) => row.id),
          rows.findIndex((row) => row.id === event.active.id),
          rows.findIndex((row) => row.id === event.over?.id),
        ),
      );
  }
  const all = rows.length > 0 && rows.every((row) => selected.includes(row.id));
  const columns = ["ID", "Title", "Status", "Priority", "Assignee", "Due date"];
  return (
    <DndContext sensors={sensors} onDragEnd={drag} collisionDetection={closestCenter}>
      <SortableContext items={rows.map((row) => row.id)} strategy={verticalListSortingStrategy}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {editable && (
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select all visible tickets"
                      checked={all}
                      onChange={(e) => setSelected(e.target.checked ? rows.map((row) => row.id) : [])}
                    />
                  </th>
                )}
                {canDrag && (
                  <th>
                    <span className="sr-only">Reorder</span>
                  </th>
                )}
                {columns.map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((ticket) => (
                <TicketRow
                  key={ticket.id}
                  ticket={ticket}
                  open={open}
                  editable={editable}
                  project={project}
                  selected={selected.includes(ticket.id)}
                  toggle={(checked) =>
                    setSelected(checked ? [...selected, ticket.id] : selected.filter((id) => id !== ticket.id))
                  }
                  draggable={canDrag}
                  patch={(data) => void action("/tickets/" + ticket.id, "PATCH", ticketUpdate(ticket, data))}
                />
              ))}
            </tbody>
          </table>
        </div>
      </SortableContext>
    </DndContext>
  );
}
function TicketRow({
  ticket,
  open,
  editable,
  project,
  selected,
  toggle,
  draggable,
  patch,
}: {
  ticket: Ticket;
  open: OpenTicket;
  editable: boolean;
  project: Project;
  selected: boolean;
  toggle: (checked: boolean) => void;
  draggable: boolean;
  patch: (data: Record<string, unknown>) => void;
}) {
  const { setNodeRef, setActivatorNodeRef, transform, transition, attributes, listeners } = useSortable({
    id: ticket.id,
    disabled: !draggable,
  });
  return (
    <tr
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={selected ? "selected-row" : ""}
    >
      {editable && (
        <td>
          <input
            type="checkbox"
            aria-label={"Select " + ref(ticket)}
            checked={selected}
            onChange={(event) => toggle(event.target.checked)}
          />
        </td>
      )}
      {draggable && (
        <td>
          <button
            className="drag-handle"
            ref={setActivatorNodeRef}
            aria-label={"Reorder " + ref(ticket)}
            {...attributes}
            {...listeners}
          >
            <GripVertical size={16} />
          </button>
        </td>
      )}
      <td>
        <span className="inline muted">
          <TypeIcon type={ticket.type} />
          {ref(ticket)}
        </span>
      </td>
      <td>
        <button className="table-title" data-ticket-focus onClick={() => open(ticket.id)}>
          {ticket.title}
        </button>
      </td>
      <td>
        <span className="inline">
          <StatusIcon status={ticket.status} />
          {editable ? (
            <select
              aria-label={"Status for " + ref(ticket)}
              value={ticket.status}
              onChange={(e) => patch({ status: e.target.value })}
            >
              <TicketOptions project={project} field="status" />
            </select>
          ) : (
            ticket.status
          )}
        </span>
      </td>
      <td>
        <span className="inline">
          <PriorityIcon priority={ticket.priority} />
          {editable ? (
            <select
              aria-label={"Priority for " + ref(ticket)}
              value={ticket.priority}
              onChange={(e) => patch({ priority: e.target.value })}
            >
              <TicketOptions project={project} field="priority" />
            </select>
          ) : (
            ticket.priority
          )}
        </span>
      </td>
      <td>
        <span className="inline">
          <Avatar user={ticket.assignee} />
          {editable ? (
            <select
              aria-label={"Assignee for " + ref(ticket)}
              value={ticket.assigneeId ?? ""}
              onChange={(e) => patch({ assigneeId: optionalId(e.target.value) })}
            >
              <TicketOptions project={project} field="assigneeId" empty="Unassigned" />
            </select>
          ) : (
            (ticket.assignee?.name ?? "Unassigned")
          )}
        </span>
      </td>
      <td className={ticket.dueDate && isOverdue(ticket.dueDate, ticket.status) ? "overdue" : ""}>
        {ticket.dueDate ? formatDate(ticket.dueDate) : "—"}
      </td>
    </tr>
  );
}
function Bulk({ project, ids, finish }: { project: Project; ids: number[]; finish: () => void }) {
  const [mode, setMode] = useState("status"),
    action = useAction();
  return (
    <form
      className="bulk"
      onSubmit={async (e) => {
        e.preventDefault();
        const value = String(new FormData(e.currentTarget).get("value") ?? "");
        if (mode === "delete" && !window.confirm("Delete " + ids.length + " tickets permanently?")) return;
        const body =
          mode === "delete"
            ? { remove: true }
            : mode === "label"
              ? { labelId: Number(value) }
              : { patch: { [mode]: mode === "assigneeId" || mode === "sprintId" ? optionalId(value) : value } };
        if (await action("/projects/" + project.id + "/bulk", "POST", { ids, ...body }, "Tickets updated"))
          finish();
      }}
    >
      <strong>{ids.length} selected</strong>
      <select aria-label="Bulk action" value={mode} onChange={(e) => setMode(e.target.value)}>
        <option value="status">Change status</option>
        <option value="priority">Change priority</option>
        <option value="assigneeId">Assign</option>
        <option value="sprintId">Move to sprint</option>
        <option value="label">Add label</option>
        <option value="delete">Delete</option>
      </select>
      {mode !== "delete" && (
        <select key={mode} name="value" aria-label="Bulk action value" required={mode === "label"}>
          {mode === "status" ? (
            <TicketOptions project={project} field="status" />
          ) : mode === "priority" ? (
            <TicketOptions project={project} field="priority" />
          ) : mode === "assigneeId" ? (
            <>
              <TicketOptions project={project} field="assigneeId" empty="Unassigned" />
            </>
          ) : mode === "sprintId" ? (
            <>
              <TicketOptions project={project} field="sprintId" empty="No sprint" />
            </>
          ) : (
            <TicketOptions project={project} field="labelId" />
          )}
        </select>
      )}
      <button className={"button " + (mode === "delete" ? "danger" : "primary")}>Apply</button>
      <button type="button" className="text-button" onClick={finish}>
        Clear selection
      </button>
    </form>
  );
}
