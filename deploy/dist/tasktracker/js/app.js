// ============================================
// Effect3 Task Tracker - Main App
// ============================================

let currentPage = 'dashboard';
let dashboardData = null;
let productivityInterval = null;
let notionSourceOptions = [];
let notionSourceLookupInFlight = false;
let notionSourceQuery = '';
let notionDraftClientId = '';
let notionDraftClientSecret = '';
let notionDraftToken = '';
let notionDraftDatabaseId = '';
const PRODUCTIVITY_POLL_MS = 30000;
const PRODUCTIVITY_MIN_LOG_SECONDS = 5;
const PRODUCTIVITY_MAX_LOG_SECONDS = 90;
let productivitySamplesToday = 0;
let lastTrackedApp = '';
let trackingActive = false;
let trackingLastError = '';
let productivityLastSample = null;
let productivityLastSampledAt = 0;
let productivityLastLoggedAt = 0;
let currentUser = null;
let authBootstrapped = false;
let googleAuthClientId = '';
let googleAuthReady = false;
const APP_BASE_PATH = document.querySelector('meta[name="effect3-base-path"]')?.content || '';

function withBasePath(path = '/') {
  if (!APP_BASE_PATH) return path;
  if (path === '/') return `${APP_BASE_PATH}/`;
  if (path.startsWith('/')) return `${APP_BASE_PATH}${path}`;
  return `${APP_BASE_PATH}/${path}`;
}

function assetUrl(path) {
  return withBasePath(path.startsWith('/') ? path : `/${path}`);
}

function absoluteUrl(path) {
  return `${window.location.origin}${withBasePath(path)}`;
}

// ---- Init ----
document.addEventListener('DOMContentLoaded', () => {
  initializeApplication();
});

async function initializeApplication() {
  registerServiceWorker();
  window.addEventListener('effect3:auth-required', handleAuthRequired);

  try {
    const session = await API.getSession();
    googleAuthClientId = session.googleClientId || '';
    googleAuthReady = Boolean(session.googleSigninReady);

    if (session.authenticated && session.user) {
      bootstrapAuthenticatedApp(session.user);
    } else {
      renderAuthScreen();
    }
  } catch (err) {
    renderAuthScreen();
  }
}

function bootstrapAuthenticatedApp(user) {
  currentUser = user;
  showAuthenticatedLayout();
  renderCurrentUser();

  if (!authBootstrapped) {
    authBootstrapped = true;
    requestNotificationPermission();
    setupNavigation();
    startReminderChecker();
  }

  if (!productivityInterval) {
    startProductivityTracker();
  }

  handlePostAuthUrlParams();
  loadPage(currentPage || 'dashboard');
}

function showAuthenticatedLayout() {
  document.getElementById('auth-screen')?.classList.remove('active');
  const appContainer = document.querySelector('.app-container');
  if (appContainer) appContainer.style.display = 'flex';
}

function hideAuthenticatedLayout() {
  const appContainer = document.querySelector('.app-container');
  if (appContainer) appContainer.style.display = 'none';
  document.getElementById('auth-screen')?.classList.add('active');
}

function handlePostAuthUrlParams() {
  const params = new URLSearchParams(window.location.search);

  if (params.get('google') === 'connected') {
    showToast('Google Calendar connected!', 'success');
    window.history.replaceState({}, '', withBasePath('/'));
  }
  if (params.get('notion') === 'connected') {
    const mode = params.get('mode');
    showToast(
      mode === 'ready'
        ? 'Notion connected and database selected!'
        : 'Notion connected! Choose a shared database next.',
      'success'
    );
    window.history.replaceState({}, '', withBasePath('/'));
  }
  if (params.get('notion') === 'error') {
    showToast(decodeURIComponent(params.get('reason') || 'Notion authorization failed'), 'error');
    window.history.replaceState({}, '', withBasePath('/'));
  }
  if (params.get('action') === 'add-task') {
    setTimeout(() => openTaskModal(), 500);
  }
}

function renderCurrentUser() {
  const accountEl = document.getElementById('sidebar-account');
  if (!accountEl || !currentUser) return;

  const initials = (currentUser.name || currentUser.email || '?')
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  accountEl.innerHTML = `
    <div class="sidebar-user">
      <div class="sidebar-user-avatar">${escapeHtml(initials)}</div>
      <div class="sidebar-user-meta">
        <div class="sidebar-user-name">${escapeHtml(currentUser.name || currentUser.email)}</div>
        <div class="sidebar-user-email">${escapeHtml(currentUser.email)}</div>
      </div>
      <button class="btn btn-ghost btn-sm" onclick="logoutUser()">Logout</button>
    </div>
  `;
}

let authMode = 'login';

function renderAuthScreen() {
  hideAuthenticatedLayout();
  const authScreen = document.getElementById('auth-screen');
  if (!authScreen) return;

  authScreen.innerHTML = `
    <div class="auth-card">
      <div class="auth-brand">
        <img src="${assetUrl('/images/effect3-logo.png')}" alt="Effect3" class="auth-logo">
        <div>
          <div class="auth-title">Task Tracker</div>
          <div class="auth-subtitle">Sign in to manage your own tasks, clients, reminders, and productivity data.</div>
        </div>
      </div>

      <div class="auth-switcher">
        <button class="auth-switch ${authMode === 'login' ? 'active' : ''}" onclick="setAuthMode('login')">Sign in</button>
        <button class="auth-switch ${authMode === 'signup' ? 'active' : ''}" onclick="setAuthMode('signup')">Create account</button>
      </div>

      ${authMode === 'signup' ? `
        <div class="form-group">
          <label class="form-label">Full name</label>
          <input type="text" class="form-input" id="auth-name" placeholder="Your name">
        </div>
      ` : ''}

      <div class="form-group">
        <label class="form-label">Email</label>
        <input type="email" class="form-input" id="auth-email" placeholder="you@example.com">
      </div>

      <div class="form-group">
        <label class="form-label">Password</label>
        <input type="password" class="form-input" id="auth-password" placeholder="${authMode === 'signup' ? 'At least 8 characters' : 'Your password'}">
      </div>

      <button class="btn btn-primary auth-submit" onclick="submitAuthForm()">
        ${authMode === 'signup' ? 'Create account' : 'Sign in'}
      </button>

      <div class="auth-divider"><span>or</span></div>
      <div id="google-signin-button" class="google-signin-button"></div>
      ${googleAuthClientId && googleAuthReady ? '' : '<p class="auth-note">Google sign-in will appear after the Google client is configured for this deployment.</p>'}
    </div>
  `;

  initializeGoogleSignInButton();
}

function setAuthMode(mode) {
  authMode = mode;
  renderAuthScreen();
}

async function submitAuthForm() {
  const email = document.getElementById('auth-email')?.value.trim();
  const password = document.getElementById('auth-password')?.value || '';
  const name = document.getElementById('auth-name')?.value.trim() || '';

  try {
    const result = authMode === 'signup'
      ? await API.signup({ name, email, password })
      : await API.login({ email, password });

    showToast(authMode === 'signup' ? 'Account created!' : 'Signed in!', 'success');
    bootstrapAuthenticatedApp(result.user);
  } catch (err) {
    showToast(err.message || 'Authentication failed', 'error');
  }
}

function initializeGoogleSignInButton(retryCount = 0) {
  const container = document.getElementById('google-signin-button');
  if (!container || !googleAuthClientId || !googleAuthReady) return;

  if (!window.google?.accounts?.id) {
    if (retryCount < 10) {
      setTimeout(() => initializeGoogleSignInButton(retryCount + 1), 300);
    }
    return;
  }

  container.innerHTML = '';
  window.google.accounts.id.initialize({
    client_id: googleAuthClientId,
    callback: handleGoogleCredential
  });
  window.google.accounts.id.renderButton(container, {
    theme: 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'pill',
    width: 320
  });
}

async function handleGoogleCredential(response) {
  try {
    const result = await API.loginWithGoogle({ credential: response.credential });
    showToast('Signed in with Google!', 'success');
    bootstrapAuthenticatedApp(result.user);
  } catch (err) {
    showToast(err.message || 'Google sign-in failed', 'error');
  }
}

