const express = require('express');
const db = require('../db/database');
const {
  createTeamWorkspace,
  ensurePersonalWorkspace,
  getActiveWorkspaceForUser,
  listUserWorkspaces,
  setActiveWorkspace
} = require('../services/workspaceStore');

const router = express.Router();

function toWorkspaceSummary(workspace, membership) {
  if (!workspace) return null;

  return {
    id: workspace.id,
    name: workspace.name,
    type: workspace.type,
    role: membership?.role || null,
    onboardingStatus: workspace.onboarding_status
  };
}

router.get('/status', (req, res) => {
  const active = getActiveWorkspaceForUser(req.user.id);
  res.json({
    completed: Boolean(req.user.onboarding_completed),
    activeWorkspace: toWorkspaceSummary(active.workspace, active.membership),
    workspaces: listUserWorkspaces(req.user.id).map((workspace) => ({
      id: workspace.id,
      name: workspace.name,
      type: workspace.type,
      role: workspace.membership_role
    }))
  });
});

router.post('/complete', (req, res) => {
  const mode = String(req.body.mode || '').trim();
  const companyName = String(req.body.companyName || '').trim();
  const employeeCountRange = String(req.body.employeeCountRange || '').trim();
  const teamName = String(req.body.teamName || '').trim();

  if (!mode || !['personal', 'team'].includes(mode)) {
    return res.status(400).json({ error: 'A valid onboarding mode is required.' });
  }

  let result;

  if (mode === 'personal') {
    result = ensurePersonalWorkspace(req.user.id, companyName || req.user.name || req.user.email);
    db.prepare(`
      UPDATE workspaces
      SET name = ?, company_name = ?, onboarding_status = 'completed', updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(
      companyName ? `${companyName} Workspace` : result.workspace.name,
      companyName || req.user.name || req.user.email,
      result.workspace.id
    );

    result = setActiveWorkspace(req.user.id, result.workspace.id);
  } else {
    result = createTeamWorkspace({
      ownerUserId: req.user.id,
      name: teamName || companyName || `${req.user.name || 'Team'} Workspace`,
      companyName: companyName || teamName || `${req.user.name || 'Team'} Workspace`,
      employeeCountRange
    });
    result = setActiveWorkspace(req.user.id, result.workspace.id);
  }

  db.prepare(`
    UPDATE users
    SET onboarding_completed = 1,
        active_workspace_id = ?
    WHERE id = ?
  `).run(result.workspace.id, req.user.id);

  res.json({
    success: true,
    completed: true,
    activeWorkspace: toWorkspaceSummary(result.workspace, result.membership),
    workspaces: listUserWorkspaces(req.user.id).map((workspace) => ({
      id: workspace.id,
      name: workspace.name,
      type: workspace.type,
      role: workspace.membership_role
    }))
  });
});

module.exports = router;
