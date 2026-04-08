# Effect3 SaaS Track 1: Workspace Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the multi-tenant workspace and onboarding foundation required for the full Effect3 SaaS while keeping the current SQLite-backed app operational.

**Architecture:** Extend the current SQLite schema with workspace, membership, invitation, permission, and task-ownership tables, then layer onboarding and a new premium application shell on top of the existing auth flow. Keep existing task, goals, reminders, productivity, calendar, and Notion behavior working while introducing workspace-aware data boundaries and new placeholder sections for later tracks.

**Tech Stack:** Node.js, Express, SQLite (`better-sqlite3`), vanilla HTML/CSS/JS

---

### Task 1: Create SaaS Foundation Branch And Schema Entry Points

**Files:**
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/db/database.js`
- Create: `/Users/choto/Documents/Task Tracker -  Effect3/services/workspaceStore.js`
- Create: `/Users/choto/Documents/Task Tracker -  Effect3/routes/workspaces.js`

- [ ] **Step 1: Create a feature branch**

Run:

```bash
git -C '/Users/choto/Documents/Task Tracker -  Effect3' switch -c codex/saas-workspace-foundation
```

Expected: branch switches from `main` to `codex/saas-workspace-foundation`

- [ ] **Step 2: Add failing schema verification script**

Create a one-off verification command expectation before editing:

```bash
node -e "const db=require('./db/database'); db.prepare('select 1 from workspaces limit 1').get()"
```

Expected: failure similar to `no such table: workspaces`

- [ ] **Step 3: Add workspace foundation tables to `db/database.js`**

Add these tables and indexes:

```js
CREATE TABLE IF NOT EXISTS workspaces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK(type IN ('personal', 'team')),
  owner_user_id INTEGER NOT NULL,
  onboarding_status TEXT NOT NULL DEFAULT 'pending',
  company_name TEXT,
  employee_count_range TEXT,
  created_at TEXT DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS workspace_memberships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  title TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'invited', 'disabled')),
  created_at TEXT DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT DEFAULT (datetime('now', 'localtime')),
  UNIQUE(workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS workspace_permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL,
  membership_id INTEGER NOT NULL,
  permission_key TEXT NOT NULL,
  granted_by_user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now', 'localtime')),
  UNIQUE(workspace_id, membership_id, permission_key)
);

CREATE TABLE IF NOT EXISTS workspace_invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL,
  email TEXT,
  invite_code TEXT NOT NULL UNIQUE,
  invite_type TEXT NOT NULL CHECK(invite_type IN ('email', 'link', 'code')),
  role TEXT NOT NULL,
  title TEXT,
  invited_by_user_id INTEGER NOT NULL,
  accepted_user_id INTEGER,
  expires_at TEXT,
  created_at TEXT DEFAULT (datetime('now', 'localtime')),
  accepted_at TEXT
);

