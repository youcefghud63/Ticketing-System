export const utcToday = (now = new Date()) => now.toISOString().slice(0, 10);

export const overdueWhere = () => ({
  status: { not: "Done" },
  dueDate: { lt: new Date(utcToday()) },
});

export const isOverdue = (due: string | null, status: string) =>
  !!due && status !== "Done" && due.slice(0, 10) < utcToday();
