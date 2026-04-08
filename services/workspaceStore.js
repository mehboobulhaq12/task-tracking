const crypto = require('crypto');
const db = require('../db/database');

function slugify(value = '') {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'workspace';
}

function makeUniqueSlug(base) {
  const stem = slugify(base);
  let candidate = stem;
  let suffix = 1;

  while (db.prepare('SELECT id FROM workspaces WHERE slug = ?').get(candidate)) {
    suffix += 1;
    candidate = `${stem}-${suffix}`;
  }

  return candidate;
}

function getWorkspaceById(id) {
  if (!id) return null;
  return db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id) || null;
}

function getWorkspaceMembership(workspaceId, userId) {
  if (!workspaceId || !userId) return null;

  return db.prepare(`
    SELECT wm.*, w.name AS workspace_name, w.type AS workspace_type, w.slug AS workspace_slug
    FROM workspace_memberships wm
    JOIN workspaces w ON w.id = wm.workspace_id
    WHERE wm.workspace_id = ? AND wm.user_id = ?
    LIMIT 1
  `).get(workspaceId, userId) || null;
}

function listUserWorkspaces(userId) {
  return db.prepare(`
    SELECT
      w.*,
      wm.role AS membership_role,
      wm.title AS membership_title,
      wm.status AS membership_status
    FROM workspace_memberships wm
    JOIN workspaces w ON w.id = wm.workspace_id
    WHERE wm.user_id = ?
    ORDER BY CASE w.type WHEN 'team' THEN 0 ELSE 1 END, w.created_at ASC
  `).all(userId);
}

function getActiveWorkspaceForUser(userId) {
  const user = db.prepare('SELECT active_workspace_id FROM users WHERE id = ?').get(userId);
  const workspaceId = user?.active_workspace_id;

  if (workspaceId) {
    const workspace = getWorkspaceById(workspaceId);
    const membership = workspace ? getWorkspaceMembership(workspaceId, userId) : null;
    if (workspace && membership) {
      return { workspace, membership };
    }
  }

  const firstWorkspace = listUserWorkspaces(userId)[0];
  if (!firstWorkspace) return { workspace: null, membership: null };

  db.prepare('UPDATE users SET active_workspace_id = ? WHERE id = ?').run(firstWorkspace.id, userId);
  return {
    workspace: getWorkspaceById(firstWorkspace.id),
    membership: getWorkspaceMembership(firstWorkspace.id, userId)
  };
}

function setActiveWorkspace(userId, workspaceId) {
  const membership = getWorkspaceMembership(workspaceId, userId);
  if (!membership || membership.status !== 'active') {
    throw new Error('Workspace access not available');
  }

  db.prepare('UPDATE users SET active_workspace_id = ? WHERE id = ?').run(workspaceId, userId);
  return getActiveWorkspaceForUser(userId);
}

function grantDefaultWorkspacePermissions(membershipId, workspaceId, role, grantedByUserId = null) {
  const permissionMatrix = {
    owner: ['workspace.manage', 'project.create', 'task.assign', 'announcement.post', 'invite.manage'],
    admin: ['workspace.manage', 'project.create', 'task.assign', 'announcement.post', 'invite.manage'],
    manager: ['project.create', 'task.assign', 'announcement.post'],
    team_lead: ['project.create', 'task.assign', 'announcement.post'],
    senior_contributor: [],
    employee: [],
    client: []
  };

  const insert = db.prepare(`
    INSERT OR IGNORE INTO workspace_permissions (workspace_id, membership_id, permission_key, granted_by_user_id)
    VALUES (?, ?, ?, ?)
  `);

  for (const permission of permissionMatrix[role] || []) {
    insert.run(workspaceId, membershipId, permission, grantedByUserId);
  }
}

function ensureWorkspaceScopedData(userId, workspaceId) {
  if (!userId || !workspaceId) return;

  db.prepare('UPDATE tasks SET workspace_id = ?, created_by_user_id = COALESCE(created_by_user_id, user_id), task_scope = COALESCE(task_scope, \'personal\') WHERE user_id = ? AND workspace_id IS NULL').run(workspaceId, userId);
  db.prepare('UPDATE goals SET workspace_id = ? WHERE user_id = ? AND workspace_id IS NULL').run(workspaceId, userId);
  db.prepare('UPDATE reminders SET workspace_id = ? WHERE user_id = ? AND workspace_id IS NULL').run(workspaceId, userId);
  db.prepare('UPDATE productivity_logs SET workspace_id = ? WHERE user_id = ? AND workspace_id IS NULL').run(workspaceId, userId);
  db.prepare('UPDATE user_settings SET workspace_id = ? WHERE user_id = ? AND workspace_id IS NULL').run(workspaceId, userId);
  db.prepare('UPDATE user_daily_summaries SET workspace_id = ? WHERE user_id = ? AND workspace_id IS NULL').run(workspaceId, userId);
}

