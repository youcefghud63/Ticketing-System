import type { Project } from "./api";
import { priorities, statuses } from "../shared/model";
import { Options } from "./ui";

type Fields = "assigneeId" | "sprintId" | "labelId" | "status" | "priority";

export function TicketOptions({ project, field, empty }: { project: Project; field: Fields; empty?: string }) {
  if (field === "status" || field === "priority") {
    return (
      <>
        {empty !== undefined && <option value="">{empty}</option>}
        <Options values={field === "status" ? statuses : priorities} />
      </>
    );
  }
  const items =
    field === "assigneeId"
      ? project.members.map(({ user }) => user)
      : field === "sprintId"
        ? project.sprints
        : project.labels;
  return (
    <>
      {empty !== undefined && <option value="">{empty}</option>}
      {items.map((item) => (
        <option key={item.id} value={item.id}>
          {item.name}
        </option>
      ))}
    </>
  );
}
