'use client';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, BarChart3, Bell, BookOpen, ChevronDown, ChevronsUpDown, ClipboardList, Command, LifeBuoy, LogOut, Menu, Moon, Search, Settings2, ShieldCheck, Sun, Ticket as TicketIcon, Users, X } from 'lucide-react';
import { useTheme } from 'next-themes';
import { io } from 'socket.io-client';
import { toast } from 'sonner';
import { ApiError, api, formatDate, message, ticketCode, useResource, type Notice, type Settings, type User } from '@/lib/client';
import { roleName } from '@/shared/domain';
import { Avatar, Empty, ErrorState, Skeleton } from './common';
import { Dashboard } from './dashboard';
import { AuditPage, Knowledge, SettingsPage, UsersPage } from './operations';
import { NewTicket, TicketDetail, TicketsPage } from './ticket-pages';
import { Button } from './ui/button';
import { Modal } from './ui/dialog';

const navigation = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'tickets', label: 'Tickets', icon: TicketIcon },
  { id: 'knowledge', label: 'Knowledge base', icon: BookOpen },
  { id: 'analytics', label: 'Analytics', icon: ClipboardList },
];
const management = [
  { id: 'users', label: 'Users', icon: Users },
  { id: 'settings', label: 'Settings', icon: Settings2 },
  { id: 'audit', label: 'Audit log', icon: ShieldCheck },
];
const go = (route: string) => { window.location.hash = route; };

