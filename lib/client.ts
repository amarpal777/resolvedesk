'use client';
import { useEffect, useState } from 'react';
import type { Priority, Role, Status } from '@/shared/domain';

export type User = { id: string; name: string; email: string; role: Role; active?: boolean; readOnly?: boolean };
export type Page<T> = { items: T[]; total: number; page: number; limit: number };
export type Ticket = { id: number; title: string; category: string; status: Status; priority: Priority;
  requesterName: string; assigneeName: string | null; dueAt: string; createdAt: string; updatedAt: string; };
export type Activity = { id: number; action: string; actor: string | null; createdAt: string; ticketId?: number | null; details: Record<string, unknown> };
export type Detail = Ticket & { description: string; assigneeId: string | null; resolution: string | null; resolvedAt: string | null; escalatedAt: string | null; slaLate: boolean;
  comments: { id: string; body: string; internal: boolean; author: string; createdAt: string }[];
  attachments: { id: string; name: string; size: number }[]; activity: Activity[]; };
export type Analytics = { open: number; overdue: number; unassigned: number; resolved: number; met: number; avgHours: number;
  status: { name: Status; value: number }[]; volume: { date: string; created: number; resolved: number }[];
  engineers: { id: string; name: string; resolved: number; met: number; avgHours: number }[]; };
export type Article = { id: string; title: string; category: string; body?: string; excerpt?: string; published: boolean; updatedAt: string };
export type Notice = { id: string; ticketId: number; message: string; createdAt: string; readAt: string | null };
export type Settings = { workspace: string; slaMinutes: Record<Priority, number> };

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function api<T>(path: string, { method = 'GET', body, signal }: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch('/api' + path, { method, signal, cache: 'no-store', credentials: 'same-origin',
    headers: body === undefined || form ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(response.status, data.error ?? (response.status >= 500 ? 'The service is temporarily unavailable' : 'The request failed'));
  }
  return response.status === 204 ? undefined as T : response.json();
}

export function useResource<T>(path: string | null, revision = 0) {
  const [result, setResult] = useState<{ path: string; data?: T; error?: Error }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ path, data });
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setResult({ path, error });
    });
    return () => controller.abort();
  }, [path, revision]);
  return result?.path === path ? result : undefined;
}

export function query(path: string, params: Record<string, number | string | undefined>) {
  const values = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') values.set(key, String(value));
  const suffix = values.toString();
  return suffix ? path + '?' + suffix : path;
}

export function ticketCode(id: number) { return 'RD-' + String(id).padStart(4, '0'); }
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase()).join('');
export const formatDate = (date: string) => new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date));
export const shortDate = (date: string) => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(date));
export const ratio = (a: number, b: number) => b ? Math.round(a / b * 100) + '%' : '—';
export function message(error: unknown) { return error instanceof Error ? error.message : 'The request failed'; }
