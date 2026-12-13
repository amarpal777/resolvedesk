export const roles = ['admin', 'engineer', 'employee'] as const;
export const statuses = ['open', 'in_progress', 'waiting', 'resolved', 'closed'] as const;
export const priorities = ['critical', 'high', 'medium', 'low'] as const;
export const categories = ['Access', 'Hardware', 'Software', 'Network', 'Security', 'Other'] as const;

export type Role = typeof roles[number];
export type Status = typeof statuses[number];
export type Priority = typeof priorities[number];

export const roleName: Record<Role, string> = { admin: 'Administrator', engineer: 'Support Engineer', employee: 'Employee' };
export const statusName: Record<Status, string> = { open: 'Open', in_progress: 'In progress', waiting: 'Waiting', resolved: 'Resolved', closed: 'Closed' };
export const defaultSla: Record<Priority, number> = { critical: 120, high: 480, medium: 1440, low: 4320 };
export const terminalStatuses: Status[] = ['resolved', 'closed'];
export const transitions: Record<Status, readonly Status[]> = {
  open: ['in_progress', 'waiting', 'resolved'],
  in_progress: ['open', 'waiting', 'resolved'],
  waiting: ['open', 'in_progress', 'resolved'],
  resolved: ['open', 'closed'],
  closed: [],
};

export function canReadTicket(role: Role, userId: string, requesterId: string) {
  return role !== 'employee' || userId === requesterId;
}

export function slaDue(createdAt: Date, minutes: number) {
  return new Date(createdAt.getTime() + minutes * 60_000);
}
