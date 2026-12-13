import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { hashPassword } from '../auth';
import { connect } from './index';
import { reportError } from '../http';
import { articles, audit, comments, notifications, settings, tickets, users } from './schema';
import { defaultSla, priorities, slaDue, type Role, type Status } from '../../shared/domain';

const env = z.object({ DATABASE_URL: z.url(), DEMO_PASSWORD: z.string().min(12).max(128) }).parse(process.env);
const { db, pool } = connect(env.DATABASE_URL);
const accounts: { email: string; name: string; role: Role }[] = [
  { email: 'admin@resolvedesk.test', name: 'Alex Morgan', role: 'admin' },
  { email: 'engineer@resolvedesk.test', name: 'Jordan Lee', role: 'engineer' },
  { email: 'employee@resolvedesk.test', name: 'Sam Rivera', role: 'employee' },
  { email: 'priya@resolvedesk.test', name: 'Priya Shah', role: 'engineer' },
  { email: 'lena@resolvedesk.test', name: 'Lena Park', role: 'employee' },
  { email: 'oliver@resolvedesk.test', name: 'Oliver Walsh', role: 'employee' },
  { email: 'mia@resolvedesk.test', name: 'Mia Jackson', role: 'employee' },
];
const examples = [
  ['VPN connection fails after macOS update', 'Network', 'GlobalProtect shows an authentication error after installing the latest macOS patch. The error also occurs on a mobile hotspot.'],
  ['Unable to access the finance shared drive', 'Access', 'The Finance shared drive returns access denied on managed devices. Access was working before the department transfer.'],
  ['Replacement laptop for new starter', 'Hardware', 'Please prepare a managed laptop and USB-C docking station for the new analyst starting on Monday.'],
  ['Microsoft Teams audio keeps dropping', 'Software', 'Microphone audio drops after a few minutes in calls. This occurs with both the built-in mic and a USB headset.'],
  ['Suspicious sign-in alert on company account', 'Security', 'A sign-in notification appeared for a location I do not recognise. I denied the prompt and disconnected my work device.'],
  ['Request access to the design workspace', 'Access', 'Please add my account to the Product Design workspace with editor permissions. The design lead approved access.'],
  ['Office Wi-Fi disconnects in meeting rooms', 'Network', 'Managed laptops lose the office wireless connection in the east meeting rooms around midday.'],
  ['External monitor flickers on USB-C dock', 'Hardware', 'Both displays behave normally when connected directly. Flickering starts when the dock is connected.'],
  ['Install reporting tools for quarterly close', 'Software', 'Quarterly close requires the current approved versions of the reporting and spreadsheet add-ins.'],
  ['Rotate an expired service integration key', 'Security', 'The scheduled report stopped refreshing after the integration credential expired. Please coordinate the replacement with Finance.'],
  ['Update directory listing for department move', 'Other', 'My line manager and office floor changed after the recent move. The company directory still shows the previous details.'],
  ['Shared calendar permissions need review', 'Access', 'New team members cannot view the Operations shared calendar. Existing members still have access.'],
] as const;
const articleExamples = [
  ['Reconnect to the company VPN', 'Network', '1. Check that another website loads on your current network.\n\n2. Open the managed VPN client and disconnect.\n\n3. Reconnect and complete the company sign-in prompt.\n\n4. If the error persists, open a ticket with the client version, timestamp and error message.'],
  ['Set up multifactor authentication', 'Security', 'Open the company identity portal and select Security info. Choose Add sign-in method, register your approved authenticator and complete the test prompt. Contact the desk if you no longer have your registered device.'],
  ['Request access to a shared resource', 'Access', 'Create an Access ticket with the exact resource name, business reason, permission level and the owner who approved the request. Avoid including passwords or access tokens.'],
  ['Troubleshoot a USB-C docking station', 'Hardware', 'Disconnect the cable and power supply for thirty seconds. Reconnect power, then the cable. Check a direct monitor connection to isolate the issue and include the dock model in your ticket.'],
  ['Update approved applications on your device', 'Software', 'Open the company software centre, select Updates and install pending items. Save your work before restarting the device. If an update repeatedly fails, include its version and error code in a ticket.'],
  ['Report a suspicious email or sign-in', 'Security', 'Use the mail client’s Report phishing action. If a sign-in prompt looks unfamiliar, deny it and contact the service desk. Include the time of the alert and whether you approved any prompts.'],
] as const;

