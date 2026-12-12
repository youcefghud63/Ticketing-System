import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useContext, createContext } from "react";
import type { Filters } from "../shared/model";

export type User = { id: number; name: string; email: string; role: string };
export type Label = { id: number; name: string; color: string };
export type Sprint = {
  id: number;
  name: string;
  status: string;
  startsAt: string;
  endsAt: string;
  startedAt: string | null;
  completedAt: string | null;
};
export type Project = {
  id: number;
  name: string;
  key: string;
  color: string;
  description: string;
  archived: boolean;
  members: { user: User }[];
  labels: Label[];
  sprints: Sprint[];
};
export type TicketRef = { id: number; number: number; title: string };
export type Ticket = TicketRef & {
  description: string;
  type: string;
  status: string;
  priority: string;
  project: Pick<Project, "id" | "name" | "key" | "color">;
  assignee: User | null;
  assigneeId: number | null;
  reporter: User;
  labels: Label[];
  dueDate: string | null;
  estimate: number | null;
  sprintId: number | null;
  parentId: number | null;
  updatedAt: string;
  createdAt: string;
  resolvedAt: string | null;
  rank: number;
  _count: { comments: number; subtasks: number };
};
export type Link = { sourceId: number; targetId: number; kind: string };
export type Detail = Ticket & {
  comments: { id: number; body: string; author: User; createdAt: string; updatedAt: string }[];
  attachments: { id: number; name: string; size: number }[];
  activity: Audit[];
  watches: { userId: number }[];
  parent: TicketRef | null;
  subtasks: TicketRef[];
  outgoing: (Link & { target: TicketRef })[];
  incoming: (Link & { source: TicketRef })[];
};
export type Notice = {
  id: number;
  ticketId: number;
  kind: string;
  read: boolean;
  message: string;
  createdAt: string;
};
export type Audit = {
  id: number;
  ticketId: number | null;
  action: string;
  detail: unknown;
  actor: User;
  createdAt: string;
};
export type Metric = Pick<Ticket, "createdAt" | "resolvedAt" | "status" | "priority"> & {
  assignee: { id: number; name: string } | null;
};
export type SavedView = { id: number; name: string; filters: Filters };
export type TicketPage = { tickets: Ticket[]; total: number; page: number };
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
let csrf: Promise<string> | undefined;
export async function api<T>(path: string, method = "GET", body?: unknown, retry = true): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    csrf ??= fetch("/api/auth/csrf")
      .then(async (res) => {
        if (!res.ok) throw new Error("Could not start your session. Try again.");
        return (await res.json()).token as string;
      })
      .catch((error) => {
        csrf = undefined;
        throw error;
      });
    headers["X-CSRF-Token"] = await csrf;
  }
  const form = body instanceof FormData;
  if (body !== undefined && !form) headers["Content-Type"] = "application/json";
  const response = await fetch("/api" + path, {
    method,
    headers,
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  const rotated = response.headers.get("X-CSRF-Token");
  if (response.ok && rotated) csrf = Promise.resolve(rotated);
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => ({ error: "The server did not respond. Try again." }));
  if (response.status === 403 && retry && /Refresh the page/.test(data.error)) {
    csrf = undefined;
    return api(path, method, body, false);
  }
  if (response.status === 401 && !path.startsWith("/auth/")) {
    csrf = undefined;
    window.dispatchEvent(new Event("orbit-session-expired"));
  }
  if (!response.ok) throw new ApiError(response.status, data.error);
  return data;
}
export const useApi = <T>(path: string, enabled = true, interval?: number) =>
  useQuery({ queryKey: [path], queryFn: () => api<T>(path), enabled, refetchInterval: interval });
export const ToastContext = createContext<(message: string, error?: boolean) => void>(() => {});
export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Try again.";
}

export function canEditTickets(user: User, project: Project) {
  return user.role !== "Reporter" && !project.archived;
}

export function optionalId(value: FormDataEntryValue | null) {
  return Number(value) || null;
}

export function ticketUpdate(ticket: Pick<Ticket, "updatedAt">, fields: Record<string, unknown>) {
  return { ...fields, expectedUpdatedAt: ticket.updatedAt };
}

export function useAction() {
  const cache = useQueryClient(),
    toast = useContext(ToastContext);
  return async (path: string, method: string, body?: unknown, message?: string) => {
    try {
      await api(path, method, body);
      await cache.invalidateQueries();
      if (message) toast(message);
      return true;
    } catch (error) {
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) void cache.invalidateQueries();
      toast(errorMessage(error), true);
      return false;
    }
  };
}
export const manager = (user: User) => ["Admin", "Project Manager"].includes(user.role);
export const ref = (ticket: Ticket) => ticket.project.key + "-" + ticket.number;
export const dateOnly = (value: string | null) => value?.slice(0, 10) ?? "";
export const formatDate = (value: string) =>
  new Date(dateOnly(value) + "T00:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const formatTime = (value: string) =>
  new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
