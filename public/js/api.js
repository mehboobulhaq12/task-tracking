// ============================================
// Effect3 Task Tracker - API Client
// ============================================

const API = {
  base: '',

  async request(url, options = {}) {
    try {
      const res = await fetch(`${this.base}${url}`, {
        headers: { 'Content-Type': 'application/json', ...options.headers },
        ...options
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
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

  // Productivity
  getProductivityToday() { return this.request('/api/productivity/today'); },
  logProductivity(data) { return this.request('/api/productivity/log', { method: 'POST', body: JSON.stringify(data) }); },
  getActiveWindow() { return this.request('/api/productivity/active-window'); },
  saveDailySummary(data) { return this.request('/api/productivity/daily-summary', { method: 'POST', body: JSON.stringify(data) }); },
  getProductivitySummaries() { return this.request('/api/productivity/summaries'); }
};
