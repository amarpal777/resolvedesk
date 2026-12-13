'use client';
import { useState } from 'react';
import { Activity, ArrowDownRight, ArrowRight, ArrowUpRight, CalendarDays, CheckCircle2, ChevronDown, CircleAlert, Clock3, Inbox, Plus, Ticket as TicketIcon } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDate, query, ratio, shortDate, useResource, type Analytics, type Page, type Ticket, type User } from '@/lib/client';
import { statusName, type Status } from '@/shared/domain';
import { Empty, ErrorState, PageHeading, Skeleton } from './common';
import { TicketTable } from './ticket-table';
import { Button } from './ui/button';

const palette: Record<Status, string> = { open: '#148867', in_progress: '#79baa8', waiting: '#ecd17d', resolved: '#b7d6cc', closed: '#e3e9e7' };

function Metrics({ data, employee, days }: { data: Analytics; employee: boolean; days: number }) {
  const cards = [
    { label: employee ? 'My active tickets' : 'Active tickets', value: data.open, icon: TicketIcon, tone: 'green', detail: employee ? 'Requests awaiting resolution' : data.unassigned + ' unassigned', action: !employee },
    { label: 'Resolved tickets', value: data.resolved, icon: CheckCircle2, tone: 'blue', detail: 'Last ' + days + ' days', action: false },
    { label: 'SLA compliance', value: ratio(data.met, data.resolved), icon: Activity, tone: 'purple', detail: data.met + ' of ' + data.resolved + ' within SLA', action: false },
    { label: 'Overdue tickets', value: data.overdue, icon: Clock3, tone: 'orange', detail: data.overdue ? 'Require attention' : 'No active SLA breaches', action: false },
  ];
  return <div className="metric-grid">{cards.map(({ label, value, icon: Icon, tone, detail, action }) =>
    <div className="metric-card" key={label}><div className="metric-top"><span className={'metric-icon tone-' + tone}><Icon size={18} strokeWidth={1.9} /></span>
      {action && <a href="#tickets?assignment=unassigned" className="metric-link" aria-label="View unassigned tickets"><ArrowUpRight size={16} /></a>}</div>
      <div className="metric-label">{label}</div><div className="metric-value">{value}</div>
      <div className="metric-detail">{tone === 'orange' && data.overdue > 0 ? <CircleAlert size={13} /> : null}{detail}</div>
    </div>)}</div>;
}
function Volume({ data, days }: { data: Analytics; days: number }) {
  const [visible, setVisible] = useState({ created: true, resolved: true });
  return <section className="panel chart-card" aria-labelledby="volume-heading">
    <div className="panel-heading"><div><h2 id="volume-heading">Ticket volume</h2><p>Requests created and resolved over time</p></div>
      <div className="chart-legend">{(['created', 'resolved'] as const).map(key => <button key={key}
        aria-pressed={visible[key]} onClick={() => setVisible(previous => ({ ...previous, [key]: !previous[key] }))}><i className={'legend-' + key} />{key}</button>)}</div></div>
    <div className="volume-chart"><ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
      <AreaChart data={data.volume} margin={{ top: 14, right: 8, bottom: 0, left: -24 }} accessibilityLayer>
        <defs><linearGradient id="created-gradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#35a886" stopOpacity={.27} /><stop offset="100%" stopColor="#35a886" stopOpacity={.025} /></linearGradient></defs>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 5" />
        <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={days > 30 ? 26 : 16} axisLine={false} tickLine={false} tickMargin={11} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
        <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} />
        <Tooltip labelFormatter={value => shortDate(String(value))} contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, color: 'var(--ink)' }} />
        <Area hide={!visible.created} name="Created" dataKey="created" type="monotone" stroke="#178668" strokeWidth={2.4} fill="url(#created-gradient)" isAnimationActive={false} />
        <Area hide={!visible.resolved} name="Resolved" dataKey="resolved" type="monotone" stroke="#8da5a0" strokeWidth={2} strokeDasharray="5 5" fill="none" isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer></div>
  </section>;
}
function Distribution({ data }: { data: Analytics }) {
  const total = data.status.reduce((sum, item) => sum + item.value, 0);
  return <section className="panel chart-card" aria-labelledby="distribution-heading">
    <div className="panel-heading"><div><h2 id="distribution-heading">Tickets by status</h2><p>Current distribution across the queue</p></div></div>
    {total ? <div className="distribution">
      <div className="donut"><ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
        <PieChart accessibilityLayer><Pie data={data.status} dataKey="value" nameKey="name" innerRadius="73%" outerRadius="97%" paddingAngle={3} stroke="none" isAnimationActive={false}>
          {data.status.map(item => <Cell key={item.name} fill={palette[item.name]} />)}
        </Pie><Tooltip formatter={(value, name) => [value, statusName[name as Status]]} contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8 }} /></PieChart>
      </ResponsiveContainer><div className="donut-label"><strong>{total}</strong><span>Total tickets</span></div></div>
      <div className="status-legend">{data.status.map(item => <div key={item.name}><i style={{ background: palette[item.name] }} /><span>{statusName[item.name]}</span><b>{item.value}</b></div>)}</div>
    </div> : <Empty title="No ticket activity yet" />}
  </section>;
}