async function logoutUser() {
  try {
    await API.logout();
  } catch (err) {
    // Ignore logout failures and still reset the local view.
  }

  currentUser = null;
  lastTrackedApp = '';
  productivityLastSample = null;
  productivityLastSampledAt = 0;
  productivityLastLoggedAt = 0;
  trackingLastError = '';
  if (productivityInterval) clearInterval(productivityInterval);
  productivityInterval = null;
  showToast('Signed out', 'success');
  renderAuthScreen();
}

function handleAuthRequired() {
  if (!currentUser) return;
  currentUser = null;
  if (productivityInterval) clearInterval(productivityInterval);
  productivityInterval = null;
  renderAuthScreen();
}

// ---- Service Worker ----
async function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register(withBasePath('/sw.js'));
    } catch (err) {
      console.error('SW registration failed:', err);
    }
  }
}

// ---- Notifications ----
async function requestNotificationPermission() {
  if ('Notification' in window && Notification.permission === 'default') {
    await Notification.requestPermission();
  }
}

function showNotification(title, body) {
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification(title, {
      body,
      icon: assetUrl('/icons/icon-192.png'),
      badge: assetUrl('/icons/icon-192.png')
    });
  }
}

// ---- Navigation ----
function setupNavigation() {
  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', () => {
      const page = item.dataset.page;
      if (page) loadPage(page);
      // Close mobile sidebar
      document.querySelector('.sidebar').classList.remove('open');
    });
  });

  document.querySelector('.mobile-toggle')?.addEventListener('click', () => {
    document.querySelector('.sidebar').classList.toggle('open');
  });

  // Close sidebar on overlay click
  document.addEventListener('click', (e) => {
    const sidebar = document.querySelector('.sidebar');
    const toggle = document.querySelector('.mobile-toggle');
    if (window.innerWidth <= 768 && sidebar.classList.contains('open') &&
        !sidebar.contains(e.target) && !toggle.contains(e.target)) {
      sidebar.classList.remove('open');
    }
  });
}

function loadPage(page) {
  if (!currentUser) return;

  currentPage = page;
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.querySelector(`.nav-item[data-page="${page}"]`)?.classList.add('active');
  document.querySelectorAll('.page-section').forEach(s => s.classList.remove('active'));
  document.getElementById(`page-${page}`)?.classList.add('active');

  switch (page) {
    case 'dashboard': loadDashboard(); break;
    case 'tasks': loadTasks(); break;
    case 'clients': loadClients(); break;
    case 'productivity': loadProductivity(); break;
    case 'settings': loadSettings(); break;
  }
}

// ---- Motivational Messages ----
function getMotivation(daysLeft, clientsClosed, target) {
  if (clientsClosed >= target) return "🎉 TARGET ACHIEVED! You did it! Time to celebrate!";
  if (daysLeft <= 0) return "⏰ Time's up! But keep pushing, every client counts!";
  if (daysLeft <= 2) return `🔥 ${daysLeft} DAYS LEFT! LOCK IN! ${target - clientsClosed} clients to go. NO DISTRACTIONS!`;
  if (daysLeft <= 5) return `⚡ ${daysLeft} days remaining. ${target - clientsClosed} more clients needed. STAY FOCUSED!`;
  if (clientsClosed > 0) return `💪 ${clientsClosed}/${target} clients closed! Keep the momentum going!`;
  return "🚀 Day 1 energy! Let's close these clients. NO EXCUSES!";
}

// ============================================
// DASHBOARD PAGE
// ============================================
async function loadDashboard() {
  try {
    dashboardData = await API.getDashboard();
    renderDashboard(dashboardData);
  } catch (err) {
    showToast('Failed to load dashboard', 'error');
  }
}

function renderDashboard(data) {
  const container = document.getElementById('page-dashboard');
  const { campaign, tasks, clients, categoryStats, todayTasks } = data;

  container.innerHTML = `
    <div class="page-header">
      <h2>Dashboard</h2>
      <div class="header-actions">
        <button class="btn btn-primary" onclick="openTaskModal()">+ Add Task</button>
        <button class="btn btn-secondary" onclick="openClientModal()">+ Add Client</button>
      </div>
    </div>

    <div class="motivation-bar">${getMotivation(campaign.daysLeft, clients.closed, campaign.targetClients)}</div>

    <!-- Countdown -->
    <div class="countdown-hero">
      <div class="countdown-section">
        <div class="countdown-number">${campaign.daysLeft}</div>
        <div class="countdown-label">Days Left</div>
      </div>
      <div class="countdown-section">
        <div class="countdown-number" style="color: ${clients.closed >= campaign.targetClients ? 'var(--success)' : 'var(--orange)'}">${clients.closed}/${campaign.targetClients}</div>
        <div class="countdown-label">Clients Closed</div>
      </div>
      <div class="countdown-section">
        <div class="countdown-number">${tasks.progress}%</div>
        <div class="countdown-label">Tasks Done</div>
      </div>
    </div>

    <!-- Stats -->
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">Total Tasks</div>
        <div class="stat-value">${tasks.total}</div>
        <div class="progress-bar"><div class="progress-fill" style="width: ${tasks.progress}%"></div></div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Completed</div>
        <div class="stat-value success">${tasks.completed}</div>
        <div class="stat-sub">out of ${tasks.total} tasks</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Pending</div>
        <div class="stat-value ${tasks.pending > 5 ? 'warning' : ''}">${tasks.pending}</div>
        <div class="stat-sub">tasks remaining</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Days Elapsed</div>
        <div class="stat-value ${campaign.daysLeft <= 3 ? 'danger' : 'orange'}">${campaign.daysElapsed}</div>
        <div class="stat-sub">of ${campaign.campaignDays} days</div>
      </div>
    </div>

    <div class="grid-3">
      <!-- Today's Tasks -->
      <div class="card">
        <div class="card-header">
          <span class="card-title">📋 Today's Tasks</span>
          <span style="font-size:12px;color:var(--text-muted)">${todayTasks.filter(t => t.status === 'completed').length}/${todayTasks.length} done</span>
        </div>
        <div class="task-list" id="today-tasks">
          ${todayTasks.length === 0 ? '<div class="empty-state"><div class="icon">📝</div><p>No tasks for today. Add some!</p></div>' :
            todayTasks.map(task => renderTaskItem(task)).join('')}
        </div>
      </div>

      <!-- Category Progress -->
      <div class="card">
        <div class="card-header">
          <span class="card-title">📊 By Category</span>
        </div>
        <div class="category-stats">
          ${renderCategoryStats(categoryStats)}
        </div>
      </div>
    </div>
  `;

  // Update sidebar countdown
  const sidebarDays = document.getElementById('sidebar-days-left');
  if (sidebarDays) sidebarDays.textContent = campaign.daysLeft;
}

function renderTaskItem(task) {
  const catLabels = { content: '📝 Content', linkedin: '💼 LinkedIn', reddit: '🔴 Reddit', instagram: '📸 Instagram', facebook: '👥 Facebook', leadgen: '🎯 Lead Gen', other: '📌 Other' };
  const isCompleted = task.status === 'completed';
  const priorityStars = '⭐'.repeat(task.priority);

  return `
    <div class="task-item ${isCompleted ? 'completed' : ''}" data-id="${task.id}">
      <div class="task-checkbox ${isCompleted ? 'checked' : ''}" onclick="toggleTask(${task.id}, '${isCompleted ? 'pending' : 'completed'}')"></div>
      <div class="task-info" onclick="openEditTaskModal(${task.id})">
        <div class="task-title">${task.title}</div>
        <div class="task-meta">
          <span class="task-category cat-${task.category}">${catLabels[task.category] || task.category}</span>
          <span class="task-priority">${priorityStars}</span>
          ${task.due_time ? `<span>🕐 ${task.due_time}</span>` : ''}
          ${task.estimated_minutes ? `<span>⏱ ${task.estimated_minutes}m</span>` : ''}
        </div>
      </div>
      <div class="interest-bar" title="Interest: ${task.interest_level}/10">
        ${Array.from({length: 10}, (_, i) => `<div class="interest-dot ${i < task.interest_level ? 'active' : ''}"></div>`).join('')}
      </div>
      <div class="task-actions">
        <button class="task-action-btn" onclick="openEditTaskModal(${task.id})" title="Edit">✏️</button>
        <button class="task-action-btn delete" onclick="deleteTask(${task.id})" title="Delete">🗑️</button>
      </div>
    </div>
  `;
}

