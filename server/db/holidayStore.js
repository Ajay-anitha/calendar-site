import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DB_PATH = path.resolve(__dirname, '../data/holidays-db.json');

const SEEDED_VERIFIED_HOLIDAYS = [
  // Official 2026 Tamil Nadu Government Public Holidays — G.O.(Ms.) No. 708
  { date: '2026-01-01', year: 2026, name: "New Year's Day", sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-01-15', year: 2026, name: 'Pongal', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-01-16', year: 2026, name: 'Thiruvalluvar Day', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-01-17', year: 2026, name: 'Uzhavar Thirunal', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-01-26', year: 2026, name: 'Republic Day', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-02-01', year: 2026, name: 'Thai Poosam', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-03-19', year: 2026, name: "Telugu New Year's Day", sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-03-21', year: 2026, name: 'Ramzan (Id-ul-Fitr)', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-03-31', year: 2026, name: 'Mahaveer Jayanthi', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-04-03', year: 2026, name: 'Good Friday', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-04-14', year: 2026, name: "Tamil New Year's Day", sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-05-01', year: 2026, name: 'May Day', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-05-28', year: 2026, name: 'Bakrid (Id-ul-Azha)', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-06-26', year: 2026, name: 'Muharram', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-08-15', year: 2026, name: 'Independence Day', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-08-26', year: 2026, name: 'Milad-un-Nabi', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-09-04', year: 2026, name: 'Krishna Jayanthi', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-09-14', year: 2026, name: 'Vinayagar Chathurthi', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-10-02', year: 2026, name: 'Gandhi Jayanthi', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-10-19', year: 2026, name: 'Ayudha Pooja', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-10-20', year: 2026, name: 'Vijayadasami', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-11-08', year: 2026, name: 'Deepavali', sourceNotification: 'G.O.(Ms.) No. 708' },
  { date: '2026-12-25', year: 2026, name: 'Christmas', sourceNotification: 'G.O.(Ms.) No. 708' },
].map((item) => ({
  id: item.date,
  date: item.date,
  year: item.year,
  name: item.name,
  sourceNotification: item.sourceNotification,
  sourceUrl: 'https://www.tn.gov.in/',
  approvalStatus: 'approved',
  approvedAt: '2026-01-01T00:00:00.000Z',
}));

function createInitialDb() {
  return {
    approvedHolidays: SEEDED_VERIFIED_HOLIDAYS,
    pendingHolidays: [],
    rejectedHolidaysCount: 0,
    rejectedByYear: {},
    adminCredentials: null,
    adminOverrides: {},
    processedNotifications: [],
    manualReviewAlerts: [],
    checkHistory: {
      lastCheckedAt: null,
      lastStatus: 'never_run',
      lastMessage: 'Periodic check has not run yet.',
      sourcesChecked: [],
    },
  };
}

export function readDb() {
  if (!fs.existsSync(DB_PATH)) {
    const initial = createInitialDb();
    writeDb(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      approvedHolidays: Array.isArray(parsed.approvedHolidays) ? parsed.approvedHolidays : [],
      pendingHolidays: Array.isArray(parsed.pendingHolidays) ? parsed.pendingHolidays : [],
      rejectedHolidaysCount: Number(parsed.rejectedHolidaysCount || 0),
      rejectedByYear:
        parsed.rejectedByYear && typeof parsed.rejectedByYear === 'object'
          ? parsed.rejectedByYear
          : {},
      adminCredentials:
        parsed.adminCredentials &&
        typeof parsed.adminCredentials === 'object' &&
        typeof parsed.adminCredentials.username === 'string' &&
        typeof parsed.adminCredentials.passwordSalt === 'string' &&
        typeof parsed.adminCredentials.passwordHash === 'string'
          ? parsed.adminCredentials
          : null,
      adminOverrides:
        parsed.adminOverrides && typeof parsed.adminOverrides === 'object'
          ? parsed.adminOverrides
          : {},
      processedNotifications: Array.isArray(parsed.processedNotifications)
        ? parsed.processedNotifications
        : [],
      manualReviewAlerts: Array.isArray(parsed.manualReviewAlerts) ? parsed.manualReviewAlerts : [],
      checkHistory: parsed.checkHistory || createInitialDb().checkHistory,
    };
  } catch {
    const initial = createInitialDb();
    writeDb(initial);
    return initial;
  }
}

export function writeDb(db) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

export function getPublicApprovedHolidays() {
  const db = readDb();
  const availableYears = Array.from(
    new Set([
      ...db.approvedHolidays.map((h) => h.year),
      ...db.pendingHolidays.map((h) => h.year),
      ...db.processedNotifications.map((n) => n.year).filter(Boolean),
    ])
  ).sort((a, b) => a - b);

  return {
    approvedHolidays: db.approvedHolidays,
    adminOverrides: db.adminOverrides,
    availableYears,
  };
}

export function saveAdminOverride(dateKey, override) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return null;
  }
  const db = readDb();
  if (!override || (override.status !== 'working' && override.status !== 'leave')) {
    return null;
  }

  db.adminOverrides[dateKey] =
    override.status === 'leave'
      ? {
          status: 'leave',
          reason:
            typeof override.reason === 'string' && override.reason.trim()
              ? override.reason.trim()
              : 'Leave',
          updatedAt: new Date().toISOString(),
        }
      : {
          status: 'working',
          updatedAt: new Date().toISOString(),
        };

  writeDb(db);
  return db.adminOverrides;
}

