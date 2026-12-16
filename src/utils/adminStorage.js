const ADMIN_OVERRIDES_STORAGE_KEY = 'office_calendar_admin_overrides_v1';
const ADMIN_TOKEN_STORAGE_KEY = 'office_calendar_admin_token_v1';

export function loadAdminOverrides() {
  try {
    const raw = localStorage.getItem(ADMIN_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveAdminOverrides(overrides) {
  try {
    localStorage.setItem(ADMIN_OVERRIDES_STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    // Ignore storage errors if quota/private mode restricts localStorage
  }
}

export function loadAdminToken() {
  try {
    return localStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveAdminToken(token) {
  try {
    if (token) {
      localStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}