export function Dashboard({ user, revision, reload, openTicket, create, analyticsOnly = false }: {
  user: User; revision: number; reload: () => void; openTicket: (id: number) => void;
  create?: () => void; analyticsOnly?: boolean;
}) {
  const [days, setDays] = useState(14);
  const employee = user.role === 'employee';
  const resource = useResource<Analytics>(query('/analytics', { days }), revision);
  const recent = useResource<Page<Ticket>>(analyticsOnly ? null : '/tickets?limit=5', revision);
  const data = resource?.data;
  return <>
    <PageHeading title={analyticsOnly ? 'Analytics' : employee ? 'My support overview' : user.role === 'engineer' ? 'Support overview' : 'Service desk overview'}
      description={analyticsOnly ? 'Measure queue activity, SLA performance and resolution times.' : employee ? 'Track your requests and get help from the service desk.' : 'Monitor ticket activity, service levels and your support queue.'}
      action={<div className="heading-actions"><label className="date-select"><CalendarDays size={16} /><select aria-label="Reporting period" value={days} onChange={e => setDays(Number(e.target.value))}>
        {[7, 14, 30, 90].map(value => <option key={value} value={value}>Last {value} days</option>)}
      </select><ChevronDown size={14} /></label>{!analyticsOnly && create && <Button onClick={create}><Plus size={17} />New ticket</Button>}</div>} />
    {resource?.error ? <ErrorState error={resource.error} retry={reload} /> : !data ? <section className="panel"><Skeleton rows={5} /></section> : <>
      <Metrics data={data} employee={employee} days={days} />
      {user.role === 'engineer' && !analyticsOnly && <a className="engineer-shortcut" href="#tickets?assignment=mine"><Inbox size={17} /> Open my assigned queue <ArrowRight size={15} /></a>}
      <div className="chart-grid"><Volume data={data} days={days} /><Distribution data={data} /></div>
      {analyticsOnly && <section className="panel">
        <div className="panel-heading"><div><h2>Engineer performance</h2><p>{data.resolved ? 'Average resolution across the queue: ' + data.avgHours.toFixed(1) + ' hours' : 'No resolved tickets during this period'}</p></div><ArrowDownRight size={18} /></div>
        {data.engineers.length ? <div className="table-scroll"><table><thead><tr><th>Engineer</th><th>Resolved</th><th>Average resolution</th><th>SLA compliance</th></tr></thead>
          <tbody>{data.engineers.map(person => <tr key={person.id}><td>{person.name}</td><td>{person.resolved}</td><td>{person.avgHours.toFixed(1)} hours</td><td>{ratio(person.met, person.resolved)}</td></tr>)}</tbody></table></div> : <Empty title="No engineer results" />}
      </section>}
    </>}
    {!analyticsOnly && <section className="panel" aria-labelledby="recent-heading">
      <div className="panel-heading recent-heading"><div><h2 id="recent-heading">Recent tickets</h2><p>Latest activity in {employee ? 'your requests' : 'the service desk'}</p></div>
        <Button asChild variant="secondary"><a href="#tickets">View all tickets <ArrowRight size={15} /></a></Button></div>
      {recent?.error ? <ErrorState error={recent.error} retry={reload} /> : recent?.data ?
        <TicketTable tickets={recent.data.items} onOpen={openTicket} /> : <Skeleton />}
      {recent?.data?.items[0] && <div className="table-footnote">Last activity {formatDate(recent.data.items[0].updatedAt)}</div>}
    </section>}
  </>;
}
