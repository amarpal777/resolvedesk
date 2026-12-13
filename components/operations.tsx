'use client';
import { useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowUpRight, BookOpen, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { api, formatDate, message, query, ticketCode, useResource, type Activity, type Article, type Page, type Settings, type User } from '@/lib/client';
import { categories, priorities, roleName, roles } from '@/shared/domain';
import { Avatar, Empty, ErrorState, PageHeading, Pagination, SearchField, Skeleton } from './common';
import { Button } from './ui/button';
import { Modal } from './ui/dialog';

type Refresh = { revision: number; reload: () => void };

function Editor({ title, close, onSave, children, submitLabel = 'Save changes' }: {
  title: string; close: () => void; onSave: (form: FormData) => Promise<void>; children: ReactNode; submitLabel?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try { await onSave(new FormData(event.currentTarget)); }
    catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  }
  return <Modal title={title} onClose={close}><form className="form-stack" onSubmit={submit}>
    {children}{error && <p role="alert" className="form-error">{error}</p>}
    <div className="form-actions"><Button type="button" variant="secondary" onClick={close}>Cancel</Button><Button disabled={busy}>{busy ? 'Saving…' : submitLabel}</Button></div>
  </form></Modal>;
}
function Confirm({ title, description, close, confirm }: { title: string; description: string; close: () => void; confirm: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return <Modal title={title} description={description} onClose={close}><div className="form-actions">
    <Button variant="secondary" onClick={close}>Cancel</Button><Button variant="danger" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await confirm(); } catch (error) { toast.error(message(error)); } finally { setBusy(false); }
    }}>{busy ? 'Deleting…' : 'Delete article'}</Button>
  </div></Modal>;
}
function ArticleEditor({ article, close, saved }: { article?: Article; close: () => void; saved: (article: Article) => void }) {
  return <Editor title={article ? 'Edit article' : 'New article'} close={close} submitLabel={article ? 'Save article' : 'Create article'} onSave={async form => {
    const result = await api<Article>('/articles' + (article ? '/' + article.id : ''), { method: article ? 'PATCH' : 'POST',
      body: { ...Object.fromEntries(form), published: form.get('published') === 'on' } });
    toast.success(article ? 'Article updated' : 'Article created');
    saved(result);
  }}>
    <label>Title<input name="title" defaultValue={article?.title} minLength={5} maxLength={180} required /></label>
    <label>Category<select name="category" defaultValue={article?.category ?? 'Other'}>{categories.map(value => <option key={value}>{value}</option>)}</select></label>
    <label>Article body<textarea name="body" defaultValue={article?.body} rows={8} maxLength={15000} required /></label>
    <label className="checkbox"><input name="published" type="checkbox" defaultChecked={article?.published} />Publish to employees</label>
  </Editor>;
}
export function Knowledge({ user, revision, reload, articleId, open }: Refresh & { user: User; articleId?: string; open: (id: string) => void }) {
  const staff = user.role !== 'employee';
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const result = useResource<Page<Article>>(articleId ? null : query('/articles', { q, category, page, limit: 12 }), revision);
  const detail = useResource<Article>(articleId ? '/articles/' + articleId : null, revision);
  if (articleId) {
    const article = detail?.data;
    return <><a className="back-link" href="#knowledge"><ArrowLeft size={16} />Knowledge base</a>
      {detail?.error ? <ErrorState error={detail.error} retry={reload} /> : !article ? <section className="panel"><Skeleton /></section> : <>
        <PageHeading title={article.title} description={article.category + ' · ' + (article.published ? 'Published' : 'Draft') + ' · Updated ' + formatDate(article.updatedAt)}
          action={staff && <div className="heading-actions"><Button variant="secondary" onClick={() => setDeleting(true)}>Delete</Button><Button onClick={() => setEditor(true)}>Edit article</Button></div>} />
        <article className="panel panel-body article-body prose-text">{article.body}</article>
        {editor && <ArticleEditor article={article} close={() => setEditor(false)} saved={() => { setEditor(false); reload(); }} />}
        {deleting && <Confirm title="Delete this article?" description="The article will be removed from the knowledge base." close={() => setDeleting(false)} confirm={async () => {
          await api('/articles/' + article.id, { method: 'DELETE', body: {} });
          toast.success('Article deleted');
          window.location.hash = 'knowledge';
          reload();
        }} />}
      </>}
    </>;
  }
  return <>
    <PageHeading title="Knowledge base" description="Find internal IT guides, troubleshooting steps and answers to common questions."
      action={staff && <Button onClick={() => setEditor(true)}><Plus size={17} />New article</Button>} />
    <div className="filter-bar panel standalone-filter"><SearchField value={q} onChange={value => { setQ(value); setPage(1); }} label="Search articles" />
      <select aria-label="Article category" value={category} onChange={e => { setCategory(e.target.value); setPage(1); }}><option value="">All categories</option>{categories.map(value => <option key={value}>{value}</option>)}</select></div>
    {result?.error ? <ErrorState error={result.error} retry={reload} /> : !result?.data ? <section className="panel"><Skeleton /></section> : result.data.items.length ? <>
      <div className="article-grid">{result.data.items.map(article => <button className="panel article-card" key={article.id} onClick={() => open(article.id)}>
        <div><span className="metric-icon tone-green"><BookOpen size={18} /></span><ArrowUpRight size={17} /></div>
        <small>{article.category}{!article.published && ' · Draft'}</small><h2>{article.title}</h2><p>{article.excerpt}</p>
      </button>)}</div><Pagination {...result.data} onChange={setPage} />
    </> : <section className="panel"><Empty title="No articles found" detail="Try a different search or category." /></section>}
    {editor && <ArticleEditor close={() => setEditor(false)} saved={article => { setEditor(false); reload(); open(article.id); }} />}
  </>;
}