function ensurePersonalWorkspace(userId, preferredName = 'My Workspace') {
  let membership = db.prepare(`
    SELECT wm.*
    FROM workspace_memberships wm
    JOIN workspaces w ON w.id = wm.workspace_id
    WHERE wm.user_id = ? AND w.type = 'personal'
    ORDER BY w.created_at ASC
    LIMIT 1
  `).get(userId);

  if (membership) {
    const workspace = getWorkspaceById(membership.workspace_id);
    if (workspace) {
      db.prepare('UPDATE users SET active_workspace_id = COALESCE(active_workspace_id, ?) WHERE id = ?').run(workspace.id, userId);
      ensureWorkspaceScopedData(userId, workspace.id);
      return { workspace, membership };
    }
  }

  const name = `${String(preferredName || 'My').trim() || 'My'} Workspace`;
  const slug = makeUniqueSlug(name);

  const createWorkspace = db.prepare(`
    INSERT INTO workspaces (name, slug, type, owner_user_id, onboarding_status, company_name)
    VALUES (?, ?, 'personal', ?, 'pending', ?)
  `);
  const workspaceResult = createWorkspace.run(name, slug, userId, preferredName || '');
  const workspaceId = workspaceResult.lastInsertRowid;

  const membershipResult = db.prepare(`
    INSERT INTO workspace_memberships (workspace_id, user_id, role, title, status)
    VALUES (?, ?, 'owner', 'Owner', 'active')
  `).run(workspaceId, userId);

  db.prepare('UPDATE users SET active_workspace_id = COALESCE(active_workspace_id, ?) WHERE id = ?').run(workspaceId, userId);
  grantDefaultWorkspacePermissions(membershipResult.lastInsertRowid, workspaceId, 'owner', userId);
  ensureWorkspaceScopedData(userId, workspaceId);

  return {
    workspace: getWorkspaceById(workspaceId),
    membership: getWorkspaceMembership(workspaceId, userId)
  };
}

function createTeamWorkspace({ ownerUserId, name, companyName = '', employeeCountRange = '' }) {
  const workspaceName = String(name || companyName || 'Team Workspace').trim() || 'Team Workspace';
  const slug = makeUniqueSlug(workspaceName);

  const workspaceResult = db.prepare(`
    INSERT INTO workspaces (name, slug, type, owner_user_id, onboarding_status, company_name, employee_count_range)
    VALUES (?, ?, 'team', ?, 'completed', ?, ?)
  `).run(workspaceName, slug, ownerUserId, companyName || workspaceName, employeeCountRange || null);

  const workspaceId = workspaceResult.lastInsertRowid;
  const membershipResult = db.prepare(`
    INSERT INTO workspace_memberships (workspace_id, user_id, role, title, status)
    VALUES (?, ?, 'owner', 'Owner', 'active')
  `).run(workspaceId, ownerUserId);

  grantDefaultWorkspacePermissions(membershipResult.lastInsertRowid, workspaceId, 'owner', ownerUserId);
  return {
    workspace: getWorkspaceById(workspaceId),
    membership: getWorkspaceMembership(workspaceId, ownerUserId)
  };
}

function createWorkspaceInvite({ workspaceId, email = '', inviteType = 'email', role = 'employee', title = '', invitedByUserId, expiresAt = null }) {
  const inviteCode = crypto.randomBytes(8).toString('hex');

  const result = db.prepare(`
    INSERT INTO workspace_invites (workspace_id, email, invite_code, invite_type, role, title, invited_by_user_id, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(workspaceId, email || null, inviteCode, inviteType, role, title || null, invitedByUserId, expiresAt);

  return db.prepare('SELECT * FROM workspace_invites WHERE id = ?').get(result.lastInsertRowid);
}

function acceptWorkspaceInvite({ inviteCode, userId }) {
  const invite = db.prepare(`
    SELECT * FROM workspace_invites
    WHERE invite_code = ?
      AND accepted_at IS NULL
      AND (expires_at IS NULL OR datetime(expires_at) > datetime('now', 'localtime'))
    LIMIT 1
  `).get(String(inviteCode || '').trim());

  if (!invite) {
    throw new Error('Invite is invalid or expired');
  }

  db.prepare(`
    INSERT OR IGNORE INTO workspace_memberships (workspace_id, user_id, role, title, status)
    VALUES (?, ?, ?, ?, 'active')
  `).run(invite.workspace_id, userId, invite.role, invite.title || null);

  const membership = getWorkspaceMembership(invite.workspace_id, userId);
  grantDefaultWorkspacePermissions(membership.id, invite.workspace_id, membership.role, invite.invited_by_user_id);

  db.prepare(`
    UPDATE workspace_invites
    SET accepted_user_id = ?, accepted_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(userId, invite.id);

  return {
    invite: db.prepare('SELECT * FROM workspace_invites WHERE id = ?').get(invite.id),
    workspace: getWorkspaceById(invite.workspace_id),
    membership
  };
}

function can(permissionKey, membership) {
  if (!membership) return false;
  if (membership.role === 'owner' || membership.role === 'admin') return true;

  return Boolean(db.prepare(`
    SELECT 1
    FROM workspace_permissions
    WHERE workspace_id = ? AND membership_id = ? AND permission_key = ?
    LIMIT 1
  `).get(membership.workspace_id, membership.id, permissionKey));
}

function attachWorkspaceContext(req, _res, next) {
  req.activeWorkspace = null;
  req.membership = null;
  req.permissions = {};

  if (!req.user) {
    next();
    return;
  }

  const { workspace, membership } = getActiveWorkspaceForUser(req.user.id);
  req.activeWorkspace = workspace;
  req.membership = membership;
  req.permissions = {
    canCreateProjects: can('project.create', membership),
    canAssignTasks: can('task.assign', membership),
    canManageWorkspace: can('workspace.manage', membership),
    canPostAnnouncements: can('announcement.post', membership),
    canManageInvites: can('invite.manage', membership)
  };

  next();
}

module.exports = {
  acceptWorkspaceInvite,
  attachWorkspaceContext,
  can,
  createTeamWorkspace,
  createWorkspaceInvite,
  ensurePersonalWorkspace,
  ensureWorkspaceScopedData,
  getActiveWorkspaceForUser,
  getWorkspaceById,
  getWorkspaceMembership,
  grantDefaultWorkspacePermissions,
  listUserWorkspaces,
  setActiveWorkspace
};