function Brand() {
  return <a className="brand" aria-label="ResolveDesk home" href="#overview">
    <span className="brand-mark"><LifeBuoy size={22} strokeWidth={2.2} /></span><span>Resolve<span>Desk</span></span>
  </a>;
}
function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const options = useResource<{ publicDemo: boolean }>('/auth/options');
  async function signIn(path: '/auth/login' | '/auth/demo', body: Record<string, unknown> = {}) {
    setBusy(true);
    setError('');
    try {
      const user = await api<User>(path, { method: 'POST', body });
      onLogin(user);
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  return <main className="login">
    <section className="login-story"><Brand /><div className="login-story-inner"><span className="login-kicker"><i /> IT SERVICE OPERATIONS</span>
      <h1>Support that<br />keeps work moving<span>.</span></h1><p>One workspace for service requests, resolutions and the knowledge behind them.</p></div>
      <div className="login-decoration" aria-hidden="true"><div /><div /><div /><div /></div>
      <footer>ResolveDesk Service Operations</footer>
    </section>
    <section className="login-side"><div className="login-card">
      <span className="metric-icon tone-green"><ShieldCheck size={20} /></span><h2>Sign in</h2><p>Use your work account to access the service desk.</p>
      <form className="form-stack" onSubmit={event => {
        event.preventDefault();
        void signIn('/auth/login', Object.fromEntries(new FormData(event.currentTarget)));
      }}>
        <label>Work email<input name="email" type="email" autoComplete="username" placeholder="you@company.com" maxLength={254} required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" placeholder="Enter your password" maxLength={128} required /></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <Button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={17} /></Button>
        {options?.data?.publicDemo && <Button type="button" variant="secondary" disabled={busy} onClick={() => void signIn('/auth/demo')}>Explore read-only demo</Button>}
      </form>
    </div></section>
  </main>;
}
function Notices({ revision, reload, close, open, readOnly }: { revision: number; reload: () => void; close: () => void; open: (id: number) => void; readOnly: boolean }) {
  const resource = useResource<{ items: Notice[]; unread: number }>('/notifications', revision);
  const [busy, setBusy] = useState(false);
  async function mark(id?: string) {
    setBusy(true);
    try {
      await api('/notifications/read', { method: 'PATCH', body: { id } });
      reload();
      return true;
    } catch (error) { toast.error(message(error)); return false; }
    finally { setBusy(false); }
  }
  return <Modal title="Notifications" description="Updates on tickets you follow." onClose={close}>
    {resource?.error ? <ErrorState error={resource.error} retry={reload} /> : !resource?.data ? <Skeleton /> :
      resource.data.items.length ? <>{!readOnly && <div className="notification-actions"><Button variant="secondary" disabled={busy || !resource.data.unread} onClick={() => void mark()}>Mark all read</Button></div>}
        <div className="notification-list">{resource.data.items.map(item => <button disabled={busy} key={item.id} onClick={async () => {
          if (!readOnly && !item.readAt && !await mark(item.id)) return;
          open(item.ticketId);
          close();
        }}>
          <span className={item.readAt ? 'notice-dot read' : 'notice-dot'} /><span><strong>{item.message}</strong><small>{ticketCode(item.ticketId)} · {formatDate(item.createdAt)}</small></span><ArrowRight size={16} />
        </button>)}</div></> : <Empty title="You’re all caught up" />}
  </Modal>;
}

function Desk({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [revision, setRevision] = useState(0);
  const [hash, setHash] = useState('');
  const [modal, setModal] = useState<'new' | 'notifications' | 'search' | 'account'>();
  const [mobile, setMobile] = useState(false);
  const [keyword, setKeyword] = useState('');
  const { resolvedTheme, setTheme } = useTheme();
  const reload = useCallback(() => setRevision(value => value + 1), []);
  const readOnly = Boolean(user.readOnly);
  const settings = useResource<Settings>('/settings', revision);
  const notices = useResource<{ unread: number }>('/notifications', revision);
  useEffect(() => {
    const sync = () => { setHash(window.location.hash.slice(1)); setMobile(false); };
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setModal('search'); }
    };
    sync();
    window.addEventListener('hashchange', sync);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('hashchange', sync); window.removeEventListener('keydown', key); };
  }, []);
  useEffect(() => {
    const origin = process.env.NEXT_PUBLIC_REALTIME_ORIGIN;
    const connection = { addTrailingSlash: false, transports: ['websocket', 'polling'], tryAllTransports: true };
    const controller = new AbortController();
    const socket = origin ? io(origin, {
      ...connection,
      auth: submit => {
        void api<{ token: string }>('/auth/realtime', { signal: controller.signal })
          .then(result => { if (!controller.signal.aborted) submit({ token: result.token }); })
          .catch(() => { if (!controller.signal.aborted) submit({ token: '' }); });
      },
    }) : io(connection);
    socket.on('connect', reload);
    socket.on('ticket:updated', reload);
    socket.on('notifications:updated', reload);
    socket.on('disconnect', reason => { if (reason === 'io server disconnect') reload(); });
    const focus = () => {
      reload();
      if (!socket.active && !socket.connected) socket.connect();
    };
    const timer = window.setInterval(() => {
      if (!document.hidden && (!readOnly || !socket.connected)) focus();
    }, 60_000);
    window.addEventListener('focus', focus);
    return () => { controller.abort(); socket.close(); window.clearInterval(timer); window.removeEventListener('focus', focus); };
  }, [readOnly, reload]);
  const sessionExpired = settings?.error instanceof ApiError && settings.error.status === 401;
  useEffect(() => { if (sessionExpired) onLogout(); }, [sessionExpired, onLogout]);

  const [path, rawQuery = ''] = (hash || 'overview').split('?');
  const [section, id] = path.split('/');
  const searchParams = new URLSearchParams(rawQuery);
  const employee = user.role === 'employee';
  const admin = user.role === 'admin';
  const nav = navigation.filter(item => !employee || item.id !== 'analytics');
  const label = [...nav, ...(admin ? management : [])].find(item => item.id === section)?.label ?? 'Overview';
  const openTicket = (id: number) => go('tickets/' + id);
  const openArticle = (id: string) => go('knowledge/' + id);
  const openNew = readOnly ? undefined : () => setModal('new');
  const close = () => setModal(undefined);
  const refresh = { revision, reload };
  let content: ReactNode;
  if (section === 'tickets') {
    content = id && /^\d+$/.test(id) ? <TicketDetail key={id} id={Number(id)} user={user} {...refresh} /> :
      <TicketsPage key={rawQuery} {...refresh} create={openNew} open={openTicket} initialAssignment={searchParams.get('assignment') ?? ''} initialSearch={searchParams.get('q') ?? ''} />;
  } else if (section === 'knowledge') {
    content = <Knowledge key={id ?? 'knowledge'} user={user} articleId={id} open={openArticle} {...refresh} />;
  } else if (section === 'users' && admin) {
    content = <UsersPage user={user} {...refresh} />;
  } else if (section === 'settings' && admin) {
    content = <SettingsPage {...refresh} />;
  } else if (section === 'audit' && admin) {
    content = <AuditPage open={openTicket} {...refresh} />;
  } else {
    content = <Dashboard key={label} user={user} {...refresh} openTicket={openTicket} create={openNew} analyticsOnly={!employee && section === 'analytics'} />;
  }

  async function signOut() {
    try {
      await api('/auth/logout', { method: 'POST' });
      onLogout();
    } catch (error) { toast.error(message(error)); }
  }

  return <div className="workspace">
    <a className="skip-link" href="#workspace-main" onClick={event => { event.preventDefault(); document.getElementById('workspace-main')?.focus(); }}>Skip to content</a>
    {mobile && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobile(false)} />}
    <aside className={'sidebar' + (mobile ? ' sidebar-open' : '')}>
      <div className="sidebar-brand"><Brand /><button className="icon-button mobile-close" aria-label="Close menu" onClick={() => setMobile(false)}><X size={19} /></button></div>
      <div className="workspace-identity"><span className="workspace-mark">{(settings?.data?.workspace ?? 'ResolveDesk').slice(0, 1).toUpperCase()}</span>
        <div><strong>{settings?.data?.workspace ?? 'ResolveDesk'}</strong><small>{employee ? 'Employee portal' : 'IT Operations'}</small></div></div>
      <nav aria-label="Main navigation"><div className="nav-label">Workspace</div>
        {nav.map(({ id, label, icon: Icon }) => <a key={id} href={'#' + id} className={'nav-link' + (section === id ? ' nav-active' : '')} aria-current={section === id ? 'page' : undefined}>
          <Icon size={17} strokeWidth={1.8} />{label}</a>)}
        {admin && <><div className="nav-label admin-label">Administration</div>{management.map(({ id, label, icon: Icon }) =>
          <a key={id} href={'#' + id} className={'nav-link' + (section === id ? ' nav-active' : '')} aria-current={section === id ? 'page' : undefined}><Icon size={17} strokeWidth={1.8} />{label}</a>)}</>}
      </nav>
      <div className="sidebar-bottom">
        <a className="nav-link" href="/api/docs" target="_blank" rel="noreferrer"><LifeBuoy size={17} strokeWidth={1.8} />API documentation</a>
        <button className="profile" onClick={() => setModal('account')} aria-label="Account menu"><Avatar name={user.name} color={0} /><span><strong>{user.name}</strong><small>{roleName[user.role]}</small></span><ChevronsUpDown size={15} /></button>
      </div>
    </aside>
    <div className="workspace-content">
      <header className="topbar"><div className="breadcrumbs">
        <button className="icon-button mobile-menu" aria-label="Open navigation" aria-expanded={mobile} onClick={() => setMobile(true)}><Menu size={21} /></button>
        <span>Workspace</span><span className="breadcrumb-divider">/</span><strong>{label}</strong></div>
        <div className="top-actions">
          <button className="global-search" onClick={() => { setKeyword(''); setModal('search'); }} aria-label="Quick search"><Search size={16} /><span>Search tickets…</span><kbd><Command size={11} /> K</kbd></button>
          <button className="icon-button theme-button" aria-label="Toggle colour theme" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}><Sun className="theme-sun" size={18} /><Moon className="theme-moon" size={18} /></button>
          <button className="icon-button top-bell" aria-label={notices?.data?.unread ? 'Notifications (' + notices.data.unread + ' unread)' : 'Notifications'} onClick={() => setModal('notifications')}>
            <Bell size={18} />{Boolean(notices?.data?.unread) && <i />}</button>
          <button className="header-account" aria-label="Open account" onClick={() => setModal('account')}><Avatar name={user.name} color={0} /><ChevronDown size={13} /></button>
        </div>
      </header>
      <main className="main-content" id="workspace-main" tabIndex={-1}>
        {readOnly && <p className="demo-banner">Public demo · read-only access</p>}{content}
      </main>
    </div>
    {modal === 'new' && <NewTicket close={close} created={id => { close(); reload(); openTicket(id); }} />}
    {modal === 'notifications' && <Notices {...refresh} close={close} open={openTicket} readOnly={readOnly} />}
    {modal === 'search' && <Modal title="Search tickets" description="Find a request by its title, description or ticket ID." onClose={close}>
      <form className="form-stack" onSubmit={event => { event.preventDefault(); go('tickets?' + new URLSearchParams({ q: keyword.trim() })); close(); }}>
        <label>Search term<input type="search" value={keyword} onChange={e => setKeyword(e.target.value)} maxLength={180} placeholder="e.g. VPN or RD-0021" required /></label>
        <div className="form-actions"><Button><Search size={16} />Search</Button></div>
      </form></Modal>}
    {modal === 'account' && <Modal title={user.name} description={user.email + ' · ' + roleName[user.role]} onClose={close}>
      <div className="form-actions"><Button variant="secondary" onClick={() => void signOut()}><LogOut size={16} />Sign out</Button></div></Modal>}
  </div>;
}

export function Workspace() {
  const [user, setUser] = useState<User | null>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<Error>();
  const signOut = useCallback(() => { setUser(null); window.history.replaceState(null, '', window.location.pathname); }, []);
  useEffect(() => {
    const controller = new AbortController();
    api<User>('/auth/me', { signal: controller.signal }).then(setUser).catch((error: Error) => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) setUser(null);
      else setError(error);
    });
    return () => controller.abort();
  }, [attempt]);
  if (error) return <main className="entry-status"><Brand /><ErrorState error={error} retry={() => { setError(undefined); setAttempt(value => value + 1); }} /></main>;
  if (user === undefined) return <main className="entry-status"><Brand /><section className="panel"><Skeleton rows={3} /></section></main>;
  return user ? <Desk key={user.id} user={user} onLogout={signOut} /> : <Login onLogin={setUser} />;
}
