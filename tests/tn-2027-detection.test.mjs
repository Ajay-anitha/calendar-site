import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as mupdf from 'mupdf';
import { getPublicApprovedHolidays } from '../server/db/holidayStore.js';
import { createApp } from '../server/index.js';
import { checkOfficialTnHolidays } from '../server/services/tnHolidayScraper.js';
import { buildInitialLeaveMap } from '../src/data/leaveDates.js';
import { MAX_YEAR, MIN_YEAR, applyAdminOverrides, getMonthlySummary, getYearlySummary } from '../src/utils/calendarUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DB_PATH = path.resolve(__dirname, '../server/data/holidays-db.json');

function createPdfFromLines(lines) {
  let stream = 'BT\n/F1 10 Tf\n';
  let y = 750;
  for (const line of lines) {
    const safe = line.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    stream += `1 0 0 1 40 ${y} Tm (${safe}) Tj\n`;
    y -= 20;
  }
  stream += 'ET\n';

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}endstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefStart = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

test('2027 TN Govt holiday notification: discovery, PDF extraction, validation, deduplication, Admin approval & calendar update', async () => {
  const backupDb = fs.existsSync(DB_PATH) ? fs.readFileSync(DB_PATH, 'utf8') : null;
  if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);

  const lines2027 = [
    'GOVERNMENT OF TAMIL NADU - PUBLIC (MISCELLANEOUS) DEPARTMENT',
    'G.O.(Ms.) No. 613 Dated 06.10.2026 - Public Holidays for 2027',
    "01.01.2027 Friday New Year's Day",
    '15.01.2027 Friday Pongal',
    '16.01.2027 Saturday Thiruvalluvar Day',
    '17.01.2027 Sunday Uzhavar Thirunal',
    '22.01.2027 Friday Thai Poosam',
    '26.01.2027 Tuesday Republic Day',
    '10.03.2027 Wednesday Ramzan (Id-ul-Fitr)',
    '26.03.2027 Friday Good Friday',
    '01.04.2027 Thursday Annual Closing of Accounts for Commercial & Co-operative Banks',
    "07.04.2027 Wednesday Telugu New Year's Day",
    "14.04.2027 Wednesday Tamil New Year's Day",
    '19.04.2027 Monday Mahaveer Jayanthi',
    '01.05.2027 Saturday May Day',
    '17.05.2027 Monday Bakrid (Id-ul-Azha)',
    '15.06.2027 Tuesday Muharram',
    '15.08.2027 Sunday Independence Day',
    '15.08.2027 Sunday Milad-un-Nabi',
    '25.08.2027 Wednesday Krishna Jayanthi',
    '04.09.2027 Saturday Vinayagar Chathurthi',
    '02.10.2027 Saturday Gandhi Jayanthi',
    '08.10.2027 Friday Ayudha Pooja',
    '09.10.2027 Saturday Vijaya Dasami',
    '28.10.2027 Thursday Deepavali',
    '25.12.2027 Saturday Christmas',
  ];

  const valid2027Pdf = createPdfFromLines(lines2027);
  const uncertainPdf = createPdfFromLines([
    'GOVERNMENT OF TAMIL NADU - Partial Holiday Notice 2028',
    '01.01.2028 Saturday New Year Day',
  ]);

  const mockGovServer = http.createServer((req, res) => {
    if (req.url === '/gazette-index') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`
        <html><body>
          <table>
            <tr>
              <td>Public (Miscellaneous) Department - Public Holidays 2027</td>
              <td><a href="/docs/go-ms-613-list.pdf">G.O.(Ms.) No. 613 Public Holidays 2027</a></td>
            </tr>
            <tr>
              <td>Corrupted / Incomplete Holiday Notice</td>
              <td><a href="/docs/uncertain-notice.pdf">Public Holidays 2028</a></td>
            </tr>
          </table>
        </body></html>
      `);
      return;
    }
    if (req.url === '/docs/go-ms-613-list.pdf') {
      res.writeHead(200, { 'Content-Type': 'application/pdf' });
      res.end(valid2027Pdf);
      return;
    }
    if (req.url === '/docs/uncertain-notice.pdf') {
      res.writeHead(200, { 'Content-Type': 'application/pdf' });
      res.end(uncertainPdf);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise((resolve) => mockGovServer.listen(0, resolve));
  const { port: mockPort } = mockGovServer.address();

  const app = createApp();
  const apiServer = app.listen(0);
  const { port: apiPort } = apiServer.address();
  const apiUrl = `http://127.0.0.1:${apiPort}`;

  try {
    // 1. Run detection against simulated official TN Gazette index
    const result1 = await checkOfficialTnHolidays([
      { name: 'TN Gazette Test Portal', url: `http://127.0.0.1:${mockPort}/gazette-index` },
    ]);

    // 22 unique non-bank holiday dates extracted for 2027; uncertain 2028 notice triggers 1 alert
    assert.equal(result1.totalPendingAdded, 22);
    assert.equal(result1.alertCount, 1);

    // 2. Unapproved 2027 holidays must NOT appear on public calendar yet,
    //    but 2027 is recognized as published so the "not yet published" notice does not show
    const pubBeforeApproval = getPublicApprovedHolidays();
    assert.equal(
      pubBeforeApproval.approvedHolidays.some((h) => h.year === 2027),
      false
    );
    assert.equal(pubBeforeApproval.availableYears.includes(2027), true);

    // 3. Re-running check must prevent duplicate notifications & duplicate holidays
    const result2 = await checkOfficialTnHolidays([
      { name: 'TN Gazette Test Portal', url: `http://127.0.0.1:${mockPort}/gazette-index` },
    ]);
    assert.equal(result2.totalPendingAdded, 0);

    // 4. Admin logs in, reviews, and approves all 22 pending 2027 holidays
    const loginRes = await fetch(`${apiUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    });
    const { token } = await loginRes.json();

    const reviewRes = await fetch(`${apiUrl}/api/admin/holidays/review`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const reviewData = await reviewRes.json();
    assert.equal(reviewData.pendingHolidays.length, 22);
    assert.equal(reviewData.manualReviewAlerts.length, 1);

    for (const pending of reviewData.pendingHolidays) {
      const appRes = await fetch(
        `${apiUrl}/api/admin/holidays/${encodeURIComponent(pending.id)}/approve`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ date: pending.date, name: pending.name }),
        }
      );
      assert.equal(appRes.status, 200);
    }

    // 5. Public calendar now includes 2027 approved holidays & preserves Admin overrides
    const pubAfter = await (await fetch(`${apiUrl}/api/holidays/approved`)).json();
    assert.ok(pubAfter.availableYears.includes(2027));
    const holidays2027 = pubAfter.approvedHolidays.filter((h) => h.year === 2027);
    assert.equal(holidays2027.length, 22);

    const aug15 = holidays2027.find((h) => h.date === '2027-08-15');
    assert.ok(aug15.name.includes('Independence Day'));

    // Verify calendar calculations & Admin override priority on 2027
    const baseMap = buildInitialLeaveMap(MIN_YEAR, MAX_YEAR, pubAfter.approvedHolidays);
    const effMap = applyAdminOverrides(baseMap, { '2027-01-15': { status: 'working' } });
    assert.equal(effMap.get('2027-01-15'), undefined); // Admin override beats Pongal
    assert.equal(effMap.get('2027-10-28'), 'Deepavali');
    const oct2027 = getMonthlySummary(2027, 9, effMap);
    const y2027 = getYearlySummary(2027, effMap);
    assert.equal(oct2027.workingDays + oct2027.leaveDays, 31);
    assert.equal(y2027.workingDays + y2027.leaveDays, 365);
  } finally {
    apiServer.closeAllConnections?.();
    apiServer.close();
    mockGovServer.closeAllConnections?.();
    mockGovServer.close();
    if (backupDb !== null) {
      fs.writeFileSync(DB_PATH, backupDb, 'utf8');
    } else if (fs.existsSync(DB_PATH)) {
      fs.unlinkSync(DB_PATH);
    }
  }
});