function renderCategoryStats(stats) {
  const catInfo = {
    content: { icon: '📝', name: 'Content' },
    linkedin: { icon: '💼', name: 'LinkedIn' },
    reddit: { icon: '🔴', name: 'Reddit' },
    instagram: { icon: '📸', name: 'Instagram' },
    facebook: { icon: '👥', name: 'Facebook' },
    leadgen: { icon: '🎯', name: 'Lead Gen' },
    other: { icon: '📌', name: 'Other' }
  };

  if (!stats || stats.length === 0) {
    return '<div class="empty-state"><p>No tasks yet</p></div>';
  }

  return stats.map(cat => {
    const info = catInfo[cat.category] || { icon: '📌', name: cat.category };
    const pct = cat.total > 0 ? Math.round((cat.completed / cat.total) * 100) : 0;
    return `
      <div class="category-row">
        <span class="category-icon">${info.icon}</span>
        <div class="category-info">
          <div class="category-name">${info.name}</div>
          <div class="category-progress">
            <div class="category-bar"><div class="category-fill" style="width: ${pct}%"></div></div>
            <span class="category-count">${cat.completed}/${cat.total}</span>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// ============================================
// TASKS PAGE
// ============================================
async function loadTasks(filter = {}) {
  try {
    const tasks = await API.getTasks(filter);
    renderTasksPage(tasks, filter);
  } catch (err) {
    showToast('Failed to load tasks', 'error');
  }
}

function renderTasksPage(tasks, activeFilter = {}) {
  const container = document.getElementById('page-tasks');
  const categories = ['all', 'content', 'linkedin', 'reddit', 'instagram', 'facebook', 'leadgen', 'other'];
  const statuses = ['all', 'pending', 'in_progress', 'completed'];

  container.innerHTML = `
    <div class="page-header">
      <h2>All Tasks</h2>
      <div class="header-actions">
        <button class="btn btn-primary" onclick="openTaskModal()">+ Add Task</button>
      </div>
    </div>

    <div class="tabs" id="category-tabs">
      ${categories.map(c => `
        <button class="tab ${(!activeFilter.category && c === 'all') || activeFilter.category === c ? 'active' : ''}" 
          onclick="loadTasks(${c === 'all' ? '{}' : `{category:'${c}'}`})">
          ${c === 'all' ? '📋 All' : { content: '📝 Content', linkedin: '💼 LinkedIn', reddit: '🔴 Reddit', instagram: '📸 Instagram', facebook: '👥 Facebook', leadgen: '🎯 Lead Gen', other: '📌 Other' }[c]}
        </button>
      `).join('')}
    </div>

    <div class="tabs" id="status-tabs" style="margin-bottom: 20px">
      ${statuses.map(s => `
        <button class="tab ${(!activeFilter.status && s === 'all') || activeFilter.status === s ? 'active' : ''}" 
          onclick="loadTasks({...${JSON.stringify(activeFilter)}, status: ${s === 'all' ? 'undefined' : `'${s}'`}})">
          ${s === 'all' ? 'All' : s === 'in_progress' ? '🔄 In Progress' : s === 'completed' ? '✅ Done' : '⏳ Pending'}
        </button>
      `).join('')}
    </div>

    <div class="task-list">
      ${tasks.length === 0 ? '<div class="empty-state"><div class="icon">📋</div><p>No tasks found. Create your first task!</p></div>' :
        tasks.map(t => renderTaskItem(t)).join('')}
    </div>
  `;
}

// ============================================
// CLIENTS PAGE
// ============================================
async function loadClients() {
  try {
    const clients = await API.getGoals();
    const settings = await API.getSettings();
    renderClientsPage(clients, settings);
  } catch (err) {
    showToast('Failed to load clients', 'error');
  }
}

function renderClientsPage(clients, settings) {
  const container = document.getElementById('page-clients');
  const statuses = ['prospect', 'contacted', 'meeting', 'proposal', 'negotiation', 'closed', 'lost'];
  const statusLabels = {
    prospect: '🔍 Prospect', contacted: '📧 Contacted', meeting: '🤝 Meeting',
    proposal: '📄 Proposal', negotiation: '💬 Negotiation', closed: '✅ Closed', lost: '❌ Lost'
  };

  const closed = clients.filter(c => c.status === 'closed').length;

  container.innerHTML = `
    <div class="page-header">
      <h2>Client Pipeline</h2>
      <div class="header-actions">
        <button class="btn btn-primary" onclick="openClientModal()">+ Add Client</button>
      </div>
    </div>

    <div class="stats-grid" style="margin-bottom:24px">
      <div class="stat-card">
        <div class="stat-label">Goal</div>
        <div class="stat-value orange">${closed}/${settings.target_clients}</div>
        <div class="progress-bar"><div class="progress-fill" style="width: ${Math.round((closed / settings.target_clients) * 100)}%"></div></div>
      </div>
      <div class="stat-card">
        <div class="stat-label">In Pipeline</div>
        <div class="stat-value">${clients.filter(c => !['closed','lost'].includes(c.status)).length}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Closed</div>
        <div class="stat-value success">${closed}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Total Value</div>
        <div class="stat-value orange">$${clients.reduce((s, c) => s + (c.value || 0), 0).toLocaleString()}</div>
      </div>
    </div>

    ${statuses.map(status => {
      const items = clients.filter(c => c.status === status);
      if (items.length === 0) return '';
      return `
        <div class="card" style="margin-bottom:16px">
          <div class="card-header">
            <span class="card-title">${statusLabels[status]} (${items.length})</span>
          </div>
          <div class="pipeline">
            ${items.map(client => `
              <div class="pipeline-item" onclick="openEditClientModal(${client.id})">
                <div class="pipeline-status ${client.status}"></div>
                <div style="flex:1">
                  <div class="pipeline-name">${client.client_name}</div>
                  <div style="font-size:12px;color:var(--text-muted)">${client.company || 'No company'} · ${client.source || 'unknown'}</div>
                </div>
                ${client.value ? `<span style="color:var(--orange);font-weight:600">$${client.value.toLocaleString()}</span>` : ''}
                <button class="task-action-btn delete" onclick="event.stopPropagation();deleteClient(${client.id})" title="Delete">🗑️</button>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }).join('')}

    ${clients.length === 0 ? '<div class="empty-state"><div class="icon">🤝</div><p>No clients yet. Start adding prospects!</p></div>' : ''}
  `;
}

// ============================================
// PRODUCTIVITY PAGE
// ============================================
async function loadProductivity() {
  try {
    const data = await API.getProductivityToday();
    renderProductivityPage(data);
  } catch (err) {
    showToast('Failed to load productivity data', 'error');
  }
}

function renderProductivityPage(data) {
  const container = document.getElementById('page-productivity');
  const productive = data.stats.find(s => s.category === 'productive');
  const neutral = data.stats.find(s => s.category === 'neutral');
  const distraction = data.stats.find(s => s.category === 'distraction');
  productivitySamplesToday = data.stats.reduce((sum, stat) => sum + (stat.entries || 0), 0);

  const totalMinutes = (productive?.total_minutes || 0) + (neutral?.total_minutes || 0) + (distraction?.total_minutes || 0);
  const prodScore = totalMinutes > 0 ? Math.round(((productive?.total_minutes || 0) / totalMinutes) * 100) : 0;

  container.innerHTML = `
    <div class="page-header">
      <h2>Productivity Monitor</h2>
      <div class="header-actions">
        <button class="btn btn-secondary" onclick="trackNow()">🔍 Track Now</button>
        <button class="btn btn-secondary" onclick="loadProductivity()">🔄 Refresh</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px;padding:14px 20px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:14px">
      <div style="display:flex;flex-direction:column;gap:6px;min-width:260px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span id="live-tracking-dot" style="width:10px;height:10px;border-radius:50%;background:${getTrackingIndicatorColor()};animation:pulse 2s infinite"></span>
          <span style="font-size:13px;color:var(--text-secondary)" id="live-tracking-status">${escapeHtml(getTrackingStatusText())}</span>
          <span style="font-size:13px" id="live-tracking-app">${escapeHtml(getTrackedActivityLabel())}</span>
        </div>
        <div style="font-size:12px;color:var(--text-muted)" id="live-tracking-meta">${escapeHtml(getTrackingMetaText())}</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:14px;font-weight:700;color:${prodScore >= 60 ? 'var(--success)' : prodScore >= 30 ? 'var(--warning)' : 'var(--danger)'}">
          Focus Score: ${prodScore}%
        </div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:4px">
          ${productivitySamplesToday} samples logged today
        </div>
      </div>
    </div>

    <div class="prod-summary">
      <div class="prod-summary-item">
        <div class="prod-summary-value" style="color:var(--success)">${productive?.total_minutes || 0}m</div>
        <div class="prod-summary-label">Productive</div>
      </div>
      <div class="prod-summary-item">
        <div class="prod-summary-value" style="color:var(--text-muted)">${neutral?.total_minutes || 0}m</div>
        <div class="prod-summary-label">Neutral</div>
      </div>
      <div class="prod-summary-item">
        <div class="prod-summary-value" style="color:var(--danger)">${distraction?.total_minutes || 0}m</div>
        <div class="prod-summary-label">Distracted</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <span class="card-title">📊 Time Distribution</span>
        </div>
        <div class="prod-bars" id="prod-chart">
          ${renderTimelineBars(data.timeline)}
        </div>
        <div style="display:flex;justify-content:space-between;font-size:10px;color:var(--text-muted);margin-top:6px">
          <span>6am</span><span>9am</span><span>12pm</span><span>3pm</span><span>6pm</span><span>9pm</span>
        </div>
        <div class="prod-legend">
          <span><span class="dot" style="background:var(--success)"></span> Productive</span>
          <span><span class="dot" style="background:var(--text-muted)"></span> Neutral</span>
          <span><span class="dot" style="background:var(--danger)"></span> Distraction</span>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <span class="card-title">🖥️ Top Apps Today</span>
        </div>
        <div class="top-apps">
          ${data.topApps.length === 0 ? '<div class="empty-state"><p>No activity tracked yet today</p></div>' :
            data.topApps.map(app => `
              <div class="app-row">
                <div class="app-category-dot" style="background:${app.category === 'productive' ? 'var(--success)' : app.category === 'distraction' ? 'var(--danger)' : 'var(--text-muted)'}"></div>
                <span class="app-name">${app.app_name}</span>
                <span class="app-time">${app.total_minutes}m</span>
              </div>
            `).join('')}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <span class="card-title">📝 Log Manual Activity</span>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <input type="text" class="form-input" id="manual-app" placeholder="App/Activity name" style="flex:2;min-width:200px">
        <select class="form-select" id="manual-category" style="flex:1;min-width:120px">
          <option value="productive">Productive</option>
          <option value="neutral">Neutral</option>
          <option value="distraction">Distraction</option>
        </select>
        <input type="number" class="form-input" id="manual-duration" placeholder="Minutes" style="flex:1;min-width:100px">
        <button class="btn btn-primary" onclick="logManualActivity()">Log</button>
      </div>
    </div>
  `;
}

function renderTimelineBars(timeline) {
  const hours = Array.from({ length: 18 }, (_, i) => i + 6); // 6am to 11pm
  const maxSeconds = Math.max(...timeline.map(t => t.total_seconds), 1);

  return hours.map(h => {
    const hourStr = h.toString().padStart(2, '0');
    const entries = timeline.filter(t => t.hour === hourStr);
    const productive = entries.find(e => e.category === 'productive')?.total_seconds || 0;
    const distraction = entries.find(e => e.category === 'distraction')?.total_seconds || 0;
    const neutral = entries.find(e => e.category === 'neutral')?.total_seconds || 0;
    const total = productive + distraction + neutral;
    const height = total > 0 ? Math.max(8, (total / maxSeconds) * 100) : 4;
    const color = productive >= distraction ? (productive > 0 ? 'productive' : 'neutral') : 'distraction';
    return `<div class="prod-bar ${color}" style="height:${height}%" title="${h}:00 - ${Math.round(total/60)}min"></div>`;
  }).join('');
}

async function trackNow() {
  try {
    await captureAndTrackActiveWindow({ manual: true, notify: true });
  } catch (err) {
    showToast('Tracking not available', 'warning');
  }
}

async function logManualActivity() {
  const app = document.getElementById('manual-app').value;
  const category = document.getElementById('manual-category').value;
  const duration = parseInt(document.getElementById('manual-duration').value);

  if (!app || !duration) {
    showToast('Fill in all fields', 'warning');
    return;
  }

  try {
    await API.logProductivity({
      app_name: app,
      category,
      duration_seconds: duration * 60
    });
    showToast('Activity logged!', 'success');
    document.getElementById('manual-app').value = '';
    document.getElementById('manual-duration').value = '';
    loadProductivity();
  } catch (err) {
    showToast('Failed to log', 'error');
  }
}

function getTrackedActivityLabel() {
  if (productivityLastSample?.app_name) {
    const host = getHostnameFromUrl(productivityLastSample.url);
    return host ? `${productivityLastSample.app_name} (${host})` : productivityLastSample.app_name;
  }

  return lastTrackedApp || 'Waiting for first sample';
}

function getTrackingIndicatorColor() {
  if (trackingLastError) return 'var(--danger)';
  if (document.hidden) return 'var(--warning)';
  if (!trackingActive || !productivityLastSample) return 'var(--text-muted)';

  return productivityLastSample.category === 'productive'
    ? 'var(--success)'
    : productivityLastSample.category === 'distraction'
      ? 'var(--danger)'
      : 'var(--warning)';
}

function getTrackingStatusText() {
  if (trackingLastError) return `Tracking issue: ${trackingLastError}`;
  if (document.hidden) return 'Tracking pauses while this tracker tab is hidden';
  if (!trackingActive) return 'Live tracking is paused';
  if (!productivityLastSample) return 'Preparing first desktop sample';

  return `Desktop sampling every ${PRODUCTIVITY_POLL_MS / 1000}s while this tracker stays open`;
}

function getTrackingMetaText() {
  const parts = [];

  if (productivityLastLoggedAt) {
    parts.push(`Last saved ${formatTimeOnly(productivityLastLoggedAt)}`);
  } else {
    parts.push('No sample saved yet');
  }

  if (productivityLastSampledAt) {
    parts.push(`Last detected ${formatTimeOnly(productivityLastSampledAt)}`);
  }

  if (productivitySamplesToday) {
    parts.push(`${productivitySamplesToday} samples today`);
  }

  return parts.join(' • ');
}

function updateLiveTrackingIndicator() {
  const dotEl = document.getElementById('live-tracking-dot');
  const statusEl = document.getElementById('live-tracking-status');
  const appEl = document.getElementById('live-tracking-app');
  const metaEl = document.getElementById('live-tracking-meta');

  if (dotEl) dotEl.style.background = getTrackingIndicatorColor();
  if (statusEl) statusEl.textContent = getTrackingStatusText();
  if (appEl) appEl.textContent = getTrackedActivityLabel();
  if (metaEl) metaEl.textContent = getTrackingMetaText();
}

function formatTimeOnly(timestamp) {
  if (!timestamp) return '';

  const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';

  return date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit'
  });
}

function getHostnameFromUrl(value) {
  if (!value) return '';

  try {
    return new URL(value).hostname;
  } catch (err) {
    return '';
  }
}

// ============================================
// SETTINGS PAGE
// ============================================
async function loadSettings() {
  try {
    const ownerDefaults = {
      connected: false,
      hasCredentials: false,
      expectedRedirectUri: absoluteUrl('/api/calendar/callback'),
      authorized: false,
      hasOAuthConfig: false,
      hasToken: false,
      dataSourceId: '',
      databaseId: '',
      workspaceName: '',
      lastSyncedAt: '',
      oauthRedirectUri: absoluteUrl('/api/notion/oauth/callback')
    };

    const [settings, calStatus, notionStatus] = await Promise.all([
      API.getSettings(),
      currentUser?.role === 'owner' ? API.getCalendarStatus() : Promise.resolve(ownerDefaults),
      currentUser?.role === 'owner' ? API.getNotionStatus() : Promise.resolve(ownerDefaults)
    ]);
    renderSettingsPage(settings, calStatus, notionStatus);
  } catch (err) {
    showToast('Failed to load settings', 'error');
  }
}

function formatIntegrationTimestamp(value) {
  if (!value) return '';

  const parsed = new Date(value.replace(' ', 'T'));
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[char]));
}

function renderSettingsPage(settings, calStatus, notionStatus) {
  const container = document.getElementById('page-settings');
  const canManageIntegrations = currentUser?.role === 'owner';
  const googleStatusClass = calStatus.connected ? 'connected' : calStatus.hasCredentials ? 'pending' : 'disconnected';
  const googleStatusLabel = calStatus.connected ? 'Connected' : calStatus.hasCredentials ? 'Ready to connect' : 'Setup required';
  const notionStatusClass = notionStatus.connected ? 'connected' : notionStatus.authorized ? 'pending' : notionStatus.hasOAuthConfig ? 'pending' : 'disconnected';
  const notionStatusLabel = notionStatus.connected
    ? 'Database selected'
    : notionStatus.authorized
      ? 'Authorized'
      : notionStatus.hasOAuthConfig
        ? 'Ready to connect'
        : 'Opens on web';
  const notionClientIdValue = notionDraftClientId || '';
  const notionClientSecretValue = notionDraftClientSecret || '';
  const notionDatabaseValue = notionDraftDatabaseId || notionStatus.dataSourceId || notionStatus.databaseId || '';
  const showNotionSelector = notionStatus.authorized || notionStatus.connected || notionSourceOptions.length > 0 || notionDatabaseValue;
  const notionSourceOptionsMarkup = notionSourceOptions.length
    ? `
      <div class="form-group">
        <label class="form-label">Pick from shared Notion databases</label>
        <select class="form-select" id="notion-source-select" onchange="selectNotionSource(this.value)">
          <option value="">Select a database</option>
          ${notionSourceOptions.map((source) => `
            <option value="${escapeHtml(source.dataSourceId)}" ${notionDatabaseValue === source.dataSourceId ? 'selected' : ''}>
              ${escapeHtml(source.title)}
            </option>
          `).join('')}
        </select>
      </div>
    `
    : '';

  container.innerHTML = `
    <div class="page-header">
      <h2>Settings</h2>
    </div>

    <div class="card" style="margin-bottom:20px">
      <div class="card-header"><span class="card-title">🎯 Campaign Settings</span></div>
      <div class="form-group">
        <label class="form-label">Campaign Name</label>
        <input type="text" class="form-input" id="set-name" value="${settings.campaign_name || ''}">
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Target Clients</label>
          <input type="number" class="form-input" id="set-target" value="${settings.target_clients || 5}">
        </div>
        <div class="form-group">
          <label class="form-label">Campaign Days</label>
          <input type="number" class="form-input" id="set-days" value="${settings.campaign_days || 10}">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Start Date</label>
        <input type="date" class="form-input" id="set-start" value="${settings.start_date || ''}">
      </div>
      <button class="btn btn-primary" onclick="saveSettings()">Save Settings</button>
    </div>

    <div class="card" style="margin-bottom:20px">
      <div class="card-header"><span class="card-title">🔗 Integrations</span></div>

      ${canManageIntegrations ? `
      <div class="integration-panel">
        <div class="settings-row">
          <div>
            <div class="settings-label">Google Calendar</div>
            <div class="settings-desc">Sync tasks as calendar events with reminders</div>
          </div>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:flex-end">
            <div class="connection-status">
              <div class="status-dot ${googleStatusClass}"></div>
              ${googleStatusLabel}
            </div>
            ${calStatus.connected ? `
              <button class="btn btn-sm btn-secondary" onclick="syncGoogleCalendar()">Sync Tasks</button>
              <button class="btn btn-sm btn-danger" onclick="disconnectGoogle()">Disconnect</button>
            ` : `
              <button class="btn btn-sm btn-primary" onclick="connectGoogleCalendar()">Connect</button>
            `}
          </div>
        </div>
        ${!calStatus.hasCredentials ? `
          <div class="integration-note">
            Add your Google OAuth client details in a local <code>credentials.json</code> file first, then click <strong>Connect</strong>.
            Use the callback URL <code>${calStatus.expectedRedirectUri || absoluteUrl('/api/calendar/callback')}</code> while running the app locally.
          </div>
        ` : ''}
      </div>

      <div class="integration-panel">
        <div class="settings-row">
          <div>
            <div class="settings-label">Notion</div>
            <div class="settings-desc">Connect once with Notion, then sync tasks into a shared database that appears in Notion Calendar.</div>
          </div>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:flex-end">
            <div class="connection-status">
              <div class="status-dot ${notionStatusClass}"></div>
              ${notionStatusLabel}
            </div>
            ${notionStatus.connected ? `
              <button class="btn btn-sm btn-secondary" onclick="syncNotionTasks()">Sync Tasks</button>
              <button class="btn btn-sm btn-danger" onclick="disconnectNotion()">Disconnect</button>
            ` : notionStatus.authorized ? `
              <button class="btn btn-sm btn-secondary" onclick="loadNotionSources()">Find databases</button>
              <button class="btn btn-sm btn-danger" onclick="disconnectNotion()">Disconnect</button>
            ` : `
              <button class="btn btn-sm btn-primary" onclick="connectNotionOAuth()">Connect with Notion</button>
            `}
          </div>
        </div>
        <div class="integration-note">
          ${notionStatus.connected
            ? 'Your Notion workspace is connected. Sync tasks whenever you want.'
            : notionStatus.authorized
              ? 'Your Notion workspace is connected. If tasks are not already linked, pick the shared database below once.'
              : notionStatus.hasOAuthConfig
                ? 'Click Connect with Notion and approve access in Notion.'
                : 'Click Connect with Notion. It will open Notion in your browser. If this app is not configured yet, Notion will show the web setup page first.'}
        </div>
        ${notionStatus.workspaceName ? `
          <div class="integration-subtle">Authorized workspace: ${escapeHtml(notionStatus.workspaceName)}</div>
        ` : ''}
        ${showNotionSelector ? `
          <div class="form-group">
            <label class="form-label">Find a shared Notion database</label>
            <div class="integration-actions-row">
              <input type="text" class="form-input" id="notion-search" value="${escapeHtml(notionSourceQuery)}" placeholder="Optional search term">
              <button class="btn btn-sm btn-secondary" onclick="loadNotionSources()" ${notionSourceLookupInFlight || !notionStatus.authorized ? 'disabled' : ''}>
                ${notionSourceLookupInFlight ? 'Searching...' : 'Find databases'}
              </button>
            </div>
          </div>
          ${notionSourceOptionsMarkup}
          <div class="form-group">
            <label class="form-label">Database or Data Source URL / ID</label>
            <input type="text" class="form-input" id="notion-database" value="${escapeHtml(notionDatabaseValue)}" placeholder="https://www.notion.so/... or 32-character id">
          </div>
          <div class="integration-actions-row">
            <button class="btn btn-sm btn-primary" onclick="saveNotionIntegration()" ${!notionStatus.authorized && !notionDraftToken ? 'disabled' : ''}>
              Save Target Database
            </button>
          </div>
        ` : ''}
        <details class="integration-advanced">
          <summary>Advanced setup</summary>
          <div class="form-group" style="margin-top:12px">
            <label class="form-label">Notion Public Integration Client ID</label>
            <input type="text" class="form-input" id="notion-client-id" value="${escapeHtml(notionClientIdValue)}" placeholder="${notionStatus.hasOAuthConfig ? 'Saved locally. Paste a new one only to replace it.' : 'Your public integration client id'}">
          </div>
          <div class="form-group">
            <label class="form-label">Notion Public Integration Client Secret</label>
            <div class="integration-actions-row">
              <input type="password" class="form-input" id="notion-client-secret" value="${escapeHtml(notionClientSecretValue)}" placeholder="${notionStatus.hasOAuthConfig ? 'Saved locally. Paste a new one only to replace it.' : 'Your public integration client secret'}">
              <button class="btn btn-sm btn-secondary" onclick="saveNotionOAuthConfig()">
                Save OAuth Setup
              </button>
            </div>
          </div>
          <div class="integration-note">
            In your Notion developer dashboard, create a <strong>Public</strong> integration and add this redirect URI:
            <code>${notionStatus.oauthRedirectUri || absoluteUrl('/api/notion/oauth/callback')}</code>
          </div>
          <div class="form-group" style="margin-top:12px">
            <label class="form-label">Internal integration token</label>
            <input type="password" class="form-input" id="notion-token" value="${escapeHtml(notionDraftToken)}" placeholder="${notionStatus.hasToken ? 'Stored locally. Paste a new token only to replace it.' : 'secret_...'}">
          </div>
        </details>
        ${notionStatus.lastSyncedAt ? `
          <div class="integration-subtle">Last synced: ${formatIntegrationTimestamp(notionStatus.lastSyncedAt)}</div>
        ` : ''}
      </div>
      ` : `
      <div class="integration-panel">
        <div class="settings-row">
          <div>
            <div class="settings-label">Workspace Integrations</div>
            <div class="settings-desc">Google Calendar and Notion are currently managed only by the app owner.</div>
          </div>
          <div class="connection-status">
            <div class="status-dot pending"></div>
            Owner-only
          </div>
        </div>
        <div class="integration-note">
          Your personal tasks, clients, reminders, and productivity data remain private to your account. Shared integrations will be expanded to per-user connections next.
        </div>
      </div>
      `}

      <div class="integration-panel">
        <div class="settings-row">
          <div>
            <div class="settings-label">Apple Reminders</div>
            <div class="settings-desc">Create reminders in Apple Reminders app (macOS)</div>
          </div>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:flex-end">
            <div class="connection-status">
              <div class="status-dot ${settings.apple_reminders_connected ? 'connected' : 'disconnected'}"></div>
              ${settings.apple_reminders_connected ? 'Connected' : 'Not connected'}
            </div>
            <button class="btn btn-sm btn-primary" onclick="syncAppleReminders()">
              ${settings.apple_reminders_connected ? 'Sync Now' : 'Connect & Sync'}
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header"><span class="card-title">ℹ️ About</span></div>
      <p style="color:var(--text-secondary);font-size:14px;line-height:1.6">
        Effect3 AI Task Tracker — Built to help you close <strong style="color:var(--orange)">${settings.target_clients} clients in ${settings.campaign_days} days</strong>.<br>
        Install as a PWA on your phone by visiting this URL in Safari/Chrome and tapping <strong>"Add to Home Screen"</strong>.<br><br>
        <a href="https://theeffect3.com" target="_blank" style="color:var(--orange)">theeffect3.com</a>
      </p>
    </div>
  `;
}

async function saveSettings() {
  try {
    await API.updateSettings({
      campaign_name: document.getElementById('set-name').value,
      target_clients: parseInt(document.getElementById('set-target').value),
      campaign_days: parseInt(document.getElementById('set-days').value),
      start_date: document.getElementById('set-start').value
    });
    showToast('Settings saved!', 'success');
    loadDashboard();
  } catch (err) {
    showToast('Failed to save settings', 'error');
  }
}

async function connectGoogleCalendar() {
  try {
    const result = await API.startCalendarAuth();
    if (result.authUrl) {
      window.open(result.authUrl, '_blank');
      showToast('Complete auth in the opened tab', 'warning');
    } else if (result.error) {
      showToast(result.error, 'error');
    }
  } catch (err) {
    showToast('Google Calendar setup needed. See settings instructions.', 'warning');
  }
}

async function syncGoogleCalendar() {
  try {
    showToast('Syncing...', 'warning');
    const result = await API.syncCalendar();
    showToast(`Synced ${result.synced} tasks to Google Calendar!`, 'success');
    loadSettings();
  } catch (err) {
    showToast('Sync failed', 'error');
  }
}

async function disconnectGoogle() {
  if (!confirm('Disconnect Google Calendar?')) return;
  try {
    await API.disconnectCalendar();
    showToast('Google Calendar disconnected', 'success');
    loadSettings();
  } catch (err) {
    showToast('Failed to disconnect', 'error');
  }
}

async function syncAppleReminders() {
  try {
    showToast('Syncing with Apple Reminders...', 'warning');
    const result = await API.syncAppleReminders();
    if (result.success) {
      showToast(`Synced ${result.synced} tasks to Apple Reminders!`, 'success');
      loadSettings();
    } else {
      showToast(result.error || 'Sync failed', 'error');
    }
  } catch (err) {
    showToast('Apple Reminders sync failed', 'error');
  }
}

async function saveNotionIntegration() {
  const token = document.getElementById('notion-token')?.value.trim();
  const databaseId = document.getElementById('notion-database')?.value.trim();
  notionDraftToken = token;
  notionDraftDatabaseId = databaseId;

  if (!databaseId) {
    showToast('Add your Notion database or data source URL/ID', 'warning');
    return;
  }

  try {
    const result = await API.configureNotion({ token, databaseId });
    showToast(result.connected ? 'Notion connected!' : 'Notion saved', 'success');
    loadSettings();
  } catch (err) {
    showToast(err.message || 'Failed to connect Notion', 'error');
  }
}

async function saveNotionOAuthConfig() {
  const clientId = document.getElementById('notion-client-id')?.value.trim();
  const clientSecret = document.getElementById('notion-client-secret')?.value.trim();

  notionDraftClientId = clientId;
  notionDraftClientSecret = clientSecret;

  if (!clientId || !clientSecret) {
    showToast('Add your Notion public integration client ID and secret', 'warning');
    return;
  }

  try {
    await API.configureNotionOAuth({ clientId, clientSecret });
    showToast('Notion OAuth setup saved', 'success');
    loadSettings();
  } catch (err) {
    showToast(err.message || 'Failed to save Notion OAuth setup', 'error');
  }
}

async function connectNotionOAuth() {
  const clientId = document.getElementById('notion-client-id')?.value.trim();
  const clientSecret = document.getElementById('notion-client-secret')?.value.trim();
  notionDraftClientId = clientId;
  notionDraftClientSecret = clientSecret;

  try {
    if (clientId && clientSecret) {
      await API.configureNotionOAuth({ clientId, clientSecret });
    }
    window.location.assign(withBasePath('/api/notion/oauth/start'));
  } catch (err) {
    showToast(err.message || 'Failed to open the Notion web flow', 'error');
  }
}

async function loadNotionSources() {
  const token = document.getElementById('notion-token')?.value.trim() || notionDraftToken;
  const databaseId = document.getElementById('notion-database')?.value.trim() || notionDraftDatabaseId;
  const query = document.getElementById('notion-search')?.value.trim() || '';

  notionDraftToken = token;
  notionDraftDatabaseId = databaseId;
  notionSourceQuery = query;
  notionSourceLookupInFlight = true;
  if (currentPage === 'settings') loadSettings();

  try {
    const result = await API.searchNotionSources({ token, query });
    notionSourceOptions = result.results || [];
    showToast(
      notionSourceOptions.length
        ? `Found ${notionSourceOptions.length} shared Notion database${notionSourceOptions.length === 1 ? '' : 's'}`
        : 'No shared Notion databases found. Share the database with your integration first.',
      notionSourceOptions.length ? 'success' : 'warning'
    );
  } catch (err) {
    notionSourceOptions = [];
    showToast(err.message || 'Failed to fetch Notion databases', 'error');
  } finally {
    notionSourceLookupInFlight = false;
    if (currentPage === 'settings') loadSettings();
  }
}

function selectNotionSource(value) {
  const selected = notionSourceOptions.find((source) => source.dataSourceId === value || source.id === value);
  notionDraftDatabaseId = selected ? selected.dataSourceId : value;
  const input = document.getElementById('notion-database');
  if (input) input.value = notionDraftDatabaseId;
}

async function syncNotionTasks() {
  try {
    showToast('Syncing tasks to Notion...', 'warning');
    const result = await API.syncNotion();
    const summary = `Created ${result.created}, updated ${result.updated}${result.failed ? `, failed ${result.failed}` : ''}`;
    showToast(`Notion sync complete. ${summary}.`, result.failed ? 'warning' : 'success');
    loadSettings();
  } catch (err) {
    showToast(err.message || 'Notion sync failed', 'error');
  }
}

async function disconnectNotion() {
  if (!confirm('Disconnect Notion and clear stored task page links?')) return;

  try {
    await API.disconnectNotion();
    showToast('Notion disconnected', 'success');
    loadSettings();
  } catch (err) {
    showToast('Failed to disconnect Notion', 'error');
  }
}

// ============================================
// TASK MODAL
// ============================================
function openTaskModal(task = null) {
  const isEdit = !!task;
  const modal = document.getElementById('modal-overlay');
  document.getElementById('modal-content').innerHTML = `
    <div class="modal-header">
      <h3>${isEdit ? 'Edit Task' : 'New Task'}</h3>
      <button class="modal-close" onclick="closeModal()">✕</button>
    </div>
    <div class="modal-body">
      <div class="form-group">
        <label class="form-label">Task Title *</label>
        <input type="text" class="form-input" id="task-title" value="${task?.title || ''}" placeholder="e.g., Send 10 LinkedIn DMs">
      </div>
      <div class="form-group">
        <label class="form-label">Description</label>
        <textarea class="form-textarea" id="task-desc" placeholder="Details...">${task?.description || ''}</textarea>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Category *</label>
          <select class="form-select" id="task-category">
            <option value="content" ${task?.category === 'content' ? 'selected' : ''}>📝 Content</option>
            <option value="linkedin" ${task?.category === 'linkedin' ? 'selected' : ''}>💼 LinkedIn</option>
            <option value="reddit" ${task?.category === 'reddit' ? 'selected' : ''}>🔴 Reddit</option>
            <option value="instagram" ${task?.category === 'instagram' ? 'selected' : ''}>📸 Instagram</option>
            <option value="facebook" ${task?.category === 'facebook' ? 'selected' : ''}>👥 Facebook</option>
            <option value="leadgen" ${task?.category === 'leadgen' ? 'selected' : ''}>🎯 Lead Gen</option>
            <option value="other" ${task?.category === 'other' ? 'selected' : ''}>📌 Other</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Priority</label>
          <select class="form-select" id="task-priority">
            <option value="1" ${task?.priority === 1 ? 'selected' : ''}>Low</option>
            <option value="2" ${task?.priority === 2 ? 'selected' : ''}>Medium</option>
            <option value="3" ${task?.priority === 3 || !task ? 'selected' : ''}>High</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Due Date</label>
          <input type="date" class="form-input" id="task-date" value="${task?.due_date || new Date().toISOString().split('T')[0]}">
        </div>
        <div class="form-group">
          <label class="form-label">Due Time</label>
          <input type="time" class="form-input" id="task-time" value="${task?.due_time || ''}">
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Estimated Minutes</label>
          <input type="number" class="form-input" id="task-est" value="${task?.estimated_minutes || 30}" min="5" step="5">
        </div>
        <div class="form-group">
          <label class="form-label">Interest Level</label>
          <div class="interest-slider">
            <input type="range" min="1" max="10" value="${task?.interest_level || 5}" id="task-interest" oninput="document.getElementById('interest-display').textContent = this.value">
            <span class="interest-value" id="interest-display">${task?.interest_level || 5}</span>
          </div>
        </div>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="${isEdit ? `saveEditTask(${task.id})` : 'saveNewTask()'}">${isEdit ? 'Save' : 'Create Task'}</button>
    </div>
  `;
  modal.classList.add('active');
}

async function openEditTaskModal(id) {
  try {
    const task = await API.getTask(id);
    openTaskModal(task);
  } catch (err) {
    showToast('Failed to load task', 'error');
  }
}

async function saveNewTask() {
  const data = getTaskFormData();
  if (!data.title) { showToast('Title is required', 'warning'); return; }
  try {
    await API.createTask(data);
    showToast('Task created!', 'success');
    closeModal();
    loadPage(currentPage);
  } catch (err) {
    showToast('Failed to create task', 'error');
  }
}

async function saveEditTask(id) {
  const data = getTaskFormData();
  try {
    await API.updateTask(id, data);
    showToast('Task updated!', 'success');
    closeModal();
    loadPage(currentPage);
  } catch (err) {
    showToast('Failed to update task', 'error');
  }
}

function getTaskFormData() {
  return {
    title: document.getElementById('task-title').value.trim(),
    description: document.getElementById('task-desc').value.trim(),
    category: document.getElementById('task-category').value,
    priority: parseInt(document.getElementById('task-priority').value),
    due_date: document.getElementById('task-date').value,
    due_time: document.getElementById('task-time').value,
    estimated_minutes: parseInt(document.getElementById('task-est').value),
    interest_level: parseInt(document.getElementById('task-interest').value)
  };
}

async function toggleTask(id, newStatus) {
  try {
    await API.updateTask(id, { status: newStatus });
    if (newStatus === 'completed') {
      showToast('✅ Task completed!', 'success');
    }
    loadPage(currentPage);
  } catch (err) {
    showToast('Failed to update task', 'error');
  }
}

async function deleteTask(id) {
  if (!confirm('Delete this task?')) return;
  try {
    await API.deleteTask(id);
    showToast('Task deleted', 'success');
    loadPage(currentPage);
  } catch (err) {
    showToast('Failed to delete task', 'error');
  }
}

// ============================================
// CLIENT MODAL
// ============================================
function openClientModal(client = null) {
  const isEdit = !!client;
  const modal = document.getElementById('modal-overlay');
  document.getElementById('modal-content').innerHTML = `
    <div class="modal-header">
      <h3>${isEdit ? 'Edit Client' : 'Add Client'}</h3>
      <button class="modal-close" onclick="closeModal()">✕</button>
    </div>
    <div class="modal-body">
      <div class="form-group">
        <label class="form-label">Client Name *</label>
        <input type="text" class="form-input" id="client-name" value="${client?.client_name || ''}" placeholder="John Doe">
      </div>
      <div class="form-group">
        <label class="form-label">Company</label>
        <input type="text" class="form-input" id="client-company" value="${client?.company || ''}" placeholder="Acme Corp">
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Source</label>
          <select class="form-select" id="client-source">
            <option value="linkedin" ${client?.source === 'linkedin' ? 'selected' : ''}>LinkedIn</option>
            <option value="reddit" ${client?.source === 'reddit' ? 'selected' : ''}>Reddit</option>
            <option value="instagram" ${client?.source === 'instagram' ? 'selected' : ''}>Instagram</option>
            <option value="facebook" ${client?.source === 'facebook' ? 'selected' : ''}>Facebook</option>
            <option value="inbound" ${client?.source === 'inbound' ? 'selected' : ''}>Inbound</option>
            <option value="referral" ${client?.source === 'referral' ? 'selected' : ''}>Referral</option>
            <option value="other" ${client?.source === 'other' ? 'selected' : ''}>Other</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Status</label>
          <select class="form-select" id="client-status">
            <option value="prospect" ${client?.status === 'prospect' ? 'selected' : ''}>Prospect</option>
            <option value="contacted" ${client?.status === 'contacted' ? 'selected' : ''}>Contacted</option>
            <option value="meeting" ${client?.status === 'meeting' ? 'selected' : ''}>Meeting</option>
            <option value="proposal" ${client?.status === 'proposal' ? 'selected' : ''}>Proposal</option>
            <option value="negotiation" ${client?.status === 'negotiation' ? 'selected' : ''}>Negotiation</option>
            <option value="closed" ${client?.status === 'closed' ? 'selected' : ''}>Closed ✅</option>
            <option value="lost" ${client?.status === 'lost' ? 'selected' : ''}>Lost</option>
          </select>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Deal Value ($)</label>
        <input type="number" class="form-input" id="client-value" value="${client?.value || ''}" placeholder="0">
      </div>
      <div class="form-group">
        <label class="form-label">Notes</label>
        <textarea class="form-textarea" id="client-notes" placeholder="Notes about this client...">${client?.notes || ''}</textarea>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="${isEdit ? `saveEditClient(${client.id})` : 'saveNewClient()'}">${isEdit ? 'Save' : 'Add Client'}</button>
    </div>
  `;
  modal.classList.add('active');
}

async function openEditClientModal(id) {
  try {
    const clients = await API.getGoals();
    const client = clients.find(c => c.id === id);
    if (client) openClientModal(client);
  } catch (err) {
    showToast('Failed to load client', 'error');
  }
}

async function saveNewClient() {
  const data = getClientFormData();
  if (!data.client_name) { showToast('Client name required', 'warning'); return; }
  try {
    await API.createGoal(data);
    showToast('Client added!', 'success');
    closeModal();
    loadPage(currentPage);
  } catch (err) {
    showToast('Failed to add client', 'error');
  }
}

async function saveEditClient(id) {
  const data = getClientFormData();
  try {
    await API.updateGoal(id, data);
    showToast('Client updated!', 'success');
    closeModal();
    loadPage(currentPage);
  } catch (err) {
    showToast('Failed to update client', 'error');
  }
}

function getClientFormData() {
  return {
    client_name: document.getElementById('client-name').value.trim(),
    company: document.getElementById('client-company').value.trim(),
    source: document.getElementById('client-source').value,
    status: document.getElementById('client-status').value,
    value: parseFloat(document.getElementById('client-value').value) || 0,
    notes: document.getElementById('client-notes').value.trim()
  };
}

async function deleteClient(id) {
  if (!confirm('Delete this client?')) return;
  try {
    await API.deleteGoal(id);
    showToast('Client removed', 'success');
    loadPage(currentPage);
  } catch (err) {
    showToast('Failed to delete client', 'error');
  }
}

// ============================================
// UTILITIES
// ============================================
function closeModal() {
  document.getElementById('modal-overlay').classList.remove('active');
}

function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span>${type === 'success' ? '✅' : type === 'error' ? '❌' : '⚠️'}</span> ${message}`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// ---- Reminder Checker (every 60s) ----
function startReminderChecker() {
  setInterval(async () => {
    try {
      const pending = await API.checkReminders();
      for (const r of pending) {
        showNotification('Effect3 Task Reminder', r.message || r.task_title || 'Time to work!');
        showToast(r.message || r.task_title || 'Reminder!', 'warning');
      }
    } catch (e) { /* silent */ }
  }, 60000);
}

// ---- Productivity Tracker (every 30 seconds for accuracy) ----
function startProductivityTracker() {
  if (productivityInterval) clearInterval(productivityInterval);
  trackingActive = true;
  trackingLastError = '';

  // Capture immediately so the next interval can attribute real elapsed time.
  captureAndTrackActiveWindow();

  productivityInterval = setInterval(() => {
    if (document.hidden) {
      updateLiveTrackingIndicator();
      return;
    }

    captureAndTrackActiveWindow();
  }, PRODUCTIVITY_POLL_MS);
}

async function captureAndTrackActiveWindow({ manual = false, notify = false } = {}) {
  try {
    const data = await API.getActiveWindow();
    if (data?.error || !data?.app_name) {
      trackingLastError = data?.error || 'Active window not available';
      updateLiveTrackingIndicator();
      if (notify) showToast(trackingLastError, 'warning');
      return null;
    }

    trackingActive = true;
    trackingLastError = '';

    const now = Date.now();
    const flushedSample = await flushPendingProductivitySample({ now });

    productivityLastSample = {
      app_name: data.app_name,
      window_title: data.window_title || '',
      url: data.url || '',
      category: data.category || 'neutral',
      tracked_at: data.tracked_at || new Date(now).toISOString()
    };
    productivityLastSampledAt = now;
    lastTrackedApp = getTrackedActivityLabel();

    if (flushedSample) {
      productivityLastLoggedAt = now;
      productivitySamplesToday += 1;
    }

    updateLiveTrackingIndicator();

    if (notify) {
      const host = getHostnameFromUrl(productivityLastSample.url);
      const detectedLabel = host
        ? `${productivityLastSample.app_name} — ${host}`
        : productivityLastSample.app_name;
      const savedText = flushedSample
        ? `Saved ${flushedSample.duration_seconds}s for ${flushedSample.app_name}. `
        : '';
      showToast(`${savedText}Detected: ${detectedLabel} (${productivityLastSample.category})`, 'success');
    }

    if (currentPage === 'productivity' && flushedSample) {
      loadProductivity();
    }

    return productivityLastSample;
  } catch (e) {
    trackingLastError = 'Tracker could not reach the local server';
    updateLiveTrackingIndicator();
    if (notify) showToast('Tracking not available', 'warning');
    return null;
  }
}

async function flushPendingProductivitySample({ now = Date.now(), keepSample = false } = {}) {
  if (!productivityLastSample || !productivityLastSampledAt) return null;

  const elapsedSeconds = Math.round((now - productivityLastSampledAt) / 1000);
  if (elapsedSeconds < PRODUCTIVITY_MIN_LOG_SECONDS) return null;

  const durationSeconds = Math.min(elapsedSeconds, PRODUCTIVITY_MAX_LOG_SECONDS);
  const payload = {
    app_name: productivityLastSample.app_name,
    window_title: productivityLastSample.window_title || '',
    url: productivityLastSample.url || '',
    category: productivityLastSample.category || 'neutral',
    duration_seconds: durationSeconds
  };

  await API.logProductivity(payload);

  if (!keepSample) {
    productivityLastSample = null;
    productivityLastSampledAt = 0;
  }

  return payload;
}

async function pauseProductivityTracking() {
  if (!trackingActive) return;

  try {
    const flushedSample = await flushPendingProductivitySample({ now: Date.now() });
    if (flushedSample) {
      productivityLastLoggedAt = Date.now();
      productivitySamplesToday += 1;
    }
  } catch (err) {
    // Ignore pause flush failures and keep the tracker usable.
  } finally {
    productivityLastSample = null;
    productivityLastSampledAt = 0;
    updateLiveTrackingIndicator();
  }
}

function flushPendingProductivitySampleWithBeacon() {
  if (!productivityLastSample || !productivityLastSampledAt) return;

  const elapsedSeconds = Math.round((Date.now() - productivityLastSampledAt) / 1000);
  if (elapsedSeconds < PRODUCTIVITY_MIN_LOG_SECONDS) return;

  API.logProductivityBeacon({
    app_name: productivityLastSample.app_name,
    window_title: productivityLastSample.window_title || '',
    url: productivityLastSample.url || '',
    category: productivityLastSample.category || 'neutral',
    duration_seconds: Math.min(elapsedSeconds, PRODUCTIVITY_MAX_LOG_SECONDS)
  });

  productivityLastSample = null;
  productivityLastSampledAt = 0;
}

// Close modal on overlay click
document.addEventListener('click', (e) => {
  if (e.target.classList.contains('modal-overlay')) closeModal();
});

// Keyboard shortcut
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
  if ((e.metaKey || e.ctrlKey) && e.key === 'n') {
    e.preventDefault();
    openTaskModal();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    pauseProductivityTracking();
  } else if (trackingActive) {
    captureAndTrackActiveWindow();
  }
});

window.addEventListener('pagehide', flushPendingProductivitySampleWithBeacon);
