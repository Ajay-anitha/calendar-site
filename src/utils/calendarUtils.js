export const MIN_YEAR = 2026;
export const MAX_YEAR = 2050;

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Formats a year, 0-based month index, and day of month into YYYY-MM-DD.
 */
export function formatDateKey(year, monthIndex, day) {
  const mm = String(monthIndex + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

/**
 * Formats a year, 0-based month index, and day of month into DD-MM-YYYY.
 */
export function formatDisplayDate(year, monthIndex, day) {
  const dd = String(day).padStart(2, '0');
  const mm = String(monthIndex + 1).padStart(2, '0');
  return `${dd}-${mm}-${year}`;
}

/**
 * Returns the initial (year, monthIndex) clamped to [Jan 2026, Dec 2050].
 */
export function getInitialMonthYear(referenceDate = new Date()) {
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();

  if (year < MIN_YEAR) {
    return { year: MIN_YEAR, month: 0 };
  }
  if (year > MAX_YEAR) {
    return { year: MAX_YEAR, month: 11 };
  }
  return { year, month };
}

/**
 * Returns true if the given year is a leap year.
 */
export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Returns the number of days in the specified month (0-based monthIndex).
 */
export function getDaysInMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/**
 * Returns the total number of days in the specified year.
 */
export function getDaysInYear(year) {
  return isLeapYear(year) ? 366 : 365;
}

/**
 * Builds the 7-column calendar grid cells for a given month.
 * Leading and trailing padding slots are null; date slots contain day & dateKey.
 */
export function buildMonthGrid(year, monthIndex) {
  const daysInMonth = getDaysInMonth(year, monthIndex);
  const firstWeekday = new Date(year, monthIndex, 1).getDay();
  const cells = [];

  for (let i = 0; i < firstWeekday; i += 1) {
    cells.push(null);
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({
      day,
      dateKey: formatDateKey(year, monthIndex, day),
    });
  }

  const remainder = cells.length % 7;
  if (remainder !== 0) {
    for (let i = 0; i < 7 - remainder; i += 1) {
      cells.push(null);
    }
  }

  return cells;
}

/**
 * Computes accurate working days and leave days for a given month.
 */
export function getMonthlySummary(year, monthIndex, leaveMap) {
  const totalDays = getDaysInMonth(year, monthIndex);
  let leaveDays = 0;

  for (let day = 1; day <= totalDays; day += 1) {
    if (leaveMap.has(formatDateKey(year, monthIndex, day))) {
      leaveDays += 1;
    }
  }

  return {
    workingDays: totalDays - leaveDays,
    leaveDays,
  };
}

/**
 * Computes accurate working days and leave days for a given year.
 */
export function getYearlySummary(year, leaveMap) {
  const totalDays = getDaysInYear(year);
  const yearPrefix = `${year}-`;
  let leaveDays = 0;

  for (const dateKey of leaveMap.keys()) {
    if (dateKey.startsWith(yearPrefix)) {
      const [y, m, d] = dateKey.split('-').map(Number);
      if (y === year && m >= 1 && m <= 12 && d >= 1 && d <= getDaysInMonth(year, m - 1)) {
        leaveDays += 1;
      }
    }
  }

  return {
    workingDays: totalDays - leaveDays,
    leaveDays,
  };
}

/**
 * Returns chronological leave entries for the selected month in DD-MM-YYYY format.
 */
export function getMonthlyLeaveDetails(year, monthIndex, leaveMap) {
  const totalDays = getDaysInMonth(year, monthIndex);
  const entries = [];

  for (let day = 1; day <= totalDays; day += 1) {
    const dateKey = formatDateKey(year, monthIndex, day);
    if (leaveMap.has(dateKey)) {
      entries.push({
        dateKey,
        displayDate: formatDisplayDate(year, monthIndex, day),
        reason: leaveMap.get(dateKey) || 'Leave',
      });
    }
  }

  return entries;
}

/**
 * Applies saved Admin overrides on top of the automatic leave Map.
 * Admin changes override Sundays, 2nd/4th Saturdays, and TN Govt holidays.
 */
export function applyAdminOverrides(baseLeaveMap, adminOverrides) {
  const effectiveMap = new Map(baseLeaveMap);

  for (const [dateKey, override] of Object.entries(adminOverrides || {})) {
    if (!override || typeof override !== 'object') continue;

    if (override.status === 'working') {
      effectiveMap.delete(dateKey);
    } else if (override.status === 'leave') {
      const reason = typeof override.reason === 'string' && override.reason.trim()
        ? override.reason.trim()
        : 'Leave';
      effectiveMap.set(dateKey, reason);
    }
  }

  return effectiveMap;
}
