import test from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import { analyticsFilterSchema } from '../validators/schemas';
import { HybridRateLimitStore } from '../lib/rateLimitStore';
import { requireAuth, requireRole } from '../middleware/auth';
import { escapePostgrestSearch, sanitizeSpreadsheetCell } from '../lib/sanitize';
import type { AuthUser } from '../types/domain';

const teamUser: AuthUser = {
  id: '33333333-3333-4333-8333-333333333333',
  email: 'team@example.com',
  fullName: 'Team Member',
  role: 'team',
  isActive: true,
};

test('analyticsFilterSchema validates departureId batch filter and rejects invalid sort/UUIDs', () => {
  const valid = analyticsFilterSchema.safeParse({
    search: '19122026001',
    destination: 'Ladakh',
    packageId: '55555555-5555-4555-8555-555555555555',
    departureId: '66666666-6666-4666-8666-666666666666',
    page: 1,
    pageSize: 50,
    sortBy: 'created_at',
    sortDir: 'desc',
  });
  assert.equal(valid.success, true);

  assert.equal(
    analyticsFilterSchema.safeParse({ departureId: 'not-a-uuid' }).success,
    false
  );
  assert.equal(
    analyticsFilterSchema.safeParse({ sortBy: 'booking_code; DROP TABLE bookings;--' }).success,
    false
  );
  assert.equal(
    analyticsFilterSchema.safeParse({ pageSize: 5000 }).success,
    false
  );
});

test('HybridRateLimitStore enforces per-window limits and resets cleanly', async () => {
  const store = new HybridRateLimitStore('test-suite');
  store.init({ windowMs: 60_000 } as never);
  assert.equal(store.isDistributed, false);

  const first = await store.increment('u:1:127.0.0.1');
  const second = await store.increment('u:1:127.0.0.1');
  assert.equal(first.totalHits, 1);
  assert.equal(second.totalHits, 2);

  await store.decrement('u:1:127.0.0.1');
  const third = await store.increment('u:1:127.0.0.1');
  assert.equal(third.totalHits, 2);

  await store.resetKey('u:1:127.0.0.1');
  const afterReset = await store.increment('u:1:127.0.0.1');
  assert.equal(afterReset.totalHits, 1);
});

test('analytics and export endpoints reject unauthenticated and unauthorized roles', async () => {
  let errStatus: number | undefined;
  await requireAuth({ headers: {} } as Request, {} as Response, (err?: unknown) => {
    errStatus = (err as { statusCode?: number })?.statusCode;
  });
  assert.equal(errStatus, 401);

  let roleStatus: number | undefined;
  requireRole('owner', 'manager')(
    { authUser: teamUser } as Request,
    {} as Response,
    (err?: unknown) => {
      roleStatus = (err as { statusCode?: number })?.statusCode;
    }
  );
  assert.equal(roleStatus, 403);
});

test('sanitizes SQL/PostgREST injection and XSS/formula payloads in analytics search and exports', () => {
  const sqli = escapePostgrestSearch("'; DROP TABLE bookings; --");
  assert.ok(!sqli.includes(';'));
  assert.ok(!sqli.includes("'"));

  const xssFormula = sanitizeSpreadsheetCell('=HYPERLINK("javascript:alert(1)")');
  assert.ok(xssFormula.startsWith("'=HYPERLINK"));
});
