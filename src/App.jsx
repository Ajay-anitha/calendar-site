import { useCallback, useEffect, useMemo, useState } from 'react';
import { FALLBACK_APPROVED_HOLIDAYS, buildInitialLeaveMap } from './data/leaveDates';
import {
  loadAdminOverrides,
  loadAdminToken,
  saveAdminOverrides,
  saveAdminToken,
} from './utils/adminStorage';
import {
  MAX_YEAR,
  MIN_YEAR,
  MONTH_NAMES,
  WEEKDAYS,
  applyAdminOverrides,
  buildMonthGrid,
  formatDisplayDate,
  getInitialMonthYear,
  getMonthlySummary,
  getYearlySummary,
} from './utils/calendarUtils';

function App() {
  const [{ year, month }, setCurrentMonthYear] = useState(() => getInitialMonthYear());
  const [activePicker, setActivePicker] = useState(null); // 'month' | 'year' | null
  const [approvedHolidays, setApprovedHolidays] = useState(FALLBACK_APPROVED_HOLIDAYS);
  const [publishedHolidayYears, setPublishedHolidayYears] = useState(() =>
    FALLBACK_APPROVED_HOLIDAYS.map((h) => h.year)
  );
  const [adminOverrides, setAdminOverrides] = useState(() => loadAdminOverrides());
  const [adminToken, setAdminToken] = useState(() => loadAdminToken());
  const isAdminLoggedIn = Boolean(adminToken);
  const [showLoginPage, setShowLoginPage] = useState(false);

  // Login form state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');

  // Date editing modal state (Admin only)
  const [editingDate, setEditingDate] = useState(null);
  const [editStatus, setEditStatus] = useState('working');
  const [editReason, setEditReason] = useState('');

  // Government holiday review modal state (Admin only)
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [reviewState, setReviewState] = useState({
    approvedHolidays: FALLBACK_APPROVED_HOLIDAYS,
    pendingHolidays: [],
    manualReviewAlerts: [],
    checkHistory: null,
  });
  const [isCheckingSources, setIsCheckingSources] = useState(false);
  const [editingPendingId, setEditingPendingId] = useState(null);
  const [pendingDraftDate, setPendingDraftDate] = useState('');
  const [pendingDraftName, setPendingDraftName] = useState('');

  // Admin Settings (Change Admin Credentials) modal state
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [credentialsError, setCredentialsError] = useState('');
  const [credentialsSuccess, setCredentialsSuccess] = useState('');
  const [isSavingCredentials, setIsSavingCredentials] = useState(false);

  const fetchApprovedHolidays = useCallback(async () => {
    try {
      const res = await fetch('/api/holidays/approved');
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.approvedHolidays)) {
        setApprovedHolidays(data.approvedHolidays);
      }
      if (Array.isArray(data.availableYears)) {
        setPublishedHolidayYears(data.availableYears);
      }
      if (data.adminOverrides && typeof data.adminOverrides === 'object') {
        setAdminOverrides(data.adminOverrides);
        saveAdminOverrides(data.adminOverrides);
      }
    } catch {
      // Keep fallback/current approved holidays if backend server is offline
    }
  }, []);

  const fetchAdminReviewState = useCallback(async () => {
    if (!adminToken) return;
    try {
      const res = await fetch('/api/admin/holidays/review', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (res.status === 401) {
        setAdminToken('');
        saveAdminToken('');
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      setReviewState(data);
      if (Array.isArray(data.approvedHolidays)) {
        setApprovedHolidays(data.approvedHolidays);
      }
      if (Array.isArray(data.availableYears)) {
        setPublishedHolidayYears(data.availableYears);
      }
    } catch {
      // Ignore if backend server is offline
    }
  }, [adminToken]);

  useEffect(() => {
    fetchApprovedHolidays();
  }, [fetchApprovedHolidays]);

  useEffect(() => {
    if (isAdminLoggedIn) {
      fetchAdminReviewState();
    }
  }, [isAdminLoggedIn, fetchAdminReviewState]);

  const baseLeaveMap = useMemo(
    () => buildInitialLeaveMap(MIN_YEAR, MAX_YEAR, approvedHolidays),
    [approvedHolidays]
  );

  const effectiveLeaveMap = useMemo(
    () => applyAdminOverrides(baseLeaveMap, adminOverrides),
    [baseLeaveMap, adminOverrides]
  );

  const availableHolidayYears = useMemo(
    () =>
      new Set([
        ...publishedHolidayYears,
        ...approvedHolidays.map((h) => h.year),
        ...reviewState.pendingHolidays.map((h) => h.year),
      ]),
    [publishedHolidayYears, approvedHolidays, reviewState.pendingHolidays]
  );

  const isSelectedYearPublished = availableHolidayYears.has(year);
  const yearPendingHolidays = useMemo(
    () => reviewState.pendingHolidays.filter((h) => h.year === year),
    [reviewState.pendingHolidays, year]
  );
  const yearApprovedHolidays = useMemo(
    () => reviewState.approvedHolidays.filter((h) => h.year === year),
    [reviewState.approvedHolidays, year]
  );
  const yearManualAlerts = useMemo(
    () => reviewState.manualReviewAlerts.filter((a) => !a.year || a.year === year),
    [reviewState.manualReviewAlerts, year]
  );
  const yearRejectedCount = Number(reviewState.rejectedByYear?.[String(year)] || 0);
  const yearDetectedCount =
    yearPendingHolidays.length + yearApprovedHolidays.length + yearRejectedCount;
  const hasAnyYearHolidayData =
    yearPendingHolidays.length > 0 || yearApprovedHolidays.length > 0 || yearRejectedCount > 0;
  const pendingReviewCount = yearPendingHolidays.length + yearManualAlerts.length;

  const isAtMinMonth = year === MIN_YEAR && month === 0;
  const isAtMaxMonth = year === MAX_YEAR && month === 11;

  const handlePrevMonth = () => {
    if (isAtMinMonth) return;
    setCurrentMonthYear((prev) =>
      prev.month === 0
        ? { year: prev.year - 1, month: 11 }
        : { year: prev.year, month: prev.month - 1 }
    );
  };

  const handleNextMonth = () => {
    if (isAtMaxMonth) return;
    setCurrentMonthYear((prev) =>
      prev.month === 11
        ? { year: prev.year + 1, month: 0 }
        : { year: prev.year, month: prev.month + 1 }
    );
  };

  const handleOpenLogin = () => {
    setUsername('');
    setPassword('');
    setLoginError('');
    setShowLoginPage(true);
  };

  const handleLoginSubmit = async (event) => {
    event.preventDefault();
    setLoginError('');
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status >= 500) {
          setLoginError('Backend server is not running. Start it with "npm run server".');
        } else {
          setLoginError(data.error || 'Invalid username or password.');
        }
        return;
      }
      const data = await res.json();
      setAdminToken(data.token);
      saveAdminToken(data.token);
      setShowLoginPage(false);
      setUsername('');
      setPassword('');
    } catch {
      setLoginError('Unable to reach server. Please ensure the backend is running.');
    }
  };

  const handleLogout = async () => {
    const token = adminToken;
    setAdminToken('');
    saveAdminToken('');
    setEditingDate(null);
    setShowReviewModal(false);
    setShowSettingsModal(false);
    if (token) {
      fetch('/api/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
  };

  const handleOpenSettings = () => {
    setCurrentPassword('');
    setNewUsername('');
    setNewPassword('');
    setConfirmNewPassword('');
    setCredentialsError('');
    setCredentialsSuccess('');
    setShowSettingsModal(true);
  };

  const handleChangeCredentialsSubmit = async (event) => {
    event.preventDefault();
    setCredentialsError('');
    setCredentialsSuccess('');

    if (newPassword !== confirmNewPassword) {
      setCredentialsError('New password and confirmation do not match.');
      return;
    }

    setIsSavingCredentials(true);
    try {
      const res = await fetch('/api/admin/credentials', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          currentPassword,
          newUsername,
          newPassword,
          confirmNewPassword,
        }),
      });

      if (res.status === 401) {
        setAdminToken('');
        saveAdminToken('');
        setShowSettingsModal(false);
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCredentialsError(data.error || 'Failed to update credentials.');
        return;
      }

      setCurrentPassword('');
      setNewUsername('');
      setNewPassword('');
      setConfirmNewPassword('');
      setCredentialsSuccess(
        `Admin credentials updated for "${data.username}". Use the new credentials for future logins.`
      );
    } catch {
      setCredentialsError('Unable to reach backend server.');
    } finally {
      setIsSavingCredentials(false);
    }
  };

  const handleDateClick = (cell) => {
    if (!isAdminLoggedIn || !cell) return;
    const existingReason = effectiveLeaveMap.get(cell.dateKey);
    const isCurrentlyLeave = Boolean(existingReason);

    setEditingDate({
      dateKey: cell.dateKey,
      displayDate: formatDisplayDate(year, month, cell.day),
    });
    setEditStatus(isCurrentlyLeave ? 'leave' : 'working');
    setEditReason(isCurrentlyLeave ? existingReason : 'Leave');
  };

  const handleSaveDateChange = async (event) => {
    event.preventDefault();
    if (!editingDate) return;

    const overridePayload =
      editStatus === 'leave'
        ? { status: 'leave', reason: editReason.trim() || 'Leave' }
        : { status: 'working' };

    const nextOverrides = {
      ...adminOverrides,
      [editingDate.dateKey]: overridePayload,
    };

    setAdminOverrides(nextOverrides);
    saveAdminOverrides(nextOverrides);
    setEditingDate(null);

    try {
      const res = await fetch(
        `/api/admin/overrides/${encodeURIComponent(editingDate.dateKey)}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify(overridePayload),
        }
      );
      if (res.status === 401) {
        setAdminToken('');
        saveAdminToken('');
        return;
      }
      if (res.ok) {
        const data = await res.json();
        if (data.adminOverrides) {
          setAdminOverrides(data.adminOverrides);
          saveAdminOverrides(data.adminOverrides);
        }
      }
    } catch {
      // Local backup remains saved if backend is offline
    }
  };

  const handleCheckOfficialSources = async () => {
    setIsCheckingSources(true);
    try {
      const res = await fetch('/api/admin/holidays/check', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        setReviewState(data);
        if (Array.isArray(data.approvedHolidays)) {
          setApprovedHolidays(data.approvedHolidays);
        }
      }
    } finally {
      setIsCheckingSources(false);
    }
  };

  const handleApprovePending = async (item, useDraft = false) => {
    const body = useDraft
      ? { date: pendingDraftDate, name: pendingDraftName }
      : { date: item.date, name: item.name };

    const res = await fetch(`/api/admin/holidays/${encodeURIComponent(item.id)}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const data = await res.json();
      setReviewState(data.reviewState);
      setApprovedHolidays(data.reviewState.approvedHolidays);
      setEditingPendingId(null);
    }
  };

  const handleRejectPending = async (id) => {
    const res = await fetch(`/api/admin/holidays/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (res.ok) {
      const data = await res.json();
      setReviewState(data.reviewState);
    }
  };

  const handleDismissAlert = async (id) => {
    const res = await fetch(`/api/admin/alerts/${encodeURIComponent(id)}/dismiss`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (res.ok) {
      const data = await res.json();
      setReviewState(data.reviewState);
    }
  };

  const selectableYears = useMemo(() => {
    const years = [];
    for (let y = MIN_YEAR; y <= MAX_YEAR; y += 1) {
      years.push(y);
    }
    return years;
  }, []);

  const handleSelectYear = (selectedYear) => {
    const clampedYear = Math.min(MAX_YEAR, Math.max(MIN_YEAR, selectedYear));
    setCurrentMonthYear((prev) => ({ year: clampedYear, month: prev.month }));
    setActivePicker(null);
  };

  const handleSelectMonth = (selectedMonth) => {
    const clampedMonth = Math.min(11, Math.max(0, selectedMonth));
    setCurrentMonthYear((prev) => ({ year: prev.year, month: clampedMonth }));
    setActivePicker(null);
  };

  const calendarCells = useMemo(() => buildMonthGrid(year, month), [year, month]);
  const weekRows = calendarCells.length / 7;

  const monthlySummary = useMemo(
    () => getMonthlySummary(year, month, effectiveLeaveMap),
    [year, month, effectiveLeaveMap]
  );
  const yearlySummary = useMemo(
    () => getYearlySummary(year, effectiveLeaveMap),
    [year, effectiveLeaveMap]
  );

  if (showLoginPage && !isAdminLoggedIn) {
    return (
      <div className="page">
        <header className="header">
          <div className="header-inner">
            <h1 className="site-title">Office Calendar</h1>
            <button
              type="button"
              className="admin-login-btn"
              onClick={() => setShowLoginPage(false)}
            >
              Back to Calendar
            </button>
          </div>
        </header>

        <main className="login-main">
          <section className="login-card" aria-label="Admin Login">
            <h2 className="login-title">Admin Login</h2>
            <form className="login-form" onSubmit={handleLoginSubmit}>
              <div className="form-field">
                <label htmlFor="admin-username" className="form-label">
                  Username
                </label>
                <input
                  id="admin-username"
                  type="text"
                  className="form-input"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                  autoFocus
                />
              </div>

              <div className="form-field">
                <label htmlFor="admin-password" className="form-label">
                  Password
                </label>
                <input
                  id="admin-password"
                  type="password"
                  className="form-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>

              {loginError && (
                <p className="login-error" role="alert">
                  {loginError}
                </p>
              )}

              <button type="submit" className="login-submit-btn">
                Login
              </button>
            </form>
          </section>
        </main>
      </div>
    );
  }

  return (
    <div className="page">
      <header className="header">
        <div className="header-inner">
          <h1 className="site-title">Office Calendar</h1>
          {isAdminLoggedIn ? (
            <div className="header-actions">
              <button
                type="button"
                className="admin-login-btn"
                onClick={() => {
                  fetchAdminReviewState();
                  setShowReviewModal(true);
                }}
              >
                Gov. Holidays{pendingReviewCount > 0 ? ` (${pendingReviewCount})` : ''}
              </button>
              <button type="button" className="admin-login-btn" onClick={handleOpenSettings}>
                Settings
              </button>
              <button type="button" className="admin-login-btn" onClick={handleLogout}>
                Logout
              </button>
            </div>
          ) : (
            <button type="button" className="admin-login-btn" onClick={handleOpenLogin}>
              Admin Login
            </button>
          )}
        </div>
      </header>

      <main className="main-content">
        <nav className="month-nav" aria-label="Calendar month navigation">
          <button
            type="button"
            className="nav-arrow-btn"
            onClick={handlePrevMonth}
            disabled={isAtMinMonth}
            aria-label="Previous month"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>

          <div className="month-year-selectors">
            <button
              type="button"
              className="selector-btn"
              onClick={() => setActivePicker((prev) => (prev === 'month' ? null : 'month'))}
              aria-expanded={activePicker === 'month'}
              aria-haspopup="dialog"
              aria-label={`Select month, currently ${MONTH_NAMES[month]}`}
            >
              <span className="current-month-label" aria-live="polite">
                {MONTH_NAMES[month]}
              </span>
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>

            <button
              type="button"
              className="selector-btn"
              onClick={() => setActivePicker((prev) => (prev === 'year' ? null : 'year'))}
              aria-expanded={activePicker === 'year'}
              aria-haspopup="dialog"
              aria-label={`Select year, currently ${year}`}
            >
              <span className="current-month-label" aria-live="polite">
                {year}
              </span>
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
          </div>

          <button
            type="button"
            className="nav-arrow-btn"
            onClick={handleNextMonth}
            disabled={isAtMaxMonth}
            aria-label="Next month"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </nav>

        <section className="summary-row" aria-label="Working and leave days summary">
          <div className="summary-card">
            <div className="summary-card-title">{MONTH_NAMES[month]}</div>
            <div className="summary-metrics">
              <div className="metric">
                <span className="metric-label">Working Days</span>
                <span className="metric-value">{monthlySummary.workingDays}</span>
              </div>
              <div className="metric">
                <span className="metric-label">Leave Days</span>
                <span className="metric-value metric-value-leave">
                  {monthlySummary.leaveDays}
                </span>
              </div>
            </div>
          </div>

          <div className="summary-card">
            <div className="summary-card-title">{year}</div>
            <div className="summary-metrics">
              <div className="metric">
                <span className="metric-label">Working Days</span>
                <span className="metric-value">{yearlySummary.workingDays}</span>
              </div>
              <div className="metric">
                <span className="metric-label">Leave Days</span>
                <span className="metric-value metric-value-leave">
                  {yearlySummary.leaveDays}
                </span>
              </div>
            </div>
          </div>
        </section>

        <section
          className="calendar-section"
          aria-label={`${MONTH_NAMES[month]} ${year} calendar`}
        >
          {!isSelectedYearPublished && (
            <p className="calendar-year-notice">
              Official holiday notification for {year} is not yet published.
            </p>
          )}
          <div className="calendar-grid" style={{ '--week-rows': weekRows }}>
            {WEEKDAYS.map((dayName) => (
              <div key={dayName} className="weekday-header">
                {dayName}
              </div>
            ))}

            {calendarCells.map((cell, index) => {
              if (!cell) {
                return <div key={`empty-${index}`} className="day-cell day-cell-empty" />;
              }

              const leaveReason = effectiveLeaveMap.get(cell.dateKey);
              const isLeave = Boolean(leaveReason);
              const cellClass = `day-cell ${
                isLeave ? 'day-cell-leave' : 'day-cell-working'
              }${isAdminLoggedIn ? ' day-cell-editable' : ''}`;
              const cellLabel = `${MONTH_NAMES[month]} ${cell.day}, ${year} - ${
                isLeave ? leaveReason : 'Working'
              }`;

              const cellContent = (
                <>
                  <span className="day-number">{cell.day}</span>
                  {isLeave && (
                    <span className="day-reason" title={leaveReason}>
                      {leaveReason}
                    </span>
                  )}
                </>
              );

              if (isAdminLoggedIn) {
                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    className={cellClass}
                    onClick={() => handleDateClick(cell)}
                    aria-label={`Edit ${cellLabel}`}
                  >
                    {cellContent}
                  </button>
                );
              }

              return (
                <div key={cell.dateKey} className={cellClass} aria-label={cellLabel}>
                  {cellContent}
                </div>
              );
            })}
          </div>
        </section>

        <div className="legend" aria-label="Calendar legend">
          <div className="legend-item">
            <span className="legend-swatch legend-swatch-leave" aria-hidden="true" />
            <span>Leave</span>
          </div>
          <div className="legend-item">
            <span className="legend-swatch legend-swatch-working" aria-hidden="true" />
            <span>Working</span>
          </div>
        </div>
      </main>

      {activePicker === 'month' && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Select month"
          onClick={() => setActivePicker(null)}
        >
          <div className="picker-modal-card picker-modal-compact" onClick={(e) => e.stopPropagation()}>
            <div className="picker-header">
              <h3 className="modal-title">Select Month</h3>
              <button
                type="button"
                className="modal-cancel-btn"
                onClick={() => setActivePicker(null)}
              >
                Close
              </button>
            </div>
            <div className="picker-months-grid">
              {MONTH_NAMES.map((name, idx) => (
                <button
                  key={name}
                  type="button"
                  className={`picker-option-btn ${
                    idx === month ? 'picker-option-active' : ''
                  }`}
                  onClick={() => handleSelectMonth(idx)}
                >
                  {name.slice(0, 3)}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {activePicker === 'year' && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Select year"
          onClick={() => setActivePicker(null)}
        >
          <div className="picker-modal-card picker-modal-compact" onClick={(e) => e.stopPropagation()}>
            <div className="picker-header">
              <h3 className="modal-title">Select Year (2026–2050)</h3>
              <button
                type="button"
                className="modal-cancel-btn"
                onClick={() => setActivePicker(null)}
              >
                Close
              </button>
            </div>
            <div className="picker-years-list" role="listbox" aria-label="Years">
              {selectableYears.map((y) => (
                <button
                  key={y}
                  type="button"
                  role="option"
                  aria-selected={y === year}
                  className={`picker-option-btn ${
                    y === year ? 'picker-option-active' : ''
                  }`}
                  onClick={() => handleSelectYear(y)}
                >
                  {y}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {isAdminLoggedIn && editingDate && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-date-title"
          onClick={() => setEditingDate(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 id="edit-date-title" className="modal-title">
              Edit Date: {editingDate.displayDate}
            </h3>
            <form className="modal-form" onSubmit={handleSaveDateChange}>
              <div className="status-options" role="radiogroup" aria-label="Date status">
                <label
                  className={`status-option ${
                    editStatus === 'working' ? 'status-option-active' : ''
                  }`}
                >
                  <input
                    type="radio"
                    name="dateStatus"
                    value="working"
                    checked={editStatus === 'working'}
                    onChange={() => setEditStatus('working')}
                  />
                  <span>Working</span>
                </label>

                <label
                  className={`status-option ${
                    editStatus === 'leave' ? 'status-option-active-leave' : ''
                  }`}
                >
                  <input
                    type="radio"
                    name="dateStatus"
                    value="leave"
                    checked={editStatus === 'leave'}
                    onChange={() => {
                      setEditStatus('leave');
                      if (!editReason.trim()) {
                        setEditReason('Leave');
                      }
                    }}
                  />
                  <span>Leave</span>
                </label>
              </div>

              {editStatus === 'leave' && (
                <div className="form-field">
                  <label htmlFor="leave-reason" className="form-label">
                    Reason
                  </label>
                  <input
                    id="leave-reason"
                    type="text"
                    className="form-input"
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="e.g. Office Holiday"
                    maxLength={50}
                  />
                </div>
              )}

              <div className="modal-actions">
                <button
                  type="button"
                  className="modal-cancel-btn"
                  onClick={() => setEditingDate(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="modal-save-btn">
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isAdminLoggedIn && showSettingsModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-settings-title"
          onClick={() => setShowSettingsModal(false)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="picker-header">
              <h3 id="admin-settings-title" className="modal-title">
                Admin Settings
              </h3>
              <button
                type="button"
                className="modal-cancel-btn"
                onClick={() => setShowSettingsModal(false)}
              >
                Close
              </button>
            </div>

            <h4 className="review-section-title">Change Admin Credentials</h4>
            <form className="modal-form" onSubmit={handleChangeCredentialsSubmit}>
              <div className="form-field">
                <label htmlFor="cred-current-password" className="form-label">
                  Current Password
                </label>
                <input
                  id="cred-current-password"
                  type="password"
                  className="form-input"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>

              <div className="form-field">
                <label htmlFor="cred-new-username" className="form-label">
                  New Username
                </label>
                <input
                  id="cred-new-username"
                  type="text"
                  className="form-input"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  autoComplete="username"
                  minLength={3}
                  required
                />
              </div>

              <div className="form-field">
                <label htmlFor="cred-new-password" className="form-label">
                  New Password
                </label>
                <input
                  id="cred-new-password"
                  type="password"
                  className="form-input"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  minLength={6}
                  required
                />
              </div>

              <div className="form-field">
                <label htmlFor="cred-confirm-password" className="form-label">
                  Confirm New Password
                </label>
                <input
                  id="cred-confirm-password"
                  type="password"
                  className="form-input"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  autoComplete="new-password"
                  minLength={6}
                  required
                />
              </div>

              {credentialsError && (
                <p className="login-error" role="alert">
                  {credentialsError}
                </p>
              )}

              {credentialsSuccess && (
                <p className="settings-success" role="status">
                  {credentialsSuccess}
                </p>
              )}

              <div className="modal-actions">
                <button
                  type="button"
                  className="modal-cancel-btn"
                  onClick={() => setShowSettingsModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="modal-save-btn"
                  disabled={isSavingCredentials}
                >
                  {isSavingCredentials ? 'Updating...' : 'Update Credentials'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isAdminLoggedIn && showReviewModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-modal-title"
          onClick={() => setShowReviewModal(false)}
        >
          <div className="review-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="review-modal-header">
              <h3 id="review-modal-title" className="modal-title">
                Tamil Nadu Govt. Holiday Review
              </h3>
              <div className="review-header-actions">
                <button
                  type="button"
                  className="modal-save-btn"
                  onClick={handleCheckOfficialSources}
                  disabled={isCheckingSources}
                >
                  {isCheckingSources ? 'Checking...' : 'Check Government Websites'}
                </button>
                <button
                  type="button"
                  className="modal-cancel-btn"
                  onClick={() => setShowReviewModal(false)}
                >
                  Close
                </button>
              </div>
            </div>

            {reviewState.checkHistory && (
              <div className="review-status-bar">
                <span>{reviewState.checkHistory.lastMessage}</span>
                {reviewState.checkHistory.lastCheckedAt && (
                  <span className="review-timestamp">
                    Last checked: {new Date(reviewState.checkHistory.lastCheckedAt).toLocaleString()}
                    {reviewState.checkHistory.nextScheduledCheckAt
                      ? ` | Next scheduled: ${new Date(
                          reviewState.checkHistory.nextScheduledCheckAt
                        ).toLocaleString()}`
                      : ''}
                  </span>
                )}
                {Array.isArray(reviewState.checkHistory.sourcesChecked) &&
                  reviewState.checkHistory.sourcesChecked.length > 0 && (
                    <ul className="review-sources-list">
                      {reviewState.checkHistory.sourcesChecked.map((src) => (
                        <li key={src.url} className="review-timestamp">
                          {src.name}: {src.status} — {src.message}
                        </li>
                      ))}
                    </ul>
                  )}
              </div>
            )}

            {yearManualAlerts.length > 0 && (
              <div className="review-section">
                <h4 className="review-section-title">Manual Review Required</h4>
                <ul className="review-list">
                  {yearManualAlerts.map((alert) => (
                    <li key={alert.id} className="review-alert-item">
                      <div>
                        <strong>{alert.sourceNotification}</strong>
                        {alert.year ? ` (${alert.year})` : ''}: {alert.reason}
                        {alert.sourceUrl && (
                          <div>
                            <a
                              href={alert.sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="review-source-link"
                            >
                              {alert.sourceUrl}
                            </a>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="modal-cancel-btn"
                        onClick={() => handleDismissAlert(alert.id)}
                      >
                        Dismiss
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="review-totals-line">
              {year} — Detected: {yearDetectedCount} | Pending: {yearPendingHolidays.length} |
              Accepted: {yearApprovedHolidays.length} | Rejected: {yearRejectedCount}
            </p>

            {!hasAnyYearHolidayData ? (
              <p className="leave-details-empty">No holiday data available for this year.</p>
            ) : (
              <>
                <div className="review-section">
                  <h4 className="review-section-title">
                    Pending Holidays ({yearPendingHolidays.length})
                  </h4>
                  {yearPendingHolidays.length === 0 ? (
                    <p className="leave-details-empty">
                      No pending government holidays awaiting review for {year}.
                    </p>
                  ) : (
                    <div className="review-table-wrap">
                      <table className="review-table">
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Official Holiday Name</th>
                            <th>Notification Source</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {yearPendingHolidays.map((item) => {
                        const isEditing = editingPendingId === item.id;
                        return (
                          <tr key={item.id}>
                            <td>
                              {isEditing ? (
                                <input
                                  type="date"
                                  className="form-input review-table-input"
                                  value={pendingDraftDate}
                                  onChange={(e) => setPendingDraftDate(e.target.value)}
                                />
                              ) : (
                                item.date
                              )}
                            </td>
                            <td>
                              {isEditing ? (
                                <input
                                  type="text"
                                  className="form-input review-table-input"
                                  value={pendingDraftName}
                                  onChange={(e) => setPendingDraftName(e.target.value)}
                                />
                              ) : (
                                <>
                                  <div>{item.name}</div>
                                  <div className="review-meta">Year: {item.year}</div>
                                </>
                              )}
                            </td>
                            <td>
                              <div>{item.sourceNotification}</div>
                              <div className="review-meta">
                                {[item.gazetteIssue, item.publicationDate, item.sourceDocument]
                                  .filter(Boolean)
                                  .join(' | ')}
                                {item.sourceUrl ? (
                                  <>
                                    {' '}
                                    <a
                                      href={item.sourceUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="review-source-link"
                                    >
                                      PDF
                                    </a>
                                  </>
                                ) : null}
                              </div>
                            </td>
                            <td>
                              {isEditing ? (
                                <div className="review-item-actions">
                                  <button
                                    type="button"
                                    className="modal-save-btn"
                                    onClick={() => handleApprovePending(item, true)}
                                  >
                                    Save &amp; Accept
                                  </button>
                                  <button
                                    type="button"
                                    className="modal-cancel-btn"
                                    onClick={() => setEditingPendingId(null)}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="review-item-actions">
                                  <button
                                    type="button"
                                    className="modal-cancel-btn"
                                    onClick={() => {
                                      setEditingPendingId(item.id);
                                      setPendingDraftDate(item.date);
                                      setPendingDraftName(item.name);
                                    }}
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    className="modal-save-btn"
                                    onClick={() => handleApprovePending(item, false)}
                                  >
                                    Accept
                                  </button>
                                  <button
                                    type="button"
                                    className="modal-cancel-btn"
                                    onClick={() => handleRejectPending(item.id)}
                                  >
                                    Reject
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="review-section">
              <h4 className="review-section-title">
                Approved Holidays for {year} ({yearApprovedHolidays.length})
              </h4>
              {yearApprovedHolidays.length === 0 ? (
                <p className="leave-details-empty">
                  Official holiday notification for {year} is not yet published. Periodic checks
                  continue automatically.
                </p>
              ) : (
                <ul className="review-list">
                  {yearApprovedHolidays.map((item) => (
                      <li key={item.id} className="review-item">
                        <div className="review-item-info">
                          <span>
                            {item.date} – {item.name}
                          </span>
                          <span className="review-meta">
                            Source: {item.sourceNotification} | Status: {item.approvalStatus}
                          </span>
                        </div>
                      </li>
                    ))}
                </ul>
              )}
            </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