CREATE TABLE IF NOT EXISTS contact_aliases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL,
  viewer_user_id INTEGER NOT NULL,
  subject_user_id INTEGER NOT NULL,
  alias TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT DEFAULT (datetime('now', 'localtime')),
  UNIQUE(workspace_id, viewer_user_id, subject_user_id)
);
```

- [ ] **Step 4: Add workspace/task ownership columns**

Add `ensureColumn(...)` entries for:

```js
ensureColumn('users', 'active_workspace_id', 'INTEGER');
ensureColumn('users', 'onboarding_completed', 'INTEGER DEFAULT 0');
ensureColumn('tasks', 'workspace_id', 'INTEGER');
ensureColumn('tasks', 'created_by_user_id', 'INTEGER');
ensureColumn('tasks', 'assigned_by_user_id', 'INTEGER');
ensureColumn('tasks', 'task_scope', "TEXT DEFAULT 'personal'");
ensureColumn('tasks', 'deadline_locked', 'INTEGER DEFAULT 0');
```

- [ ] **Step 5: Create `services/workspaceStore.js`**

Add helpers for:

```js
createWorkspaceForUser(...)
getWorkspaceById(...)
getWorkspaceMembership(...)
listUserWorkspaces(...)
grantDefaultWorkspacePermissions(...)
ensurePersonalWorkspace(...)
acceptWorkspaceInvite(...)
```

Keep it SQLite-first and procedural, matching current app style.

- [ ] **Step 6: Verify schema is live**

Run:

```bash
node -e "const db=require('./db/database'); console.log(Boolean(db.prepare(\"select name from sqlite_master where type='table' and name='workspaces'\").get()))"
```

Expected: `true`

- [ ] **Step 7: Commit schema foundation**

```bash
git -C '/Users/choto/Documents/Task Tracker -  Effect3' add db/database.js services/workspaceStore.js routes/workspaces.js
git -C '/Users/choto/Documents/Task Tracker -  Effect3' commit -m "feat: add workspace foundation schema"
```

### Task 2: Add Workspace-Aware Auth And Onboarding Backend

**Files:**
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/routes/auth.js`
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/services/auth.js`
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/services/userStore.js`
- Create: `/Users/choto/Documents/Task Tracker -  Effect3/routes/onboarding.js`
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/server.js`

- [ ] **Step 1: Write failing onboarding endpoint check**

Run:

```bash
curl -sS -o /tmp/effect3_onboarding_status.txt -w '%{http_code}' http://127.0.0.1:4231/tasktracker/api/onboarding/status
```

Expected: `404` or missing route

- [ ] **Step 2: Extend signup flow to create workspace foundation**

When a user signs up:

```js
const user = createUser(...);
const workspace = ensurePersonalWorkspace(user.id, user.name || user.email);
```

Set:

```js
users.active_workspace_id = workspace.id
users.onboarding_completed = 0
```

- [ ] **Step 3: Add session payload workspace context**

Include in `/api/auth/session`:

```js
{
  authenticated: true,
  user: ...,
  activeWorkspace: {
    id,
    name,
    type,
    role
  },
  onboardingCompleted: Boolean(...)
}
```

- [ ] **Step 4: Add onboarding routes**

Create backend routes:

```js
GET /api/onboarding/status
POST /api/onboarding/complete
POST /api/workspaces/switch
GET /api/workspaces
POST /api/workspaces/team
POST /api/workspaces/invites
POST /api/workspaces/invites/accept
```

`POST /api/onboarding/complete` should accept both:

```json
{ "mode": "personal", "companyName": "Effect3" }
```

and

```json
{
  "mode": "team",
  "companyName": "Effect3",
  "employeeCountRange": "6-20",
  "teamName": "Effect3 Core"
}
```

- [ ] **Step 5: Add basic permission helpers**

Backend must expose permission-aware checks such as:

```js
canCreateProjects(...)
canAssignTasks(...)
canManageWorkspace(...)
```

Use owner/admin defaults first; later tracks can expand fine-grained grants.

- [ ] **Step 6: Verify onboarding routes**

Run:

```bash
node --check server.js
node --check routes/auth.js
node --check routes/onboarding.js
node --check services/workspaceStore.js
```

Expected: no syntax errors

- [ ] **Step 7: Commit backend onboarding layer**

```bash
git -C '/Users/choto/Documents/Task Tracker -  Effect3' add routes/auth.js routes/onboarding.js services/auth.js services/userStore.js server.js
git -C '/Users/choto/Documents/Task Tracker -  Effect3' commit -m "feat: add workspace-aware auth and onboarding"
```

### Task 3: Add Premium SaaS Shell And Onboarding UI

**Files:**
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/public/index.html`
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/public/js/api.js`
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/public/js/app.js`
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/public/css/style.css`

- [ ] **Step 1: Write failing UI state expectation**

Document the current missing state:

```bash
rg -n "Projects|Calendar|Inbox|Workspace|Meeting Notes" public/index.html
```

Expected: missing or incomplete premium SaaS shell

- [ ] **Step 2: Replace the current sidebar shell**

Update navigation to:

```html
<button class="nav-item" data-page="home">Home</button>
<button class="nav-item" data-page="my-tasks">My Tasks</button>
<button class="nav-item" data-page="projects">Projects</button>
<button class="nav-item" data-page="calendar">Calendar</button>
<button class="nav-item" data-page="inbox">Inbox</button>
<button class="nav-item" data-page="workspace">Workspace</button>
<button class="nav-item" data-page="meeting-notes">Meeting Notes</button>
```

Keep old content pages available during migration but route users into the new shell.

- [ ] **Step 3: Add onboarding wizard UI**

When `onboardingCompleted === false`, show a focused onboarding flow instead of the app shell.

Initial wizard steps:

```js
Step 1: company / brand name
Step 2: setup type (personal or team)
Step 3a: personal confirmation
Step 3b: employee count and quick setup for team
```

- [ ] **Step 4: Add workspace switcher and current workspace badge**

Sidebar account area should include:

```js
current workspace name
workspace type
membership role
workspace switcher when user belongs to more than one workspace
```

- [ ] **Step 5: Add placeholder page renderers for new top-level sections**

Implement render stubs for:

```js
renderHomePage()
renderMyTasksPage()
renderProjectsPage()
renderCalendarPage()
renderInboxPage()
renderWorkspacePage()
renderMeetingNotesPage()
```

These should be visually polished placeholders with real section structure, not plain “coming soon” text.

- [ ] **Step 6: Verify front-end syntax**

Run:

```bash
node --check public/js/api.js
node --check public/js/app.js
```

Expected: no syntax errors

- [ ] **Step 7: Commit SaaS shell**

```bash
git -C '/Users/choto/Documents/Task Tracker -  Effect3' add public/index.html public/js/api.js public/js/app.js public/css/style.css
git -C '/Users/choto/Documents/Task Tracker -  Effect3' commit -m "feat: add SaaS shell and onboarding UI"
```

### Task 4: Make Task Queries Workspace-Aware Without Breaking Existing Behavior

**Files:**
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/routes/tasks.js`
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/server.js`
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/services/workspaceStore.js`

