// ============================================
// Effect3 Task Tracker - Main App
// ============================================

let currentPage = 'home';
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
let currentSession = null;
let currentUser = null;
let currentWorkspace = null;
let availableWorkspaces = [];
let currentPermissions = {};
let authBootstrapped = false;
let googleAuthClientId = '';
let googleAuthReady = false;
let onboardingState = {
  mode: 'personal',
  companyName: '',
  employeeCountRange: '6-20',
  teamName: ''
};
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
    if (session.authenticated && session.user) {
      await bootstrapAuthenticatedApp(session);
    } else {
      renderAuthScreen();
    }
  } catch (err) {
    renderAuthScreen();
  }
}

function applySessionState(session) {
  currentSession = session || null;
  googleAuthClientId = session?.googleClientId || '';
  googleAuthReady = Boolean(session?.googleSigninReady);
  currentUser = session?.user || null;
  currentWorkspace = session?.activeWorkspace || null;
  availableWorkspaces = Array.isArray(session?.workspaces) ? session.workspaces : [];

  if (!onboardingState.companyName) {
    onboardingState.companyName = currentWorkspace?.name?.replace(/\s+Workspace$/i, '') || currentUser?.name || '';
  }
}

async function hydrateWorkspaceContext() {
  if (!currentUser) return;

  try {
    const workspacePayload = await API.getWorkspaces();
    currentWorkspace = workspacePayload.activeWorkspace || currentWorkspace;
    availableWorkspaces = Array.isArray(workspacePayload.workspaces)
      ? workspacePayload.workspaces
      : availableWorkspaces;
    currentPermissions = workspacePayload.permissions || {};
  } catch (err) {
    currentPermissions = {};
  }
}

async function bootstrapAuthenticatedApp(sessionLike = null) {
  const session = sessionLike?.authenticated ? sessionLike : await API.getSession();
  applySessionState(session);
  await hydrateWorkspaceContext();

  if (!authBootstrapped) {
    authBootstrapped = true;
    requestNotificationPermission();
    setupNavigation();
    startReminderChecker();
  }

  handlePostAuthUrlParams();

  if (!currentSession?.onboardingCompleted) {
    if (productivityInterval) {
      clearInterval(productivityInterval);
      productivityInterval = null;
    }
    showOnboardingScreen();
    renderOnboardingScreen();
    return;
  }

  if (!productivityInterval) {
    startProductivityTracker();
  }

  showAuthenticatedLayout();
  renderCurrentUser();
  loadPage(currentPage || 'home');
}

function showAuthenticatedLayout() {
  document.getElementById('auth-screen')?.classList.remove('active');
  document.getElementById('onboarding-screen')?.classList.remove('active');
  const appContainer = document.querySelector('.app-container');
  if (appContainer) appContainer.style.display = 'flex';
}

function hideAuthenticatedLayout() {
  const appContainer = document.querySelector('.app-container');
  if (appContainer) appContainer.style.display = 'none';
  document.getElementById('onboarding-screen')?.classList.remove('active');
  document.getElementById('auth-screen')?.classList.add('active');
}

function showOnboardingScreen() {
  document.getElementById('auth-screen')?.classList.remove('active');
  const appContainer = document.querySelector('.app-container');
  if (appContainer) appContainer.style.display = 'none';
  document.getElementById('onboarding-screen')?.classList.add('active');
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

  const glanceEl = document.getElementById('sidebar-workspace-glance');
  if (!glanceEl) return;

  const workspaceTypeLabel = currentWorkspace?.type === 'team' ? 'Team workspace' : 'Personal workspace';
  const roleLabel = currentWorkspace?.role ? String(currentWorkspace.role).replace('_', ' ') : 'member';
  const options = availableWorkspaces.map((workspace) => `
    <option value="${workspace.id}" ${workspace.id === currentWorkspace?.id ? 'selected' : ''}>
      ${escapeHtml(workspace.name)} · ${escapeHtml(workspace.type)}
    </option>
  `).join('');

  glanceEl.innerHTML = `
    <div class="workspace-glance-card">
      <div class="workspace-glance-header">
        <span class="workspace-eyebrow">Active workspace</span>
        <span class="workspace-role-badge">${escapeHtml(roleLabel)}</span>
      </div>
      <div class="workspace-glance-name">${escapeHtml(currentWorkspace?.name || 'Workspace')}</div>
      <div class="workspace-glance-meta">
        <span class="workspace-type-pill">${escapeHtml(workspaceTypeLabel)}</span>
        <span>${availableWorkspaces.length} space${availableWorkspaces.length === 1 ? '' : 's'}</span>
      </div>
      ${availableWorkspaces.length > 1 ? `
        <div class="workspace-switcher">
          <select class="form-select" onchange="switchWorkspace(this.value)">
            ${options}
          </select>
        </div>
      ` : ''}
    </div>
  `;
}