function UserEditor({ user, self, close, saved }: { user?: User; self: string; close: () => void; saved: () => void }) {
  const existing = Boolean(user);
  const ownAccount = user?.id === self;
  return <Editor title={existing ? 'Edit user' : 'Add user'} close={close} submitLabel={existing ? 'Save user' : 'Create user'} onSave={async form => {
    const body = { ...Object.fromEntries(form), password: form.get('password') || undefined,
      active: existing && !ownAccount ? form.get('active') === 'on' : undefined };
    await api('/users' + (user ? '/' + user.id : ''), { method: existing ? 'PATCH' : 'POST', body });
    toast.success(existing ? 'User updated' : 'User created');
    saved();
  }}>
    <label>Full name<input name="name" defaultValue={user?.name} required minLength={2} maxLength={100} /></label>
    <label>Email<input type="email" name="email" defaultValue={user?.email} disabled={existing} required maxLength={254} /></label>
    <label>Role<select name="role" defaultValue={user?.role ?? 'employee'} disabled={ownAccount}>{roles.map(role => <option key={role} value={role}>{roleName[role]}</option>)}</select></label>
    <label>{existing ? 'New password (optional)' : 'Password'}<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required={!existing} /></label>
    {existing && !ownAccount && <label className="checkbox"><input name="active" type="checkbox" defaultChecked={user?.active} />Active account</label>}
  </Editor>;
}
export function UsersPage({ user, revision, reload }: Refresh & { user: User }) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<User | 'new'>();
  const result = useResource<Page<User>>(query('/users', { q, page }), revision);
  return <>
    <PageHeading title="Users" description="Manage workspace accounts, roles and access."
      action={<Button onClick={() => setEditor('new')}><Plus size={17} />Add user</Button>} />
    <section className="panel"><div className="filter-bar"><SearchField value={q} onChange={value => { setQ(value); setPage(1); }} label="Search users" /></div>
      {result?.error ? <ErrorState error={result.error} retry={reload} /> : !result?.data ? <Skeleton /> : <>
        {result.data.items.length ? <div className="table-scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{result.data.items.map(person => <tr key={person.id}><td><span className="person"><Avatar name={person.name} />{person.name}</span></td><td>{person.email}</td><td>{roleName[person.role]}</td>
            <td>{person.active ? 'Active' : 'Inactive'}</td><td><Button variant="secondary" onClick={() => setEditor(person)}>Edit<span className="sr-only"> {person.name}</span></Button></td></tr>)}</tbody></table></div> : <Empty title="No matching users" />}
        <Pagination {...result.data} onChange={setPage} />
      </>}
    </section>
    {editor && <UserEditor user={editor === 'new' ? undefined : editor} self={user.id} close={() => setEditor(undefined)}
      saved={() => { setEditor(undefined); reload(); }} />}
  </>;
}

