// Verified 2026 Tamil Nadu Government Public Holidays (G.O.(Ms.) No. 708)
// Used as offline fallback only if the shared backend database is unreachable.
export const FALLBACK_APPROVED_HOLIDAYS = [
  { date: '2026-01-01', year: 2026, name: "New Year's Day", sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-01-15', year: 2026, name: 'Pongal', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-01-16', year: 2026, name: 'Thiruvalluvar Day', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-01-17', year: 2026, name: 'Uzhavar Thirunal', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-01-26', year: 2026, name: 'Republic Day', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-02-01', year: 2026, name: 'Thai Poosam', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-03-19', year: 2026, name: "Telugu New Year's Day", sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-03-21', year: 2026, name: 'Ramzan (Id-ul-Fitr)', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-03-31', year: 2026, name: 'Mahaveer Jayanthi', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-04-03', year: 2026, name: 'Good Friday', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-04-14', year: 2026, name: "Tamil New Year's Day", sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-05-01', year: 2026, name: 'May Day', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-05-28', year: 2026, name: 'Bakrid (Id-ul-Azha)', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-06-26', year: 2026, name: 'Muharram', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-08-15', year: 2026, name: 'Independence Day', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-08-26', year: 2026, name: 'Milad-un-Nabi', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-09-04', year: 2026, name: 'Krishna Jayanthi', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-09-14', year: 2026, name: 'Vinayagar Chathurthi', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-10-02', year: 2026, name: 'Gandhi Jayanthi', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-10-19', year: 2026, name: 'Ayudha Pooja', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-10-20', year: 2026, name: 'Vijayadasami', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-11-08', year: 2026, name: 'Deepavali', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
  { date: '2026-12-25', year: 2026, name: 'Christmas', sourceNotification: 'G.O.(Ms.) No. 708', approvalStatus: 'approved' },
];

function pad2(value) {
  return String(value).padStart(2, '0');
}

function toDateKey(year, monthIndex, day) {
  return `${year}-${pad2(monthIndex + 1)}-${pad2(day)}`;
}

/**
 * Builds the leave Map<YYYY-MM-DD, reason> for [minYear, maxYear] from:
 * 1. Automatic weekend rules (every Sunday, 2nd Saturday, 4th Saturday)
 * 2. Only Admin-approved official Tamil Nadu Government holidays (never predicted dates).
 */
export function buildInitialLeaveMap(
  minYear = 2026,
  maxYear = 2050,
  approvedHolidays = FALLBACK_APPROVED_HOLIDAYS
) {
  const leaveMap = new Map();

  for (let year = minYear; year <= maxYear; year += 1) {
    for (let month = 0; month < 12; month += 1) {
      const daysInMonth = new Date(year, month + 1, 0).getDate();
      let saturdayCount = 0;

      for (let day = 1; day <= daysInMonth; day += 1) {
        const dayOfWeek = new Date(year, month, day).getDay();
        const key = toDateKey(year, month, day);

        if (dayOfWeek === 0) {
          leaveMap.set(key, 'Sunday');
        } else if (dayOfWeek === 6) {
          saturdayCount += 1;
          if (saturdayCount === 2) {
            leaveMap.set(key, '2nd Saturday');
          } else if (saturdayCount === 4) {
            leaveMap.set(key, '4th Saturday');
          }
        }
      }
    }
  }

  for (const holiday of approvedHolidays) {
    if (
      holiday &&
      holiday.approvalStatus === 'approved' &&
      typeof holiday.date === 'string' &&
      typeof holiday.name === 'string'
    ) {
      leaveMap.set(holiday.date, holiday.name);
    }
  }

  return leaveMap;
}
