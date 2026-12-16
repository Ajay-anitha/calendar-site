import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  addPendingHolidays,
  getPublicApprovedHolidays,
} from '../server/db/holidayStore.js';
import { createApp } from '../server/index.js';
import { FALLBACK_APPROVED_HOLIDAYS, buildInitialLeaveMap } from '../src/data/leaveDates.js';
import {
  MAX_YEAR,
  MIN_YEAR,
  applyAdminOverrides,
  buildMonthGrid,
  getDaysInMonth,
  getDaysInYear,
  getMonthlyLeaveDetails,
  getMonthlySummary,
  getYearlySummary,
} from '../src/utils/calendarUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DB_PATH = path.resolve(__dirname, '../server/data/holidays-db.json');

test('Calendar 2026-2050: weekend rules, leap years, and duplicate-free festival names', () => {
  const baseMap = buildInitialLeaveMap(MIN_YEAR, MAX_YEAR, FALLBACK_APPROVED_HOLIDAYS);

  for (let year = MIN_YEAR; year <= MAX_YEAR; year += 1) {
    const yearSummary = getYearlySummary(year, baseMap);
    const expectedYearDays = getDaysInYear(year);
    assert.equal(
      yearSummary.workingDays + yearSummary.leaveDays,
      expectedYearDays,
      `Year ${year} total days mismatch`
    );

    for (let month = 0; month < 12; month += 1) {
      const daysInMonth = getDaysInMonth(year, month);
      const grid = buildMonthGrid(year, month);
      assert.equal(grid.length % 7, 0);

      const monthSummary = getMonthlySummary(year, month, baseMap);
      assert.equal(
        monthSummary.workingDays + monthSummary.leaveDays,
        daysInMonth,
        `Month ${year}-${month + 1} total days mismatch`
      );

      const details = getMonthlyLeaveDetails(year, month, baseMap);
      assert.equal(details.length, monthSummary.leaveDays);

      // Verify no duplicate dates in Leave Details
      const uniqueDates = new Set(details.map((d) => d.dateKey));
      assert.equal(uniqueDates.size, details.length);
    }
  }

  // Deepavali 2026 falls on Sunday Nov 8: must appear once with festival name
  const nov2026Details = getMonthlyLeaveDetails(2026, 10, baseMap);
  const nov8Entries = nov2026Details.filter((d) => d.dateKey === '2026-11-08');
  assert.equal(nov8Entries.length, 1);
  assert.equal(nov8Entries[0].reason, 'Deepavali');
});

test('Admin overrides take highest priority over Sundays, 2nd/4th Saturdays, and festivals', () => {
  const baseMap = buildInitialLeaveMap(MIN_YEAR, MAX_YEAR, FALLBACK_APPROVED_HOLIDAYS);
  const overrides = {
    '2026-12-06': { status: 'working' }, // Sunday -> Working
    '2026-12-12': { status: 'working' }, // 2nd Saturday -> Working
    '2026-12-25': { status: 'working' }, // Christmas -> Working
    '2026-12-03': { status: 'leave', reason: 'Admin Special Leave' }, // Working -> Leave
  };

  const effMap = applyAdminOverrides(baseMap, overrides);
  assert.equal(effMap.get('2026-12-06'), undefined);
  assert.equal(effMap.get('2026-12-12'), undefined);
  assert.equal(effMap.get('2026-12-25'), undefined);
  assert.equal(effMap.get('2026-12-03'), 'Admin Special Leave');
});

test('Backend API: public read, Admin auth enforcement, overrides, and holiday approval', async () => {
  const backupDb = fs.existsSync(DB_PATH) ? fs.readFileSync(DB_PATH, 'utf8') : null;
  if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);

  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Public read works without login
    const pubRes = await fetch(`${baseUrl}/api/holidays/approved`);
    assert.equal(pubRes.status, 200);
    const pubData = await pubRes.json();
    assert.equal(pubData.approvedHolidays.length, 23);

    // 2. Unauthenticated Admin endpoints must return 401
    const unauthOverride = await fetch(`${baseUrl}/api/admin/overrides/2026-12-06`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'working' }),
    });
    assert.equal(unauthOverride.status, 401);

    const unauthReview = await fetch(`${baseUrl}/api/admin/holidays/review`);
    assert.equal(unauthReview.status, 401);

    // 3. Invalid login rejected
    const badLogin = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    // 4. Valid Admin login succeeds
    const goodLogin = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    });
    assert.equal(goodLogin.status, 200);
    const { token } = await goodLogin.json();
    assert.ok(token);

    // 5. Authenticated Admin override persists to shared DB
    const authOverride = await fetch(`${baseUrl}/api/admin/overrides/2026-12-06`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ status: 'working' }),
    });
    assert.equal(authOverride.status, 200);

    const pubAfterOverride = await (await fetch(`${baseUrl}/api/holidays/approved`)).json();
    assert.equal(pubAfterOverride.adminOverrides['2026-12-06'].status, 'working');

    // 6. Pending holiday approval + duplicate prevention
    addPendingHolidays([
      {
        date: '2027-01-15',
        year: 2027,
        name: 'Pongal',
        sourceNotification: 'G.O.(Ms.) No. 613',
      },
    ]);
    const revData = await (
      await fetch(`${baseUrl}/api/admin/holidays/review`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    assert.equal(revData.pendingHolidays.length, 1);

    const pendingId = revData.pendingHolidays[0].id;
    const approveRes = await fetch(
      `${baseUrl}/api/admin/holidays/${encodeURIComponent(pendingId)}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ date: '2027-01-15', name: 'Pongal' }),
      }
    );
    assert.equal(approveRes.status, 200);

    const pubFinal = getPublicApprovedHolidays();
    assert.ok(pubFinal.approvedHolidays.some((h) => h.date === '2027-01-15' && h.name === 'Pongal'));

    // 7. Admin credentials update: salted scrypt hash, old credentials rejected, new accepted
    const wrongCurrentRes = await fetch(`${baseUrl}/api/admin/credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        currentPassword: 'wrong-password',
        newUsername: 'superadmin',
        newPassword: 'newSecurePassword1',
        confirmNewPassword: 'newSecurePassword1',
      }),
    });
    assert.equal(wrongCurrentRes.status, 400);

    const changeCredsRes = await fetch(`${baseUrl}/api/admin/credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        currentPassword: 'admin123',
        newUsername: 'officeadmin',
        newPassword: 'newSecurePassword1',
        confirmNewPassword: 'newSecurePassword1',
      }),
    });
    assert.equal(changeCredsRes.status, 200);

    // Ensure DB stores hashed password, never plain text, and review endpoint omits it
    const rawDbText = fs.readFileSync(DB_PATH, 'utf8');
    assert.equal(rawDbText.includes('newSecurePassword1'), false);
    const revAfterCreds = await (
      await fetch(`${baseUrl}/api/admin/holidays/review`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    assert.equal(revAfterCreds.adminCredentials, undefined);

    // Old credentials must fail, new credentials must succeed
    const oldLogin = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'officeadmin', password: 'newSecurePassword1' }),
    });
    assert.equal(newLogin.status, 200);

    // 8. Logout invalidates token
    await fetch(`${baseUrl}/api/admin/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const afterLogout = await fetch(`${baseUrl}/api/admin/holidays/review`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(afterLogout.status, 401);
  } finally {
    server.close();
    if (backupDb !== null) {
      fs.writeFileSync(DB_PATH, backupDb, 'utf8');
    } else if (fs.existsSync(DB_PATH)) {
      fs.unlinkSync(DB_PATH);
    }
  }
});
