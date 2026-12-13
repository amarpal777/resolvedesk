'use client';
import { useState, type FormEvent } from 'react';
import { ArrowLeft, Download, FileText, Paperclip, Plus, Send } from 'lucide-react';
import { toast } from 'sonner';
import { api, formatDate, message, query, ticketCode, useResource, type Detail, type Page, type Ticket, type User } from '@/lib/client';
import { categories, priorities, statuses, statusName, transitions } from '@/shared/domain';
import { Avatar, Badge, Empty, ErrorState, PageHeading, Pagination, SearchField, Skeleton } from './common';
import { TicketTable } from './ticket-table';
import { Button } from './ui/button';
import { Modal } from './ui/dialog';

export function TicketsPage({ revision, reload, create, open, initialAssignment, initialSearch }: {
  revision: number; reload: () => void; create?: () => void; open: (id: number) => void; initialAssignment: string; initialSearch: string;
}) {
  const [filter, setFilter] = useState({ q: initialSearch, status: '', priority: '', category: '', assignment: initialAssignment, overdue: '', sort: 'updated', page: 1 });
  const result = useResource<Page<Ticket>>(query('/tickets', filter), revision);
  const update = (key: string, value: string) => setFilter(current => ({ ...current, [key]: value, page: 1 }));
  return <>
    <PageHeading title="Tickets" description="Search requests, prioritise work and follow each ticket to resolution."
      action={create && <Button onClick={create}><Plus size={17} />New ticket</Button>} />
    <section className="panel">
      <div className="filter-bar"><SearchField value={filter.q} onChange={value => update('q', value)} label="Search tickets" placeholder="Search by title or ticket ID" />
        <select aria-label="Status" value={filter.status} onChange={e => update('status', e.target.value)}><option value="">All statuses</option>{statuses.map(value => <option key={value} value={value}>{statusName[value]}</option>)}</select>
        <select aria-label="Priority" value={filter.priority} onChange={e => update('priority', e.target.value)}><option value="">All priorities</option>{priorities.map(value => <option key={value} value={value}>{value}</option>)}</select>
        <select aria-label="Category" value={filter.category} onChange={e => update('category', e.target.value)}><option value="">All categories</option>{categories.map(value => <option key={value}>{value}</option>)}</select>
        <select aria-label="Assignment" value={filter.assignment} onChange={e => update('assignment', e.target.value)}><option value="">Any assignment</option><option value="mine">Mine</option><option value="unassigned">Unassigned</option></select>
        <select aria-label="SLA" value={filter.overdue} onChange={e => update('overdue', e.target.value)}><option value="">Any SLA</option><option value="true">Overdue only</option></select>
        <select aria-label="Sort tickets" value={filter.sort} onChange={e => update('sort', e.target.value)}><option value="updated">Last updated</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="priority">Highest priority</option><option value="sla">Earliest SLA</option></select>
      </div>
      {result?.error ? <ErrorState error={result.error} retry={reload} /> : result?.data ? <>
        <TicketTable tickets={result.data.items} onOpen={open} /><Pagination {...result.data} onChange={page => setFilter(current => ({ ...current, page }))} />
      </> : <Skeleton />}
    </section>
  </>;
}
export function NewTicket({ close, created }: { close: () => void; created: (id: number) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const input = Object.fromEntries(new FormData(event.currentTarget));
      const ticket = await api<Ticket>('/tickets', { method: 'POST', body: input });
      toast.success('Ticket created');
      created(ticket.id);
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  return <Modal title="New ticket" description="Tell the service desk what you need help with." onClose={close}>
    <form className="form-stack" onSubmit={submit}>
      <label>Summary<input name="title" required minLength={5} maxLength={180} placeholder="Briefly describe the issue" /></label>
      <div className="form-grid"><label>Category<select name="category" defaultValue="Other">{categories.map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Priority<select name="priority" defaultValue="medium">{priorities.map(value => <option key={value} value={value}>{value}</option>)}</select></label></div>
      <label>Description<textarea name="description" required maxLength={15000} rows={5} placeholder="Include the steps, affected service and any error messages." /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions"><Button type="button" variant="secondary" onClick={close}>Cancel</Button><Button disabled={busy}>{busy ? 'Creating…' : 'Create ticket'}</Button></div>
    </form>
  </Modal>;
}

function TicketEditor({ ticket, revision, close, saved }: { ticket: Detail; revision: number; close: () => void; saved: () => void }) {
  const [status, setStatus] = useState(ticket.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const people = useResource<{ id: string; name: string }[]>('/assignees', revision);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const raw = Object.fromEntries(form);
    const body = { ...raw, assigneeId: raw.assigneeId || null, resolution: raw.resolution || undefined };
    try {
      await api('/tickets/' + ticket.id, { method: 'PATCH', body });
      toast.success('Ticket updated');
      saved();
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  return <Modal title={'Manage ' + ticketCode(ticket.id)} description="Update assignment, priority or the ticket status." onClose={close}>
    <form className="form-stack" onSubmit={submit}>
      <label>Summary<input name="title" defaultValue={ticket.title} required minLength={5} maxLength={180} /></label>
      <div className="form-grid"><label>Status<select name="status" aria-label="Status" value={status} onChange={e => setStatus(e.target.value as typeof status)}>
        {[ticket.status, ...transitions[ticket.status]].map(value => <option key={value} value={value}>{statusName[value]}</option>)}
      </select></label><label>Assignee<select name="assigneeId" aria-label="Assignee" defaultValue={ticket.assigneeId ?? ''} disabled={!people?.data}>
        <option value="">Unassigned</option>{ticket.assigneeId && !people?.data?.some(person => person.id === ticket.assigneeId) && <option value={ticket.assigneeId}>{ticket.assigneeName ?? 'Current assignee'}</option>}
        {people?.data?.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select></label></div>
      <div className="form-grid"><label>Category<select name="category" defaultValue={ticket.category}>{categories.map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Priority<select name="priority" defaultValue={ticket.priority}>{priorities.map(value => <option key={value}>{value}</option>)}</select></label></div>
      <label>Description<textarea name="description" required maxLength={15000} rows={3} defaultValue={ticket.description} /></label>
      {(status === 'resolved' || status === 'closed') && <label>Resolution summary<textarea name="resolution" defaultValue={ticket.resolution ?? ''} required={status === 'resolved'} maxLength={15000} rows={3} /></label>}
      {people?.error && <p className="form-error" role="alert">{people.error.message}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions"><Button type="button" variant="secondary" onClick={close}>Cancel</Button><Button disabled={busy || !people?.data}>{busy ? 'Saving…' : 'Save changes'}</Button></div>
    </form>
  </Modal>;
}

export function TicketDetail({ id, user, reload, revision }: { id: number; user: User; reload: () => void; revision: number }) {
  const result = useResource<Detail>('/tickets/' + id, revision);
  const [editing, setEditing] = useState(false);
  const [posting, setPosting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [activity, setActivity] = useState(false);
  const ticket = result?.data;
  const staff = user.role !== 'employee';
  if (result?.error) return <ErrorState error={result.error} retry={reload} />;
  if (!ticket) return <section className="panel"><Skeleton rows={6} /></section>;

  async function addComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const values = new FormData(element);
    setPosting(true);
    try {
      const internal = values.get('internal') === 'true';
      await api('/tickets/' + id + '/comments', { method: 'POST', body: { body: values.get('body'), internal } });
      element.reset();
      toast.success(internal ? 'Internal note added' : 'Reply posted');
      reload();
    } catch (error) { toast.error(message(error)); } finally { setPosting(false); }
  }

  async function attach(file?: File) {
    if (!file) return;
    const body = new FormData();
    body.append('file', file);
    setUploading(true);
    try {
      await api('/tickets/' + id + '/attachments', { method: 'POST', body });
      toast.success('Attachment added');
      reload();
    } catch (error) { toast.error(message(error)); } finally { setUploading(false); }
  }

  const late = ticket.slaLate;
  return <>
    <a className="back-link" href="#tickets"><ArrowLeft size={16} />All tickets</a>
    <PageHeading title={ticket.title} description={ticketCode(ticket.id) + ' · ' + ticket.category}
      action={staff && <Button onClick={() => setEditing(true)}>Manage ticket</Button>} />
    <div className="detail-grid">
      <div className="detail-main">
        <section className="panel"><div className="panel-heading"><h2>Description</h2><Badge value={ticket.status} /></div>
          <div className="panel-body prose-text">{ticket.description}{ticket.resolution && <div className="resolution"><strong>Resolution</strong><p>{ticket.resolution}</p></div>}</div></section>
        <section className="panel"><div className="panel-heading"><div role="group" className="tabs" aria-label="Ticket history">
          <button aria-pressed={!activity} onClick={() => setActivity(false)}>Conversation</button><button aria-pressed={activity} onClick={() => setActivity(true)}>Activity history</button></div></div>
          {activity ? <div className="panel-body activity-list">{ticket.activity.map(item => <div key={item.id}><FileText size={16} /><div><strong>{item.action.replaceAll(/[._]/g, ' ')}</strong><small>{item.actor ?? 'System'} · {formatDate(item.createdAt)}</small></div></div>)}</div> :
            <div className="panel-body discussion">{ticket.comments.length ? ticket.comments.map(comment => <article className={comment.internal ? 'internal-note' : ''} key={comment.id}>
              <Avatar name={comment.author} /><div><div className="comment-meta"><strong>{comment.author}</strong>{comment.internal && <span>Internal note</span>}<small>{formatDate(comment.createdAt)}</small></div><p className="prose-text">{comment.body}</p></div>
            </article>) : <Empty title="No replies yet" detail="Start the conversation with an update or a question." />}
              {!user.readOnly && <form className="form-stack reply-form" onSubmit={addComment}><label>Reply<textarea name="body" rows={3} maxLength={15000} required placeholder="Write an update…" /></label>
                <div className="form-actions">{staff && <label className="checkbox"><input type="checkbox" name="internal" value="true" />Internal note</label>}<Button disabled={posting}><Send size={15} />{posting ? 'Posting…' : 'Post reply'}</Button></div></form>}
            </div>}
        </section>
      </div>
      <div className="detail-aside">
        <section className="panel"><div className="panel-heading"><h2>Ticket details</h2></div><dl className="panel-body properties">
          <div><dt>Requester</dt><dd>{ticket.requesterName}</dd></div><div><dt>Assignee</dt><dd>{ticket.assigneeName ?? 'Unassigned'}</dd></div>
          <div><dt>Priority</dt><dd><Badge value={ticket.priority} /></dd></div><div><dt>Created</dt><dd>{formatDate(ticket.createdAt)}</dd></div>
          <div><dt>Resolution deadline</dt><dd>{formatDate(ticket.dueAt)}</dd></div><div><dt>SLA status</dt><dd className={late ? 'form-error' : ''}>{ticket.resolvedAt ? (late ? 'Breached' : 'Met') : late ? 'Overdue' : 'On track'}</dd></div>
        </dl></section>
        {!user.readOnly && <section className="panel"><div className="panel-heading"><h2>Attachments</h2>
          <label className="button button-secondary attach-button"><Paperclip size={15} />{uploading ? 'Uploading…' : 'Attach'}
            <input type="file" aria-label="Upload attachment" accept=".png,.jpg,.jpeg,.pdf,.txt" disabled={uploading} onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; void attach(file); }} />
          </label></div>
          <div className="panel-body files">{ticket.attachments.length ? ticket.attachments.map(file => <a key={file.id} href={'/api/tickets/' + ticket.id + '/attachments/' + file.id}>
            <Download size={15} /><span>{file.name}</span><small>{Math.ceil(file.size / 1024)} KB</small></a>) : <p className="muted">No files attached.</p>}</div>
        </section>}
      </div>
    </div>
    {editing && <TicketEditor ticket={ticket} revision={revision} close={() => setEditing(false)} saved={() => { setEditing(false); reload(); }} />}
  </>;
}