export function getAdminReviewState() {
  const db = readDb();
  const { adminCredentials: _omitCredentials, ...safeDb } = db;
  const pendingCount = safeDb.pendingHolidays.length;
  const acceptedCount = safeDb.approvedHolidays.length;
  const rejectedCount = Number(safeDb.rejectedHolidaysCount || 0);

  return {
    ...safeDb,
    totals: {
      detected: pendingCount + acceptedCount + rejectedCount,
      pending: pendingCount,
      accepted: acceptedCount,
      rejected: rejectedCount,
    },
  };
}

function hashPasswordWithSalt(password, saltHex) {
  return crypto.scryptSync(password, saltHex, 64).toString('hex');
}

export function verifyStoredAdminCredentials(username, password, defaultUsername, defaultPassword) {
  if (typeof username !== 'string' || typeof password !== 'string') {
    return false;
  }
  const db = readDb();
  const creds = db.adminCredentials;

  if (!creds) {
    return username.trim() === defaultUsername && password === defaultPassword;
  }

  if (username.trim() !== creds.username) {
    return false;
  }

  const candidateHash = Buffer.from(hashPasswordWithSalt(password, creds.passwordSalt), 'hex');
  const storedHash = Buffer.from(creds.passwordHash, 'hex');
  if (candidateHash.length !== storedHash.length) {
    return false;
  }
  return crypto.timingSafeEqual(candidateHash, storedHash);
}