export function SettingsPage({ revision, reload }: Refresh) {
  const result = useResource<Settings>('/settings', revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const slaMinutes = Object.fromEntries(priorities.map(priority => [priority, Number(form.get(priority))]));
    setBusy(true);
    setError('');
    try {
      await api('/settings', { method: 'PATCH', body: { workspace: form.get('workspace'), slaMinutes } });
      toast.success('Settings saved');
      reload();
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  return <>
    <PageHeading title="Settings" description="Configure your workspace and resolution targets." />
    <section className="panel settings-form"><div className="panel-heading"><div><h2>Workspace settings</h2><p>Targets use elapsed minutes and apply when a ticket is created or reprioritised.</p></div></div>
      {result?.error ? <ErrorState error={result.error} retry={reload} /> : !result?.data ? <Skeleton /> :
        <form className="form-stack panel-body" onSubmit={save} key={JSON.stringify(result.data)}>
          <label>Workspace name<input name="workspace" defaultValue={result.data.workspace} required minLength={2} maxLength={60} /></label>
          <div className="form-grid">{priorities.map(priority => <label key={priority} className="capital">{priority} target (minutes)
            <input name={priority} type="number" min={5} max={43200} step={1} required defaultValue={result.data?.slaMinutes[priority]} /></label>)}</div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions"><Button disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</Button></div>
        </form>}
    </section>
  </>;
}
export function AuditPage({ revision, reload, open }: Refresh & { open: (id: number) => void }) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [ticketOnly, setTicketOnly] = useState(false);
  const [event, setEvent] = useState<Activity>();
  const result = useResource<Page<Activity>>(query('/audit', { q, page, ticketOnly: ticketOnly ? 'true' : undefined }), revision);
  return <>
    <PageHeading title="Audit log" description="Review recorded account, configuration and ticket changes." />
    <section className="panel"><div className="filter-bar"><SearchField value={q} onChange={value => { setQ(value); setPage(1); }} label="Search audit actions" />
      <label className="checkbox"><input type="checkbox" checked={ticketOnly} onChange={e => { setTicketOnly(e.target.checked); setPage(1); }} />Ticket events only</label></div>
      {result?.error ? <ErrorState error={result.error} retry={reload} /> : !result?.data ? <Skeleton /> : <>
        {result.data.items.length ? <div className="table-scroll"><table><thead><tr><th>Action</th><th>Actor</th><th>Ticket</th><th>Time</th></tr></thead>
          <tbody>{result.data.items.map(item => <tr key={item.id}><td><button className="text-button" onClick={() => setEvent(item)}>{item.action}</button></td><td>{item.actor ?? 'System'}</td><td>
            {item.ticketId ? <button className="text-button" onClick={() => open(item.ticketId!)}>{ticketCode(item.ticketId)}</button> : '—'}</td><td>{formatDate(item.createdAt)}</td></tr>)}</tbody></table></div> :
          <Empty title="No audit events found" />}
        <Pagination {...result.data} onChange={setPage} />
      </>}
    </section>
    {event && <Modal title={event.action} description={(event.actor ?? 'System') + ' · ' + formatDate(event.createdAt)} onClose={() => setEvent(undefined)}>
      <pre className="audit-detail">{JSON.stringify(event.details, null, 2)}</pre>
    </Modal>}
  </>;
}