- [ ] **Step 1: Write failing data-boundary check**

Before implementing workspace-aware filters, record the gap:

```bash
rg -n "WHERE user_id = \\?" routes/tasks.js
```

Expected: task access is still user-only, not workspace-aware

- [ ] **Step 2: Add active workspace context to requests**

Attach:

```js
req.activeWorkspace
req.membership
req.permissions
```

using middleware after auth attachment.

- [ ] **Step 3: Update task creation semantics**

For self-created tasks:

```js
workspace_id = req.activeWorkspace.id
created_by_user_id = req.user.id
assigned_by_user_id = null
task_scope = 'personal'
deadline_locked = 0
```

Do not yet implement full hierarchy assignment in this track; just create the data columns and default behavior.

- [ ] **Step 4: Update task list filters**

Task list should support:

- own tasks
- workspace tasks assigned to self
- self-created personal tasks

while keeping current UI functional.

- [ ] **Step 5: Verify the app still boots and basic task routes still work**

Run:

```bash
node --check routes/tasks.js
curl -sS http://127.0.0.1:4231/tasktracker/api/health
```

Expected: syntax clean and health endpoint returns `ok`

- [ ] **Step 6: Commit workspace-aware tasks baseline**

```bash
git -C '/Users/choto/Documents/Task Tracker -  Effect3' add routes/tasks.js server.js services/workspaceStore.js
git -C '/Users/choto/Documents/Task Tracker -  Effect3' commit -m "feat: add workspace-aware task foundation"
```

### Task 5: End-To-End Verification Of Track 1

**Files:**
- Modify: `/Users/choto/Documents/Task Tracker -  Effect3/README.md`

- [ ] **Step 1: Start the app locally**

Run:

```bash
APP_BASE_PATH=/tasktracker HOST=127.0.0.1 PORT=4231 npm start
```

Expected: app listens locally on `http://localhost:4231/tasktracker/`

- [ ] **Step 2: Verify auth session payload**

Run:

```bash
curl -sS http://127.0.0.1:4231/tasktracker/api/auth/session
```

Expected: includes `activeWorkspace` and `onboardingCompleted`

- [ ] **Step 3: Verify onboarding flow manually**

Verify in browser:

```text
1. Sign up with a fresh user
2. Complete personal onboarding
3. Confirm shell loads with new navigation
4. Confirm workspace switcher area renders
```

- [ ] **Step 4: Verify team workspace creation**

Use the team onboarding path and verify:

```text
- team workspace created
- membership created
- user becomes workspace owner
```

- [ ] **Step 5: Update README foundation notes**

Add short documentation for:

- workspace foundation
- onboarding requirement
- new top-level sections

- [ ] **Step 6: Commit verification pass**

```bash
git -C '/Users/choto/Documents/Task Tracker -  Effect3' add README.md
git -C '/Users/choto/Documents/Task Tracker -  Effect3' commit -m "docs: document SaaS foundation track"
```