let authMode = 'login';

function renderAuthScreen() {
  document.getElementById('onboarding-screen')?.classList.remove('active');
  hideAuthenticatedLayout();
  const authScreen = document.getElementById('auth-screen');
  if (!authScreen) return;

  authScreen.innerHTML = `
    <div class="auth-card">
      <div class="auth-brand">
        <img src="${assetUrl('/images/effect3-logo.png')}" alt="Effect3" class="auth-logo">
        <div>
          <div class="auth-title">Task Tracker</div>
          <div class="auth-subtitle">Sign in to your premium Effect3 workspace for tasks, reminders, productivity, meetings, and collaborative delivery.</div>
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
    await (authMode === 'signup'
      ? await API.signup({ name, email, password })
      : await API.login({ email, password }));

    showToast(authMode === 'signup' ? 'Account created!' : 'Signed in!', 'success');
    const session = await API.getSession();
    await bootstrapAuthenticatedApp(session);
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
    await API.loginWithGoogle({ credential: response.credential });
    showToast('Signed in with Google!', 'success');
    const session = await API.getSession();
    await bootstrapAuthenticatedApp(session);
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
  currentSession = null;
  currentWorkspace = null;
  availableWorkspaces = [];
  currentPermissions = {};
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
  currentSession = null;
  currentWorkspace = null;
  availableWorkspaces = [];
  currentPermissions = {};
  if (productivityInterval) clearInterval(productivityInterval);
  productivityInterval = null;
  renderAuthScreen();
}

function syncOnboardingDraftFromForm() {
  onboardingState.companyName = document.getElementById('onboarding-company-name')?.value.trim() || onboardingState.companyName;
  onboardingState.teamName = document.getElementById('onboarding-team-name')?.value.trim() || onboardingState.teamName;
  onboardingState.employeeCountRange = document.getElementById('onboarding-employee-count')?.value || onboardingState.employeeCountRange;
}

function setOnboardingMode(mode) {
  syncOnboardingDraftFromForm();
  onboardingState.mode = mode;
  renderOnboardingScreen();
}

function renderOnboardingScreen() {
  const onboardingScreen = document.getElementById('onboarding-screen');
  if (!onboardingScreen || !currentUser) return;

  const isTeam = onboardingState.mode === 'team';
  const companyName = onboardingState.companyName || currentUser.name || '';
  const teamName = onboardingState.teamName || `${currentUser.name || 'My'} Core Team`;

  onboardingScreen.innerHTML = `
    <div class="onboarding-shell">
      <div class="onboarding-brand">
        <div class="onboarding-badge">Foundation setup</div>
        <h1>Build your workspace before the work starts.</h1>
        <p>We’ll keep this tight: choose how you’re using Effect3, name the workspace, and we’ll open the premium app shell around that decision.</p>
      </div>

      <div class="onboarding-panel">
        <div class="onboarding-progress">
          <span class="is-active">1. Name</span>
          <span class="is-active">2. Mode</span>
          <span class="is-active">${isTeam ? '3. Team setup' : '3. Personal space'}</span>
        </div>

        <div class="form-group">
          <label class="form-label">Company or brand name</label>
          <input
            type="text"
            class="form-input"
            id="onboarding-company-name"
            value="${escapeHtml(companyName)}"
            placeholder="Effect3"
          >
        </div>

        <div class="setup-mode-grid">
          <button class="setup-mode-card ${!isTeam ? 'active' : ''}" onclick="setOnboardingMode('personal')">
            <span class="setup-mode-eyebrow">For myself</span>
            <strong>Solo founder, freelancer, operator</strong>
            <p>Own workspace, private tasks, calendar, reminders, and productivity command center.</p>
          </button>
          <button class="setup-mode-card ${isTeam ? 'active' : ''}" onclick="setOnboardingMode('team')">
            <span class="setup-mode-eyebrow">For a team</span>
            <strong>Company workspace with hierarchy</strong>
            <p>Shared projects, employee task visibility, leadership dashboard, invites, and premium collaboration.</p>
          </button>
        </div>

        ${isTeam ? `
          <div class="onboarding-team-grid">
            <div class="form-group">
              <label class="form-label">Team workspace name</label>
              <input
                type="text"
                class="form-input"
                id="onboarding-team-name"
                value="${escapeHtml(teamName)}"
                placeholder="Effect3 Core"
              >
            </div>
            <div class="form-group">
              <label class="form-label">Employee count</label>
              <select class="form-select" id="onboarding-employee-count">
                ${['1-5', '6-20', '21-50', '51-200', '200+'].map((option) => `
                  <option value="${option}" ${option === onboardingState.employeeCountRange ? 'selected' : ''}>${option}</option>
                `).join('')}
              </select>
            </div>
          </div>
        ` : `
          <div class="onboarding-personal-confirmation">
            <div class="premium-note-card">
              <span class="premium-note-eyebrow">Personal workspace</span>
              <h3>${escapeHtml(companyName || currentUser.name || 'Your')} Workspace</h3>
              <p>Your dashboard stays personal-first. You can still create a team workspace later from the Workspace section when you’re ready to invite others.</p>
            </div>
          </div>
        `}

        <div class="onboarding-actions">
          <button class="btn btn-ghost" onclick="logoutUser()">Sign out</button>
          <button class="btn btn-primary" onclick="completeOnboardingFlow()">
            ${isTeam ? 'Create team workspace' : 'Enter my workspace'}
          </button>
        </div>
      </div>
    </div>
  `;
}

async function completeOnboardingFlow() {
  syncOnboardingDraftFromForm();

  if (!onboardingState.companyName) {
    showToast('Add your company or brand name first', 'warning');
    return;
  }

  if (onboardingState.mode === 'team' && !onboardingState.teamName) {
    showToast('Add a team workspace name', 'warning');
    return;
  }

  const payload = onboardingState.mode === 'team'
    ? {
        mode: 'team',
        companyName: onboardingState.companyName,
        employeeCountRange: onboardingState.employeeCountRange,
        teamName: onboardingState.teamName
      }
    : {
        mode: 'personal',
        companyName: onboardingState.companyName
      };

  try {
    await API.completeOnboarding(payload);
    const session = await API.getSession();
    showToast('Workspace ready', 'success');
    await bootstrapAuthenticatedApp(session);
  } catch (err) {
    showToast(err.message || 'Failed to complete onboarding', 'error');
  }
}

async function switchWorkspace(workspaceId) {
  const targetId = Number.parseInt(workspaceId, 10);
  if (!targetId || targetId === currentWorkspace?.id) return;

  try {
    await API.switchWorkspace(targetId);
    const session = await API.getSession();
    showToast('Workspace switched', 'success');
    await bootstrapAuthenticatedApp(session);
  } catch (err) {
    showToast(err.message || 'Failed to switch workspace', 'error');
  }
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

  const normalizedPage = ({
    dashboard: 'home',
    tasks: 'my-tasks',
    settings: 'workspace'
  })[page] || page;

  currentPage = normalizedPage;
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.querySelector(`.nav-item[data-page="${normalizedPage}"]`)?.classList.add('active');
  document.querySelectorAll('.page-section').forEach(s => s.classList.remove('active'));
  document.getElementById(`page-${normalizedPage}`)?.classList.add('active');

  switch (normalizedPage) {
    case 'home': loadDashboard(); break;
    case 'my-tasks': loadTasks(); break;
    case 'projects': loadProjectsPage(); break;
    case 'calendar': loadCalendarPage(); break;
    case 'inbox': loadInboxPage(); break;
    case 'workspace': loadSettings(); break;
    case 'meeting-notes': loadMeetingNotesPage(); break;
    case 'clients': loadClients(); break;
    case 'productivity': loadProductivity(); break;
    default: loadDashboard(); break;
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
    const [dashboard, reminders, productivity] = await Promise.all([
      API.getDashboard(),
      API.getReminders().catch(() => []),
      API.getProductivityToday().catch(() => ({ stats: [], topApps: [] }))
    ]);
    dashboardData = dashboard;
    renderDashboard(dashboard, reminders, productivity);
  } catch (err) {
    showToast('Failed to load dashboard', 'error');
  }
}

function renderDashboard(data, reminders = [], productivity = { stats: [], topApps: [] }) {
  const container = document.getElementById('page-home');
  const { campaign, tasks, clients, categoryStats, todayTasks } = data;
  const productive = productivity.stats.find((entry) => entry.category === 'productive');
  const distraction = productivity.stats.find((entry) => entry.category === 'distraction');
  const focusMinutes = productive?.total_minutes || 0;
  const distractionMinutes = distraction?.total_minutes || 0;

  container.innerHTML = `
    <div class="page-header">
      <div>
        <div class="section-kicker">Personal-first command center</div>
        <h2>Home</h2>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" onclick="openTaskModal()">+ Add Task</button>
        <button class="btn btn-secondary" onclick="loadPage('clients')">Client Pipeline</button>
        <button class="btn btn-secondary" onclick="loadPage('productivity')">Focus Monitor</button>
      </div>
    </div>

    <div class="premium-hero">
      <div class="premium-hero-copy">
        <div class="premium-badge">${escapeHtml(currentWorkspace?.type === 'team' ? 'Team workspace live' : 'Personal workspace live')}</div>
        <h3>${getMotivation(campaign.daysLeft, clients.closed, campaign.targetClients)}</h3>
        <p>
          ${escapeHtml(currentWorkspace?.name || 'Workspace')} is your execution layer. My Tasks keeps personal work clean, while Projects, Calendar, Inbox, and Meeting Notes open as dedicated collaboration surfaces.
        </p>
        <div class="premium-hero-actions">
          <button class="btn btn-primary" onclick="loadPage('my-tasks')">Open My Tasks</button>
          <button class="btn btn-secondary" onclick="loadPage('projects')">Open Projects</button>
        </div>
      </div>
      <div class="premium-hero-stats">
        <div class="premium-metric">
          <span>Days left</span>
          <strong>${campaign.daysLeft}</strong>
        </div>
        <div class="premium-metric">
          <span>Closed clients</span>
          <strong>${clients.closed}/${campaign.targetClients}</strong>
        </div>
        <div class="premium-metric">
          <span>Focus minutes today</span>
          <strong>${focusMinutes}m</strong>
        </div>
        <div class="premium-metric">
          <span>Distraction minutes</span>
          <strong>${distractionMinutes}m</strong>
        </div>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">Execution Progress</div>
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

    <div class="signal-strip">
      <div class="signal-pill">
        <span class="signal-dot success"></span>
        <span>${todayTasks.filter((task) => task.status !== 'completed').length} tasks still moving today</span>
      </div>
      <div class="signal-pill">
        <span class="signal-dot warning"></span>
        <span>${reminders.length} live reminder${reminders.length === 1 ? '' : 's'} queued</span>
      </div>
      <div class="signal-pill">
        <span class="signal-dot ${currentWorkspace?.type === 'team' ? 'success' : 'pending'}"></span>
        <span>${escapeHtml(currentWorkspace?.type === 'team' ? 'Team collaboration rails enabled' : 'Personal focus shell active')}</span>
      </div>
    </div>

    <div class="grid-3 premium-grid">
      <div class="card">
        <div class="card-header">
          <span class="card-title">Today&apos;s execution lane</span>
          <span style="font-size:12px;color:var(--text-muted)">${todayTasks.filter(t => t.status === 'completed').length}/${todayTasks.length} done</span>
        </div>
        <div class="task-list" id="today-tasks">
          ${todayTasks.length === 0 ? '<div class="empty-state"><div class="icon">📝</div><p>No tasks for today. Add some!</p></div>' :
            todayTasks.map(task => renderTaskItem(task)).join('')}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <span class="card-title">Category mix</span>
        </div>
        <div class="category-stats">
          ${renderCategoryStats(categoryStats)}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <span class="card-title">Reminder horizon</span>
        </div>
        <div class="signal-stack">
          ${renderReminderPreview(reminders)}
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <span class="card-title">Leadership birdview</span>
        </div>
        <div class="premium-list">
          <div class="premium-list-row">
            <strong>My Tasks</strong>
            <span>${tasks.pending} active items still require execution.</span>
          </div>
          <div class="premium-list-row">
            <strong>Projects</strong>
            <span>Create a project hub next to unlock kanban, timeline, blockers, and announcements.</span>
          </div>
          <div class="premium-list-row">
            <strong>Inbox</strong>
            <span>Assignment notifications, reminders, and invite activity will consolidate here.</span>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <span class="card-title">Command center</span>
        </div>
        <div class="command-grid">
          <button class="command-card" onclick="openTaskModal()">
            <span>Create task</span>
            <strong>Start personal execution</strong>
          </button>
          <button class="command-card" onclick="openClientModal()">
            <span>Add client</span>
            <strong>Keep revenue pipeline moving</strong>
          </button>
          <button class="command-card" onclick="loadPage('calendar')">
            <span>Open calendar</span>
            <strong>See reminders, meetings, sync rails</strong>
          </button>
          <button class="command-card" onclick="loadPage('workspace')">
            <span>Workspace settings</span>
            <strong>Manage integrations and space controls</strong>
          </button>
        </div>
      </div>
    </div>
  `;

  // Update sidebar countdown
  const sidebarDays = document.getElementById('sidebar-days-left');
  if (sidebarDays) sidebarDays.textContent = campaign.daysLeft;
}

function renderReminderPreview(reminders = []) {
  if (!Array.isArray(reminders) || reminders.length === 0) {
    return `
      <div class="premium-note-card muted">
        <span class="premium-note-eyebrow">Quiet window</span>
        <h3>No reminder pressure right now</h3>
        <p>Upcoming due dates and event nudges will surface here automatically as the calendar layer grows.</p>
      </div>
    `;
  }

  return reminders.slice(0, 4).map((reminder) => `
    <div class="premium-list-row">
      <strong>${escapeHtml(reminder.task_title || reminder.message || 'Reminder')}</strong>
      <span>${escapeHtml(reminder.message || 'Deadline reminder scheduled')}</span>
    </div>
  `).join('');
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
  const container = document.getElementById('page-my-tasks');
  const categories = ['all', 'content', 'linkedin', 'reddit', 'instagram', 'facebook', 'leadgen', 'other'];
  const statuses = ['all', 'pending', 'in_progress', 'completed'];
  const personalTasks = tasks.filter((task) => !task.assigned_by_user_id);
  const assignedTasks = tasks.filter((task) => task.assigned_by_user_id);
  const lockedTasks = tasks.filter((task) => task.deadline_locked);

  container.innerHTML = `
    <div class="page-header">
      <div>
        <div class="section-kicker">Execution center</div>
        <h2>My Tasks</h2>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" onclick="openTaskModal()">+ Add Task</button>
      </div>
    </div>

    <div class="stats-grid compact">
      <div class="stat-card">
        <div class="stat-label">Visible tasks</div>
        <div class="stat-value">${tasks.length}</div>
        <div class="stat-sub">Across personal and assigned work</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Self-created</div>
        <div class="stat-value orange">${personalTasks.length}</div>
        <div class="stat-sub">Editable deadlines and reminders</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Assigned by others</div>
        <div class="stat-value">${assignedTasks.length}</div>
        <div class="stat-sub">Moves into project and leadership views</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Locked deadlines</div>
        <div class="stat-value ${lockedTasks.length ? 'warning' : ''}">${lockedTasks.length}</div>
        <div class="stat-sub">Protected by role hierarchy</div>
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
// PREMIUM SHELL PLACEHOLDERS
// ============================================
function renderPlaceholderStack(items = []) {
  return items.map((item) => `
    <div class="premium-list-row">
      <strong>${escapeHtml(item.title)}</strong>
      <span>${escapeHtml(item.description)}</span>
    </div>
  `).join('');
}

function loadProjectsPage() {
  const container = document.getElementById('page-projects');
  container.innerHTML = `
    <div class="page-header">
      <div>
        <div class="section-kicker">Collaboration hub</div>
        <h2>Projects</h2>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary" ${currentPermissions.canCreateProjects ? '' : 'disabled'}>+ Create Project</button>
      </div>
    </div>

    <div class="premium-hero slim">
      <div class="premium-hero-copy">
        <div class="premium-badge">Projects are your shared delivery room</div>
        <h3>Kanban, table, timeline, birdview, blockers, announcements, help requests, and project chat all converge here.</h3>
        <p>This shell is ready for the next track. The workspace layer already knows who can create projects and who can assign work.</p>
      </div>
    </div>

    <div class="grid-3 premium-grid">
      <div class="card">
        <div class="card-header"><span class="card-title">Board architecture</span></div>
        <div class="premium-list">
          ${renderPlaceholderStack([
            { title: 'Kanban lanes', description: 'Track task flow by status, blocker state, or owner.' },
            { title: 'Table and timeline', description: 'Switch view modes like Notion without losing task context.' },
            { title: 'Birdview dashboard', description: 'Leadership sees project health, completion risk, and bottlenecks.' }
          ])}
        </div>
      </div>
      <div class="card">
        <div class="card-header"><span class="card-title">Collaboration rails</span></div>
        <div class="premium-list">
          ${renderPlaceholderStack([
            { title: 'Announcements', description: 'Managers, leads, and bosses can push deadline or client feedback changes.' },
            { title: 'Help requests', description: 'Employees can raise visible requests for support from teammates.' },
            { title: 'Chat to task', description: 'Convert a discussion line directly into a project task.' }
          ])}
        </div>
      </div>
      <div class="card">
        <div class="card-header"><span class="card-title">Client-safe layer</span></div>
        <div class="premium-list">
          ${renderPlaceholderStack([
            { title: 'Read-only portal', description: 'Clients only see polished project progress and active contributors.' },
            { title: 'No internal noise', description: 'Internal chat, hidden tasks, and private employee notes stay private.' },
            { title: 'Premium presentation', description: 'Status, timeline, and milestones will render in a client-grade view.' }
          ])}
        </div>
      </div>
    </div>
  `;
}

async function loadCalendarPage() {
  const container = document.getElementById('page-calendar');
  const [settings, calStatus, notionStatus] = await Promise.all([
    API.getSettings().catch(() => ({})),
    API.getCalendarStatus().catch(() => ({ connected: false, hasCredentials: false })),
    API.getNotionStatus().catch(() => ({ connected: false, authorized: false }))
  ]);

  container.innerHTML = `
    <div class="page-header">
      <div>
        <div class="section-kicker">Time orchestration</div>
        <h2>Calendar</h2>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary">+ New event</button>
        <button class="btn btn-secondary" onclick="loadPage('workspace')">Manage sync</button>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header"><span class="card-title">Calendar fabric</span></div>
        <div class="premium-list">
          ${renderPlaceholderStack([
            { title: 'App-owned calendar', description: 'Personal events, deadlines, and workspace meetings live inside Effect3.' },
            { title: 'Default deadline reminders', description: 'Task due dates trigger reminders three days before by default.' },
            { title: 'Invite surfaces', description: 'Managers can add teammates to events and the app will notify them instantly.' }
          ])}
        </div>
      </div>
      <div class="card">
        <div class="card-header"><span class="card-title">Integration rails</span></div>
        <div class="premium-list">
          ${renderPlaceholderStack([
            { title: 'Google Calendar', description: calStatus.connected ? 'Connected on this workspace owner account.' : 'Not connected yet for this session.' },
            { title: 'Apple Reminders', description: settings.apple_reminders_connected ? 'Apple Reminders sync is available.' : 'Apple Reminders is still off.' },
            { title: 'Notion Calendar path', description: notionStatus.connected ? 'Notion target database selected.' : 'Connect Notion to make dated items appear in Notion Calendar.' }
          ])}
        </div>
      </div>
    </div>
  `;
}

async function loadInboxPage() {
  const container = document.getElementById('page-inbox');
  const [tasks, reminders] = await Promise.all([
    API.getTasks({ status: 'pending' }).catch(() => []),
    API.getReminders().catch(() => [])
  ]);

  container.innerHTML = `
    <div class="page-header">
      <div>
        <div class="section-kicker">Activity feed</div>
        <h2>Inbox</h2>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header"><span class="card-title">Notifications to centralize</span></div>
        <div class="premium-list">
          ${renderPlaceholderStack([
            { title: 'New assignments', description: `${tasks.length} active pending task${tasks.length === 1 ? '' : 's'} are visible now.` },
            { title: 'Meeting invites', description: 'Upcoming event invites, updates, and mentions will consolidate here.' },
            { title: 'Help requests', description: 'Cross-team support requests will show up with action controls.' }
          ])}
        </div>
      </div>
      <div class="card">
        <div class="card-header"><span class="card-title">Reminder pressure</span></div>
        <div class="premium-list">
          ${reminders.length ? renderReminderPreview(reminders) : `
            <div class="premium-note-card muted">
              <span class="premium-note-eyebrow">Quiet inbox</span>
              <h3>No reminder alerts waiting</h3>
              <p>Assignments, announcements, and project asks will surface here when those tracks go live.</p>
            </div>
          `}
        </div>
      </div>
    </div>
  `;
}

function loadMeetingNotesPage() {
  const container = document.getElementById('page-meeting-notes');
  container.innerHTML = `
    <div class="page-header">
      <div>
        <div class="section-kicker">Shared memory</div>
        <h2>Meeting Notes</h2>
      </div>
      <div class="header-actions">
        <button class="btn btn-primary">+ New Meeting Note</button>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header"><span class="card-title">How this will work</span></div>
        <div class="premium-list">
          ${renderPlaceholderStack([
            { title: 'Multi-person note sessions', description: 'Managers and teammates can contribute to the same meeting note live.' },
            { title: 'Meeting-linked memory', description: 'Notes can attach to a specific calendar event or project meeting.' },
            { title: 'Reusable decisions', description: 'Action lines can convert into tasks or project updates without copy-paste.' }
          ])}
        </div>
      </div>
      <div class="card">
        <div class="card-header"><span class="card-title">Premium presence layer</span></div>
        <div class="presence-row">
          <span class="presence-pill"><span class="presence-dot"></span> ${escapeHtml(currentUser?.name || 'You')}</span>
          <span class="presence-pill"><span class="presence-dot idle"></span> Teammate pulse</span>
          <span class="presence-pill"><span class="presence-dot warn"></span> Needs review</span>
        </div>
        <div class="premium-note-card">
          <span class="premium-note-eyebrow">Next track</span>
          <h3>Structured meeting memory, not loose docs.</h3>
          <p>The section shell is ready. The next implementation track will add collaborative editors, associated meetings, and action extraction into tasks.</p>
        </div>
      </div>
    </div>
  `;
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
  const container = document.getElementById('page-workspace');
  const canManageIntegrations = currentUser?.role === 'owner';
  const canManageWorkspace = Boolean(currentPermissions.canManageWorkspace);
  const canManageInvites = Boolean(currentPermissions.canManageInvites);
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
      <div>
        <div class="section-kicker">Workspace controls</div>
        <h2>Workspace</h2>
      </div>
    </div>

    <div class="grid-2" style="margin-bottom:20px">
      <div class="card">
        <div class="card-header"><span class="card-title">Workspace identity</span></div>
        <div class="premium-note-card">
          <span class="premium-note-eyebrow">${escapeHtml(currentWorkspace?.type === 'team' ? 'Team space' : 'Personal space')}</span>
          <h3>${escapeHtml(currentWorkspace?.name || 'Workspace')}</h3>
          <p>You are currently inside the ${escapeHtml(currentWorkspace?.type || 'workspace')} context with the role <strong>${escapeHtml((currentWorkspace?.role || 'member').replace('_', ' '))}</strong>.</p>
        </div>
        <div class="premium-list" style="margin-top:16px">
          ${renderPlaceholderStack([
            { title: 'Project permissions', description: canManageWorkspace ? 'You can configure workspace-level controls and team rails.' : 'Workspace-wide changes are managed by an owner or admin.' },
            { title: 'Task assignment', description: currentPermissions.canAssignTasks ? 'You can assign work in future collaboration tracks.' : 'Assignments will still be visible when they come from leadership.' },
            { title: 'Announcements', description: currentPermissions.canPostAnnouncements ? 'Announcement controls are enabled for your role.' : 'Announcement publishing is restricted on this membership.' }
          ])}
        </div>
      </div>

      <div class="card">
        <div class="card-header"><span class="card-title">Invite teammates</span></div>
        ${canManageInvites ? `
          <div class="form-group">
            <label class="form-label">Invite email</label>
            <input type="email" class="form-input" id="workspace-invite-email" placeholder="teammate@company.com">
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Invite type</label>
              <select class="form-select" id="workspace-invite-type">
                <option value="email">Email invite</option>
                <option value="link">Shareable link</option>
                <option value="code">Join code</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Role</label>
              <select class="form-select" id="workspace-invite-role">
                <option value="employee">Employee</option>
                <option value="manager">Manager</option>
                <option value="team_lead">Team lead</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          </div>
          <div class="integration-actions-row">
            <input type="text" class="form-input" id="workspace-invite-title" placeholder="Optional title, for example Design Lead">
            <button class="btn btn-primary" onclick="createWorkspaceInviteFlow()">Create invite</button>
          </div>
          <div class="integration-subtle" id="workspace-invite-result">Generate an email invite, shareable link, or join code from this panel.</div>
        ` : `
          <div class="premium-note-card muted">
            <span class="premium-note-eyebrow">Restricted</span>
            <h3>Invite controls are limited on this role.</h3>
            <p>Workspace owners and admins can create invitation links, email invites, and join codes here.</p>
          </div>
        `}
      </div>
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

async function createWorkspaceInviteFlow() {
  const email = document.getElementById('workspace-invite-email')?.value.trim() || '';
  const inviteType = document.getElementById('workspace-invite-type')?.value || 'email';
  const role = document.getElementById('workspace-invite-role')?.value || 'employee';
  const title = document.getElementById('workspace-invite-title')?.value.trim() || '';

  try {
    const result = await API.createWorkspaceInvite({ email, inviteType, role, title });
    const invite = result.invite;
    const resultEl = document.getElementById('workspace-invite-result');
    if (resultEl) {
      resultEl.innerHTML = invite.inviteType === 'email' && invite.email
        ? `Invite created for <strong>${escapeHtml(invite.email)}</strong>. Join code: <code>${escapeHtml(invite.inviteCode)}</code>`
        : `Share this ${escapeHtml(invite.inviteType)} code with your teammate: <code>${escapeHtml(invite.inviteCode)}</code>`;
    }
    showToast('Invite created', 'success');
  } catch (err) {
    showToast(err.message || 'Failed to create invite', 'error');
  }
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
    loadSettings();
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
  if (currentPage === 'workspace') loadSettings();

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
    if (currentPage === 'workspace') loadSettings();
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
