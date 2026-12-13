'use client';
import { ArrowUpRight } from 'lucide-react';
import { ticketCode, shortDate, type Ticket } from '@/lib/client';
import { Avatar, Badge, Empty } from './common';

export function TicketTable({ tickets, onOpen }: { tickets: Ticket[]; onOpen: (id: number) => void }) {
  if (!tickets.length) return <Empty title="No tickets found" detail="Try adjusting your filters or create a new ticket." />;
  return <div className="table-scroll"><table className="ticket-table"><thead><tr><th>Ticket</th><th>Status</th><th>Priority</th><th>Assignee</th><th>Updated</th><th aria-label="Open ticket" /></tr></thead>
    <tbody>{tickets.map(ticket => <tr key={ticket.id}>
      <td><button className="ticket-name" onClick={() => onOpen(ticket.id)}><span>{ticket.title}</span><small>{ticketCode(ticket.id)} <span>·</span> {ticket.category}</small></button></td>
      <td><Badge value={ticket.status} /></td><td><Badge value={ticket.priority} /></td>
      <td>{ticket.assigneeName ? <span className="person"><Avatar name={ticket.assigneeName} />{ticket.assigneeName}</span> : <span className="muted">Unassigned</span>}</td>
      <td className="muted nowrap">{shortDate(ticket.updatedAt)}</td>
      <td><button className="icon-button table-open" aria-label={'Open ' + ticketCode(ticket.id)} onClick={() => onOpen(ticket.id)}><ArrowUpRight size={16} /></button></td>
    </tr>)}</tbody></table></div>;
}
