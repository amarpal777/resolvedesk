'use client';
import { AlertCircle, ChevronLeft, ChevronRight, Inbox, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { statusName, type Priority, type Status } from '@/shared/domain';
import { initials } from '@/lib/client';
import { Button } from './ui/button';

export function Avatar({ name, color }: { name: string; color?: number }) {
  const hue = color ?? [...name].reduce((code, char) => code + char.charCodeAt(0), 0) % 5;
  return <span aria-hidden="true" className={'avatar avatar-' + hue}>{initials(name)}</span>;
}
export function Badge({ value }: { value: Status | Priority }) {
  return <span className={'badge badge-' + value}><i />{value in statusName ? statusName[value as Status] : value}</span>;
}
export function Empty({ title, detail, action }: { title: string; detail?: string; action?: ReactNode }) {
  return <div className="empty"><div className="empty-icon"><Inbox size={21} /></div><strong>{title}</strong>{detail && <p>{detail}</p>}{action}</div>;
}
export function ErrorState({ error, retry }: { error: Error; retry?: () => void }) {
  return <div role="alert" className="error-state"><AlertCircle size={17} /><span>{error.message}</span>
    {retry && <Button variant="secondary" onClick={retry}>Retry</Button>}</div>;
}
export function Skeleton({ rows = 4 }: { rows?: number }) {
  return <div className="skeleton-stack" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <div className="skeleton" key={i} />)}</div>;
}
export function SearchField({ value, onChange, label = 'Search', placeholder }: { value: string; onChange: (value: string) => void; label?: string; placeholder?: string }) {
  return <label className="search-field"><Search size={16} aria-hidden="true" />
    <input type="search" aria-label={label} maxLength={180} value={value} placeholder={placeholder ?? label} onChange={event => onChange(event.target.value)} />
  </label>;
}
export function Pagination({ page, total, limit, onChange }: { page: number; total: number; limit: number; onChange: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return <div className="pagination"><span>{total ? (page - 1) * limit + 1 + '–' + Math.min(page * limit, total) + ' of ' + total : '0 results'}</span>
    <div><Button variant="secondary" aria-label="Previous page" disabled={page <= 1} onClick={() => onChange(page - 1)}><ChevronLeft size={16} /></Button>
      <Button variant="secondary" aria-label="Next page" disabled={page >= pages} onClick={() => onChange(page + 1)}><ChevronRight size={16} /></Button></div></div>;
}
export function PageHeading({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{action}</div>;
}