export function updateStoredAdminCredentials({
  currentPassword,
  newUsername,
  newPassword,
  defaultUsername,
  defaultPassword,
}) {
  const db = readDb();
  const creds = db.adminCredentials;

  // Verify current password against stored hash (or default password if unchanged)
  if (!creds) {
    if (typeof currentPassword !== 'string' || currentPassword !== defaultPassword) {
      return { ok: false, error: 'Current password is incorrect.' };
    }
  } else {
    if (typeof currentPassword !== 'string') {
      return { ok: false, error: 'Current password is incorrect.' };
    }
    const candidateHash = Buffer.from(
      hashPasswordWithSalt(currentPassword, creds.passwordSalt),
      'hex'
    );
    const storedHash = Buffer.from(creds.passwordHash, 'hex');
    if (
      candidateHash.length !== storedHash.length ||
      !crypto.timingSafeEqual(candidateHash, storedHash)
    ) {
      return { ok: false, error: 'Current password is incorrect.' };
    }
  }

  const trimmedUsername = typeof newUsername === 'string' ? newUsername.trim() : '';
  if (trimmedUsername.length < 3) {
    return { ok: false, error: 'New username must be at least 3 characters.' };
  }
  if (typeof newPassword !== 'string' || newPassword.length < 6) {
    return { ok: false, error: 'New password must be at least 6 characters.' };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPasswordWithSalt(newPassword, salt);

  db.adminCredentials = {
    username: trimmedUsername,
    passwordSalt: salt,
    passwordHash,
    updatedAt: new Date().toISOString(),
  };
  writeDb(db);

  return { ok: true, username: trimmedUsername };
}

export function addPendingHolidays(candidates) {
  const db = readDb();
  const existingApprovedDates = new Set(db.approvedHolidays.map((h) => h.date));
  const existingPendingDates = new Set(db.pendingHolidays.map((h) => h.date));

  let addedCount = 0;
  for (const candidate of candidates) {
    if (!candidate?.date || !candidate?.name || !candidate?.year) continue;
    if (existingApprovedDates.has(candidate.date) || existingPendingDates.has(candidate.date)) {
      continue;
    }

    db.pendingHolidays.push({
      id: `${candidate.date}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      date: candidate.date,
      year: Number(candidate.year),
      name: candidate.name.trim(),
      sourceNotification: candidate.sourceNotification || 'Tamil Nadu Government Notification',
      gazetteIssue: candidate.gazetteIssue || '',
      notificationNumber: candidate.notificationNumber || '',
      publicationDate: candidate.publicationDate || '',
      sourceDocument: candidate.sourceDocument || '',
      sourceUrl: candidate.sourceUrl || '',
      approvalStatus: 'pending',
      retrievedAt: new Date().toISOString(),
    });
    existingPendingDates.add(candidate.date);
    addedCount += 1;
  }

  db.pendingHolidays.sort((a, b) => a.date.localeCompare(b.date));
  writeDb(db);
  return { addedCount, pendingCount: db.pendingHolidays.length };
}

export function approveHoliday(id, edits = {}) {
  const db = readDb();
  const index = db.pendingHolidays.findIndex((item) => item.id === id);
  if (index === -1) {
    return null;
  }

  const pending = db.pendingHolidays[index];
  const finalDate =
    typeof edits.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(edits.date)
      ? edits.date
      : pending.date;
  const finalYear = Number(finalDate.slice(0, 4));
  const finalName =
    typeof edits.name === 'string' && edits.name.trim() ? edits.name.trim() : pending.name;

  db.pendingHolidays.splice(index, 1);

  // Prevent duplicates in approvedHolidays for the same date
  db.approvedHolidays = db.approvedHolidays.filter((item) => item.date !== finalDate);
  const approvedEntry = {
    id: finalDate,
    date: finalDate,
    year: finalYear,
    name: finalName,
    sourceNotification: pending.sourceNotification,
    gazetteIssue: pending.gazetteIssue || '',
    notificationNumber: pending.notificationNumber || '',
    publicationDate: pending.publicationDate || '',
    sourceDocument: pending.sourceDocument || '',
    sourceUrl: pending.sourceUrl,
    approvalStatus: 'approved',
    approvedAt: new Date().toISOString(),
  };

  db.approvedHolidays.push(approvedEntry);
  db.approvedHolidays.sort((a, b) => a.date.localeCompare(b.date));
  writeDb(db);
  return approvedEntry;
}

export function rejectHoliday(id) {
  const db = readDb();
  const target = db.pendingHolidays.find((item) => item.id === id);
  if (!target) {
    return false;
  }
  db.pendingHolidays = db.pendingHolidays.filter((item) => item.id !== id);
  db.rejectedHolidaysCount = Number(db.rejectedHolidaysCount || 0) + 1;
  const yr = String(target.year);
  db.rejectedByYear[yr] = Number(db.rejectedByYear[yr] || 0) + 1;
  writeDb(db);
  return true;
}

export function addManualReviewAlert({ year, sourceNotification, sourceUrl, reason }) {
  const db = readDb();
  const alreadyExists = db.manualReviewAlerts.some(
    (a) => a.sourceUrl === sourceUrl && a.reason === reason
  );
  if (alreadyExists) return null;

  const alert = {
    id: `alert-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    year: year || null,
    sourceNotification: sourceNotification || 'Tamil Nadu Government Notification',
    sourceUrl: sourceUrl || '',
    reason,
    status: 'manual_review_required',
    createdAt: new Date().toISOString(),
  };
  db.manualReviewAlerts.unshift(alert);
  writeDb(db);
  return alert;
}

export function dismissManualReviewAlert(id) {
  const db = readDb();
  const before = db.manualReviewAlerts.length;
  db.manualReviewAlerts = db.manualReviewAlerts.filter((a) => a.id !== id);
  if (db.manualReviewAlerts.length === before) return false;
  writeDb(db);
  return true;
}

export function updateCheckHistory(update) {
  const db = readDb();
  db.checkHistory = {
    ...db.checkHistory,
    ...update,
  };
  writeDb(db);
  return db.checkHistory;
}

export function hasProcessedNotification(sourceUrl, contentHash) {
  const db = readDb();
  return db.processedNotifications.some(
    (n) => contentHash && n.contentHash === contentHash
  );
}

export function recordProcessedNotification({
  year,
  gazetteIssue,
  notificationNumber,
  publicationDate,
  sourceDocument,
  sourceNotification,
  sourceUrl,
  contentHash,
  extractedCount,
}) {
  const db = readDb();
  if (hasProcessedNotification(sourceUrl, contentHash)) {
    return false;
  }
  db.processedNotifications.push({
    year: year || null,
    gazetteIssue: gazetteIssue || '',
    notificationNumber: notificationNumber || '',
    publicationDate: publicationDate || '',
    sourceDocument: sourceDocument || '',
    sourceNotification: sourceNotification || 'Tamil Nadu Government Notification',
    sourceUrl: sourceUrl || '',
    contentHash: contentHash || '',
    extractedCount: Number(extractedCount || 0),
    processedAt: new Date().toISOString(),
  });
  writeDb(db);
  return true;
}
