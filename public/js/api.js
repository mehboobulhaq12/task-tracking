// ============================================
// Effect3 Task Tracker - API Client
// ============================================

const EFFECT3_BASE_PATH = document.querySelector('meta[name="effect3-base-path"]')?.content || '';
const EFFECT3_API_ORIGIN = String(document.querySelector('meta[name="effect3-api-origin"]')?.content || '').replace(/\/+$/, '');

function withBasePath(path = '/') {
  if (!EFFECT3_BASE_PATH) return path;
  if (path === '/') return `${EFFECT3_BASE_PATH}/`;
  if (path.startsWith('/')) return `${EFFECT3_BASE_PATH}${path}`;
  return `${EFFECT3_BASE_PATH}/${path}`;
}

function withApiOrigin(path = '/') {
  const relativePath = withBasePath(path);
  return EFFECT3_API_ORIGIN ? `${EFFECT3_API_ORIGIN}${relativePath}` : relativePath;
}

const API = {
  base: EFFECT3_API_ORIGIN ? `${EFFECT3_API_ORIGIN}${EFFECT3_BASE_PATH}` : EFFECT3_BASE_PATH,

  async request(url, options = {}) {
    try {
      const res = await fetch(withApiOrigin(url), {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...options.headers },
        ...options
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        if (res.status === 401) {
          window.dispatchEvent(new CustomEvent('effect3:auth-required', { detail: err }));
        }
        throw new Error(err.error || 'Request failed');
      }
      return res.json();
    } catch (err) {
      console.error(`API Error [${url}]:`, err);
      throw err;
    }
  },

  // Dashboard
  getDashboard() { return this.request('/api/dashboard'); },
  getSession() { return this.request('/api/auth/session'); },
  signup(data) { return this.request('/api/auth/signup', { method: 'POST', body: JSON.stringify(data) }); },
  login(data) { return this.request('/api/auth/login', { method: 'POST', body: JSON.stringify(data) }); },
  loginWithGoogle(data) { return this.request('/api/auth/google', { method: 'POST', body: JSON.stringify(data) }); },
  logout() { return this.request('/api/auth/logout', { method: 'POST' }); },
  getOnboardingStatus() { return this.request('/api/onboarding/status'); },
  completeOnboarding(data) { return this.request('/api/onboarding/complete', { method: 'POST', body: JSON.stringify(data) }); },
  getWorkspaces() { return this.request('/api/workspaces'); },
  switchWorkspace(workspaceId) { return this.request('/api/workspaces/switch', { method: 'POST', body: JSON.stringify({ workspaceId }) }); },
  createTeamWorkspace(data) { return this.request('/api/workspaces/team', { method: 'POST', body: JSON.stringify(data) }); },
  createWorkspaceInvite(data) { return this.request('/api/workspaces/invites', { method: 'POST', body: JSON.stringify(data) }); },
  acceptWorkspaceInvite(inviteCode) { return this.request('/api/workspaces/invites/accept', { method: 'POST', body: JSON.stringify({ inviteCode }) }); },
  getSettings() { return this.request('/api/settings'); },
  updateSettings(data) { return this.request('/api/settings', { method: 'PUT', body: JSON.stringify(data) }); },

  // Tasks
  getTasks(filters = {}) {
    const params = new URLSearchParams(filters).toString();
    return this.request(`/api/tasks${params ? '?' + params : ''}`);
  },
  getTask(id) { return this.request(`/api/tasks/${id}`); },
  createTask(data) { return this.request('/api/tasks', { method: 'POST', body: JSON.stringify(data) }); },
  updateTask(id, data) { return this.request(`/api/tasks/${id}`, { method: 'PUT', body: JSON.stringify(data) }); },
  deleteTask(id) { return this.request(`/api/tasks/${id}`, { method: 'DELETE' }); },
  getTodayLineup() { return this.request('/api/tasks/planner/today'); },
  rebalanceLineup() { return this.request('/api/tasks/planner/rebalance', { method: 'POST' }); },
  deferTask(id) { return this.request(`/api/tasks/planner/defer/${id}`, { method: 'POST' }); },

  // Goals
  getGoals(filters = {}) {
    const params = new URLSearchParams(filters).toString();
    return this.request(`/api/goals${params ? '?' + params : ''}`);
  },
  createGoal(data) { return this.request('/api/goals', { method: 'POST', body: JSON.stringify(data) }); },
  updateGoal(id, data) { return this.request(`/api/goals/${id}`, { method: 'PUT', body: JSON.stringify(data) }); },
  deleteGoal(id) { return this.request(`/api/goals/${id}`, { method: 'DELETE' }); },

  // Reminders
  getReminders() { return this.request('/api/reminders'); },
  createReminder(data) { return this.request('/api/reminders', { method: 'POST', body: JSON.stringify(data) }); },
  checkReminders() { return this.request('/api/reminders/check'); },
  syncAppleReminders() { return this.request('/api/reminders/sync-apple', { method: 'POST' }); },

  // Calendar
  getCalendarStatus() { return this.request('/api/calendar/status'); },
  startCalendarAuth() { return this.request('/api/calendar/auth'); },
  syncCalendar() { return this.request('/api/calendar/sync', { method: 'POST' }); },
  disconnectCalendar() { return this.request('/api/calendar/disconnect', { method: 'POST' }); },

  // Notion
  getNotionStatus() { return this.request('/api/notion/status'); },
  configureNotionOAuth(data) { return this.request('/api/notion/oauth/configure', { method: 'POST', body: JSON.stringify(data) }); },
  startNotionOAuth() { return this.request('/api/notion/oauth/auth'); },
  searchNotionSources(data) { return this.request('/api/notion/data-sources', { method: 'POST', body: JSON.stringify(data) }); },
  configureNotion(data) { return this.request('/api/notion/configure', { method: 'POST', body: JSON.stringify(data) }); },
  syncNotion() { return this.request('/api/notion/sync', { method: 'POST' }); },
  disconnectNotion() { return this.request('/api/notion/disconnect', { method: 'POST' }); },

  // Productivity
  getProductivityToday() { return this.request('/api/productivity/today'); },
  logProductivity(data) { return this.request('/api/productivity/log', { method: 'POST', body: JSON.stringify(data) }); },
  logProductivityBeacon(data) {
    if (!navigator.sendBeacon) return false;

    const body = new Blob([JSON.stringify(data)], { type: 'application/json' });
    return navigator.sendBeacon(withApiOrigin('/api/productivity/log'), body);
  },
  getActiveWindow() { return this.request('/api/productivity/active-window'); },
  saveDailySummary(data) { return this.request('/api/productivity/daily-summary', { method: 'POST', body: JSON.stringify(data) }); },
  getProductivitySummaries() { return this.request('/api/productivity/summaries'); }
};