try {
  const passwordHash = await hashPassword(env.DEMO_PASSWORD);
  const seeded = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(741019)`);
    const [exists] = await tx.select({ id: users.id }).from(users).where(eq(users.email, accounts[0].email));
    if (exists) return 'already seeded';
    const [otherAccount] = await tx.select({ id: users.id }).from(users).limit(1);
    if (otherAccount) return 'contains users';
    const people = await tx.insert(users).values(accounts.map(account => ({ ...account, passwordHash }))).returning();
    const byEmail = Object.fromEntries(people.map(person => [person.email, person.id]));
    const [admin, engineer, employee, priya, lena, oliver, mia] = accounts.map(account => byEmail[account.email]);
    await tx.insert(settings).values({ id: 1, workspace: 'ResolveDesk', slaMinutes: defaultSla }).onConflictDoNothing();
    const requester = [employee, lena, oliver, mia];
    const staff = [engineer, priya, admin];
    const queueOrder: Status[] = ['open', 'in_progress', 'open', 'waiting', 'open', 'in_progress', 'closed'];
    const now = new Date();
    const dayOffsets = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 19, 22, 25, 29];
    const batch = dayOffsets.flatMap((day, dayIndex) => Array.from({ length: [5, 3, 6, 4, 7, 3, 5][dayIndex % 7] }, (_, sequence) => {
      const i = dayIndex * 7 + sequence;
      const [title, category, description] = examples[(dayIndex < 3 ? [0, 5, 8][dayIndex] + sequence : i) % examples.length];
      const priority = priorities[(i + 1) % priorities.length];
      const createdAt = new Date(now.getTime() - (day * 24 + sequence * 0.7 + 0.2) * 3600000);
      const status: Status = day < 3 || i % 10 === 0 ? queueOrder[i % queueOrder.length] : i % 5 === 0 ? 'closed' : 'resolved';
      const isResolved = status === 'resolved' || status === 'closed';
      const dueAt = slaDue(createdAt, defaultSla[priority]);
      const resolvedAt = isResolved ? new Date(Math.min(now.getTime(), createdAt.getTime() + (i % 4 === 0 ? 1.25 : 0.36) * defaultSla[priority] * 60000)) : null;
      return { title, category, description, priority, status, requesterId: requester[i % requester.length],
        assigneeId: status === 'open' && i % 3 === 0 ? null : staff[i % staff.length], createdAt, dueAt, resolvedAt,
        updatedAt: resolvedAt ?? createdAt, resolvedById: isResolved ? staff[i % staff.length] : null, resolution: isResolved ? 'The support engineer confirmed service was restored and documented the outcome with the requester.' : null };
    }));
    const inserted = await tx.insert(tickets).values(batch.reverse()).returning();
    await tx.insert(audit).values(inserted.map(ticket => ({ ticketId: ticket.id, actorId: ticket.requesterId, action: 'ticket.created', createdAt: ticket.createdAt })));
    const current = inserted.at(-1)!;
    await tx.insert(comments).values([
      { ticketId: current.id, authorId: current.requesterId, body: 'The issue reproduces after a reboot and when switching networks.' },
      { ticketId: current.id, authorId: engineer, body: 'Check whether the current client profile was refreshed by device management after the macOS update.', internal: true },
    ]);
    await tx.insert(notifications).values({ ticketId: current.id, userId: admin, message: 'VPN connection issue needs triage' });
    await tx.insert(articles).values(articleExamples.map(([title, category, body]) => ({ title, category, body, published: true, authorId: engineer })));
    console.log('Seeded ' + inserted.length + ' tickets and ' + articleExamples.length + ' articles.');
    return 'seeded';
  });
  if (seeded === 'already seeded') console.log('Demo data already exists.');
  if (seeded === 'contains users') {
    console.error('Use an empty application database to seed demo data.');
    process.exitCode = 1;
  }
} catch (error) {
  reportError('Database command failed', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
