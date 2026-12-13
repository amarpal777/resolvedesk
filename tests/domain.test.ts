import { nextSlaRunAt } from '../api/sla';
import { vi } from 'vitest';
import { reportError } from '../api/http';
import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../api/auth';
import { canReadTicket, slaDue, transitions } from '../shared/domain';

describe('service desk policies', () => {
  it('restricts employee ticket access to the requester', () => {
    expect(canReadTicket('employee', 'me', 'someone')).toBe(false);
    expect(canReadTicket('employee', 'me', 'me')).toBe(true);
    expect(canReadTicket('engineer', 'me', 'someone')).toBe(true);
  });
  it('keeps closed tickets terminal and allows reopening a resolution', () => {
    expect(transitions.closed).toEqual([]);
    expect(transitions.resolved).toContain('open');
    expect(transitions.open).not.toContain('closed');
  });
  it('measures SLA deadlines in elapsed minutes', () => {
    expect(slaDue(new Date('2026-03-29T00:30:00Z'), 120).toISOString()).toBe('2026-03-29T02:30:00.000Z');
  });
  it('salts passwords independently and verifies them securely', async () => {
    const password = 'our temporary example passphrase';
    const first = await hashPassword(password);
    expect(first).not.toEqual(await hashPassword(password));
    expect(await verifyPassword(password, first)).toBe(true);
    expect(await verifyPassword('different password', first)).toBe(false);
    expect(await verifyPassword(password, 'malformed')).toBe(false);
  });
});

it('logs driver codes without SQL or bound values', () => {
  const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const cause = Object.assign(new Error('Private row detail'), { code: '23505' });
    reportError('Database operation failed', new Error('Bound query values', { cause }));
    expect(logger).toHaveBeenCalledExactlyOnceWith('Database operation failed', { code: '23505' });
  } finally {
    logger.mockRestore();
  }
});

it('schedules future SLA deadlines and past-due retries in the next minute bucket', () => {
  expect(nextSlaRunAt(120000, 1000)).toBe(180000);
  expect(nextSlaRunAt(121000, 1000)).toBe(180000);
  expect(nextSlaRunAt(50000, 100000)).toBe(120000);
});
