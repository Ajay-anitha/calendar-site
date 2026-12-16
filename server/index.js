import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  approveHoliday,
  dismissManualReviewAlert,
  getAdminReviewState,
  getPublicApprovedHolidays,
  readDb,
  rejectHoliday,
  saveAdminOverride,
  updateStoredAdminCredentials,
  verifyStoredAdminCredentials,
} from './db/holidayStore.js';
import { checkOfficialTnHolidays } from './services/tnHolidayScraper.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, '../dist');

const PORT = Number(process.env.PORT || 3001);
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000; // Check every 24 hours
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';

const activeAdminTokens = new Set();

function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

function requireAdminAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (!token || !activeAdminTokens.has(token)) {
    return res.status(401).json({ error: 'Unauthorized: Admin login required.' });
  }
  return next();
}

export function createApp() {
  const app = express();
  app.use(express.json());

  // Public endpoint: returns approved government holidays and Admin overrides from shared DB
  app.get('/api/holidays/approved', (_req, res) => {
    res.json(getPublicApprovedHolidays());
  });

  // Admin authentication endpoints
  app.post('/api/admin/login', (req, res) => {
    const { username, password } = req.body || {};
    if (verifyStoredAdminCredentials(username, password, ADMIN_USERNAME, ADMIN_PASSWORD)) {
      const token = crypto.randomBytes(24).toString('hex');
      activeAdminTokens.add(token);
      return res.json({ token, username: username.trim() });
    }
    return res.status(401).json({ error: 'Invalid username or password.' });
  });

  app.post('/api/admin/credentials', requireAdminAuth, (req, res) => {
    const { currentPassword, newUsername, newPassword, confirmNewPassword } = req.body || {};
    if (newPassword !== confirmNewPassword) {
      return res.status(400).json({ error: 'New password and confirmation do not match.' });
    }

    const result = updateStoredAdminCredentials({
      currentPassword,
      newUsername,
      newPassword,
      defaultUsername: ADMIN_USERNAME,
      defaultPassword: ADMIN_PASSWORD,
    });

    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }

    return res.json({ ok: true, username: result.username });
  });

  app.post('/api/admin/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      activeAdminTokens.delete(token);
    }
    res.json({ ok: true });
  });

  app.get('/api/admin/session', requireAdminAuth, (_req, res) => {
    res.json({ authenticated: true, username: ADMIN_USERNAME });
  });

  // Protected Admin endpoint: save a date override (Working / Leave) to the shared DB
  app.put('/api/admin/overrides/:dateKey', requireAdminAuth, (req, res) => {
    const { dateKey } = req.params;
    const updatedOverrides = saveAdminOverride(dateKey, req.body);
    if (!updatedOverrides) {
      return res.status(400).json({ error: 'Invalid dateKey or override payload.' });
    }
    return res.json({ adminOverrides: updatedOverrides });
  });

  // Protected Admin endpoint: returns pending holidays, approved holidays, alerts, and check history
  app.get('/api/admin/holidays/review', requireAdminAuth, (_req, res) => {
    res.json(getAdminReviewState());
  });

  // Protected Admin endpoint: trigger an immediate check of official TN Government sources
  app.post('/api/admin/holidays/check', requireAdminAuth, async (_req, res) => {
    try {
      await checkOfficialTnHolidays();
      res.json(getAdminReviewState());
    } catch (err) {
      res.status(500).json({ error: err.message || 'Failed to check official sources.' });
    }
  });

  // Protected Admin endpoint: approve (with optional date/name edits) a pending holiday
  app.post('/api/admin/holidays/:id/approve', requireAdminAuth, (req, res) => {
    const { id } = req.params;
    const { date, name } = req.body || {};
    const approved = approveHoliday(id, { date, name });
    if (!approved) {
      return res.status(404).json({ error: 'Pending holiday not found.' });
    }
    return res.json({ approved, reviewState: getAdminReviewState() });
  });

  // Protected Admin endpoint: reject a pending holiday
  app.post('/api/admin/holidays/:id/reject', requireAdminAuth, (req, res) => {
    const { id } = req.params;
    const removed = rejectHoliday(id);
    if (!removed) {
      return res.status(404).json({ error: 'Pending holiday not found.' });
    }
    return res.json({ reviewState: getAdminReviewState() });
  });

  // Protected Admin endpoint: dismiss a manual-review alert
  app.post('/api/admin/alerts/:id/dismiss', requireAdminAuth, (req, res) => {
    const { id } = req.params;
    const dismissed = dismissManualReviewAlert(id);
    if (!dismissed) {
      return res.status(404).json({ error: 'Alert not found.' });
    }
    return res.json({ reviewState: getAdminReviewState() });
  });

  // Serve built React frontend in production when dist/ exists
  if (fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      return res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  return app;
}

function startPeriodicChecker() {
  const db = readDb();
  const lastChecked = db.checkHistory?.lastCheckedAt
    ? new Date(db.checkHistory.lastCheckedAt).getTime()
    : 0;
  const needsInitialCheck = !lastChecked || Date.now() - lastChecked > CHECK_INTERVAL_MS;

  if (needsInitialCheck) {
    setTimeout(() => {
      checkOfficialTnHolidays().catch((err) => {
        console.error('Initial TN holiday check failed:', err.message);
      });
    }, 3000);
  }

  setInterval(() => {
    checkOfficialTnHolidays().catch((err) => {
      console.error('Periodic TN holiday check failed:', err.message);
    });
  }, CHECK_INTERVAL_MS);
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  const app = createApp();
  app.listen(PORT, () => {
    console.log(`Office Calendar server running on http://localhost:${PORT}`);
    startPeriodicChecker();
  });
}
