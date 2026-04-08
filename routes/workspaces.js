const express = require('express');
const {
  acceptWorkspaceInvite,
  createTeamWorkspace,
  createWorkspaceInvite,
  listUserWorkspaces,
  setActiveWorkspace
} = require('../services/workspaceStore');

const router = express.Router();

function serializeWorkspace(workspace) {
  return {
    id: workspace.id,
    name: workspace.name,
    type: workspace.type,
    role: workspace.membership_role,
    title: workspace.membership_title || '',
    status: workspace.membership_status || 'active'
  };
}

router.get('/', (req, res) => {
  res.json({
    activeWorkspace: req.activeWorkspace ? {
      id: req.activeWorkspace.id,
      name: req.activeWorkspace.name,
      type: req.activeWorkspace.type,
      role: req.membership?.role || null
    } : null,
    workspaces: listUserWorkspaces(req.user.id).map(serializeWorkspace),
    permissions: req.permissions
  });
});

router.post('/switch', (req, res) => {
  const workspaceId = Number.parseInt(req.body.workspaceId, 10);
  if (!workspaceId) {
    return res.status(400).json({ error: 'workspaceId is required' });
  }

  try {
    const context = setActiveWorkspace(req.user.id, workspaceId);
    res.json({
      success: true,
      activeWorkspace: {
        id: context.workspace.id,
        name: context.workspace.name,
        type: context.workspace.type,
        role: context.membership?.role || null
      }
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/team', (req, res) => {
  if (!req.permissions.canManageWorkspace) {
    return res.status(403).json({ error: 'You do not have permission to create a team workspace.' });
  }

  const companyName = String(req.body.companyName || '').trim();
  const employeeCountRange = String(req.body.employeeCountRange || '').trim();
  const teamName = String(req.body.teamName || '').trim();

  const context = createTeamWorkspace({
    ownerUserId: req.user.id,
    name: teamName || companyName || `${req.user.name || 'Team'} Workspace`,
    companyName,
    employeeCountRange
  });

  const switched = setActiveWorkspace(req.user.id, context.workspace.id);
  res.status(201).json({
    success: true,
    workspace: {
      id: switched.workspace.id,
      name: switched.workspace.name,
      type: switched.workspace.type,
      role: switched.membership?.role || null
    }
  });
});

router.post('/invites', (req, res) => {
  if (!req.permissions.canManageInvites) {
    return res.status(403).json({ error: 'You do not have permission to invite people to this workspace.' });
  }

  const email = String(req.body.email || '').trim().toLowerCase();
  const inviteType = String(req.body.inviteType || '').trim() || (email ? 'email' : 'code');
  const role = String(req.body.role || '').trim() || 'employee';
  const title = String(req.body.title || '').trim();

  try {
    const invite = createWorkspaceInvite({
      workspaceId: req.activeWorkspace.id,
      email,
      inviteType,
      role,
      title,
      invitedByUserId: req.user.id
    });

    res.status(201).json({
      success: true,
      invite: {
        id: invite.id,
        email: invite.email || '',
        inviteCode: invite.invite_code,
        inviteType: invite.invite_type,
        role: invite.role,
        title: invite.title || ''
      }
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/invites/accept', (req, res) => {
  const inviteCode = String(req.body.inviteCode || '').trim();
  if (!inviteCode) {
    return res.status(400).json({ error: 'inviteCode is required' });
  }

  try {
    const result = acceptWorkspaceInvite({ inviteCode, userId: req.user.id });
    setActiveWorkspace(req.user.id, result.workspace.id);

    res.json({
      success: true,
      workspace: {
        id: result.workspace.id,
        name: result.workspace.name,
        type: result.workspace.type,
        role: result.membership.role
      }
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

module.exports = router;
