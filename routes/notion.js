const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const db = require('../db/database');
const { getAbsoluteUrl, withBasePath } = require('../services/appConfig');

const NOTION_API_BASE = 'https://api.notion.com/v1';
const NOTION_VERSION = '2025-09-03';
const NOTION_SEARCH_VERSION = '2026-03-11';

function getSettings() {
  return db.prepare('SELECT * FROM settings WHERE id = 1').get() || {};
}

function getOauthClientId(settings = getSettings()) {
  return process.env.NOTION_OAUTH_CLIENT_ID || settings.notion_oauth_client_id || '';
}

function getOauthClientSecret(settings = getSettings()) {
  return process.env.NOTION_OAUTH_CLIENT_SECRET || settings.notion_oauth_client_secret || '';
}

function getOauthRedirectUri(req) {
  return process.env.NOTION_OAUTH_REDIRECT_URI || getAbsoluteUrl(req, '/api/notion/oauth/callback');
}

function buildNotionOauthUrl(req, settings = getSettings()) {
  const clientId = getOauthClientId(settings);
  const state = crypto.randomBytes(24).toString('hex');
  storeOauthState(state);

  const authUrl = new URL(`${NOTION_API_BASE}/oauth/authorize`);
  authUrl.searchParams.set('owner', 'user');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', getOauthRedirectUri(req));
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('state', state);

  return authUrl.toString();
}

function getNotionSetupUrl() {
  return 'https://developers.notion.com/guides/get-started/authorization';
}

function normalizeNotionId(value) {
  if (!value) return '';

  const text = String(value).trim();
  const fromUrl = text.match(/[0-9a-fA-F]{32}/)?.[0] || text.match(/[0-9a-fA-F-]{36}/)?.[0];
  const raw = (fromUrl || text).replace(/-/g, '');

  if (raw.length !== 32) return text;

  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}-${raw.slice(20)}`;
}

async function notionRequest(path, token, options = {}) {
  const { method = 'GET', body, version = NOTION_VERSION } = options;
  const response = await fetch(`${NOTION_API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': version,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.message || payload.error || `Notion request failed (${response.status})`);
  }

  return payload;
}

async function createOauthToken({ clientId, clientSecret, code, redirectUri }) {
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const response = await fetch(`${NOTION_API_BASE}/oauth/token`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Basic ${basicAuth}`
    },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri
    })
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error_description || payload.error || payload.message || 'Failed to exchange Notion authorization code.');
  }

  return payload;
}

async function refreshOauthToken({ clientId, clientSecret, refreshToken }) {
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const response = await fetch(`${NOTION_API_BASE}/oauth/token`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Basic ${basicAuth}`
    },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    })
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error_description || payload.error || payload.message || 'Failed to refresh Notion access token.');
  }

  return payload;
}

function storeOauthState(state) {
  db.prepare(`
    UPDATE settings
    SET notion_oauth_state = ?,
        notion_oauth_state_expires_at = datetime('now', '+10 minutes')
    WHERE id = 1
  `).run(state);
}

function clearOauthState() {
  db.prepare(`
    UPDATE settings
    SET notion_oauth_state = NULL,
        notion_oauth_state_expires_at = NULL
    WHERE id = 1
  `).run();
}

async function ensureAuthorizedToken() {
  const settings = getSettings();
  if (!settings.notion_token) return { token: '', settings };

  return { token: settings.notion_token, settings };
}

async function withNotionToken(action) {
  let { token, settings } = await ensureAuthorizedToken();
  if (!token) {
    throw new Error('Connect Notion first.');
  }

  try {
    return await action(token, settings);
  } catch (error) {
    const canRefresh = settings.notion_refresh_token && getOauthClientId(settings) && getOauthClientSecret(settings);
    if (!canRefresh || !/unauthorized|token|401/i.test(error.message)) {
      throw error;
    }

    const refreshed = await refreshOauthToken({
      clientId: getOauthClientId(settings),
      clientSecret: getOauthClientSecret(settings),
      refreshToken: settings.notion_refresh_token
    });

    db.prepare(`
      UPDATE settings
      SET notion_token = ?,
          notion_refresh_token = ?,
          notion_workspace_id = COALESCE(?, notion_workspace_id),
          notion_workspace_name = COALESCE(?, notion_workspace_name),
          notion_workspace_icon = COALESCE(?, notion_workspace_icon),
          notion_bot_id = COALESCE(?, notion_bot_id)
      WHERE id = 1
    `).run(
      refreshed.access_token,
      refreshed.refresh_token || settings.notion_refresh_token,
      refreshed.workspace_id || null,
      refreshed.workspace_name || null,
      refreshed.workspace_icon || null,
      refreshed.bot_id || null
    );

    settings = getSettings();
    token = settings.notion_token;
    return action(token, settings);
  }
}

function richTextToPlainText(value) {
  return Array.isArray(value)
    ? value.map((part) => part?.plain_text || part?.text?.content || '').join('').trim()
    : '';
}

async function searchDataSources(token, query = '') {
  const search = await notionRequest('/search', token, {
    method: 'POST',
    version: NOTION_SEARCH_VERSION,
    body: {
      ...(query ? { query } : {}),
      page_size: 25,
      filter: {
        property: 'object',
        value: 'data_source'
      },
      sort: {
        direction: 'descending',
        timestamp: 'last_edited_time'
      }
    }
  });

  return (search.results || [])
    .filter((item) => item.object === 'data_source')
    .map((item) => ({
      id: item.id,
      dataSourceId: item.id,
      databaseId: item.parent?.database_id || '',
      title: richTextToPlainText(item.title) || 'Untitled database',
      url: item.url || '',
      lastEditedTime: item.last_edited_time || ''
    }));
}

async function resolveDataSource(input, token) {
  const normalizedId = normalizeNotionId(input);

  try {
    const dataSource = await notionRequest(`/data_sources/${normalizedId}`, token);
    return {
      databaseId: dataSource.parent?.database_id || '',
      dataSourceId: dataSource.id,
      dataSource
    };
  } catch (dataSourceError) {
    const database = await notionRequest(`/databases/${normalizedId}`, token);
    const dataSourceId = database.data_sources?.[0]?.id;

    if (!dataSourceId) {
      throw new Error('This Notion database has no accessible data source.');
    }

    const dataSource = await notionRequest(`/data_sources/${dataSourceId}`, token);
    return {
      databaseId: database.id || normalizedId,
      dataSourceId,
      dataSource
    };
  }
}

function truncateText(text, maxLength = 1900) {
  return String(text || '').trim().slice(0, maxLength);
}

function toTitleValue(text) {
  const content = truncateText(text, 1900);
  return { title: content ? [{ text: { content } }] : [] };
}

function toRichTextValue(text) {
  const content = truncateText(text, 1900);
  return { rich_text: content ? [{ text: { content } }] : [] };
}

function humanizeStatus(status) {
  const map = {
    pending: 'Pending',
    in_progress: 'In Progress',
    completed: 'Completed',
    overdue: 'Overdue'
  };

  return map[status] || 'Pending';
}

function mapStatusOption(property, status) {
  const desiredNames = {
    pending: ['Pending', 'Not started', 'To do', 'Todo', 'Backlog'],
    in_progress: ['In progress', 'In Progress', 'Active', 'Doing', 'Working'],
    completed: ['Done', 'Completed', 'Complete'],
    overdue: ['Overdue', 'Blocked', 'Late', 'At risk', 'Pending']
  }[status] || ['Pending'];

  const options = property?.status?.options || property?.select?.options || [];
  const exact = options.find((option) => desiredNames.some((name) => option.name.toLowerCase() === name.toLowerCase()));
  if (exact) return exact.name;

  const partial = options.find((option) => desiredNames.some((name) => option.name.toLowerCase().includes(name.toLowerCase())));
  if (partial) return partial.name;

  return property?.type === 'select' ? humanizeStatus(status) : null;
}

function findProperty(entries, matcher) {
  return entries.find(([name, property]) => matcher(name, property));
}

function buildTaskProperties(task, dataSource) {
  const entries = Object.entries(dataSource.properties || {});
  const properties = {};

  const titleEntry = findProperty(entries, (_, property) => property.type === 'title');
  if (!titleEntry) {
    throw new Error('The selected Notion data source does not have a title property.');
  }

  properties[titleEntry[0]] = toTitleValue(task.title);

  const descriptionEntry = findProperty(entries, (name, property) =>
    property.type === 'rich_text' && /description|details|notes?/i.test(name)
  );
  if (descriptionEntry) {
    properties[descriptionEntry[0]] = toRichTextValue(task.description);
  }

  const statusEntry = findProperty(entries, (name, property) =>
    ['status', 'select'].includes(property.type) && /status|state/i.test(name)
  );
  if (statusEntry) {
    const optionName = mapStatusOption(statusEntry[1], task.status);
    if (optionName) {
      properties[statusEntry[0]] =
        statusEntry[1].type === 'status'
          ? { status: { name: optionName } }
          : { select: { name: optionName } };
    }
  }

  const categoryEntry = findProperty(entries, (name, property) =>
    ['select', 'multi_select', 'rich_text'].includes(property.type) && /category|channel|type/i.test(name)
  );
  if (categoryEntry) {
    const categoryName = task.category.charAt(0).toUpperCase() + task.category.slice(1);
    if (categoryEntry[1].type === 'select') {
      properties[categoryEntry[0]] = { select: { name: categoryName } };
    } else if (categoryEntry[1].type === 'multi_select') {
      properties[categoryEntry[0]] = { multi_select: [{ name: categoryName }] };
    } else {
      properties[categoryEntry[0]] = toRichTextValue(categoryName);
    }
  }

  const dueEntry = findProperty(entries, (name, property) =>
    property.type === 'date' && /due|date|deadline/i.test(name)
  );
  if (dueEntry && task.due_date) {
    const start = task.due_time
      ? new Date(`${task.due_date}T${task.due_time}:00`).toISOString()
      : task.due_date;
    properties[dueEntry[0]] = { date: { start } };
  }

  const priorityEntry = findProperty(entries, (name, property) =>
    ['number', 'select', 'rich_text'].includes(property.type) && /priority/i.test(name)
  );
  if (priorityEntry) {
    if (priorityEntry[1].type === 'number') {
      properties[priorityEntry[0]] = { number: task.priority };
    } else if (priorityEntry[1].type === 'select') {
      const priorityName = task.priority === 3 ? 'High' : task.priority === 2 ? 'Medium' : 'Low';
      properties[priorityEntry[0]] = { select: { name: priorityName } };
    } else {
      properties[priorityEntry[0]] = toRichTextValue(String(task.priority));
    }
  }

  const estimateEntry = findProperty(entries, (name, property) =>
    ['number', 'rich_text'].includes(property.type) && /estimate|minutes|duration/i.test(name)
  );
  if (estimateEntry) {
    if (estimateEntry[1].type === 'number') {
      properties[estimateEntry[0]] = { number: task.estimated_minutes || 0 };
    } else {
      properties[estimateEntry[0]] = toRichTextValue(`${task.estimated_minutes || 0} min`);
    }
  }

  const interestEntry = findProperty(entries, (name, property) =>
    ['number', 'rich_text'].includes(property.type) && /interest|energy|focus/i.test(name)
  );
  if (interestEntry) {
    if (interestEntry[1].type === 'number') {
      properties[interestEntry[0]] = { number: task.interest_level || 0 };
    } else {
      properties[interestEntry[0]] = toRichTextValue(String(task.interest_level || 0));
    }
  }

  const completedEntry = findProperty(entries, (name, property) =>
    property.type === 'checkbox' && /done|complete/i.test(name)
  );
  if (completedEntry) {
    properties[completedEntry[0]] = { checkbox: task.status === 'completed' };
  }

  return properties;
}

async function createPage(task, dataSourceId, dataSource, token) {
  return notionRequest('/pages', token, {
    method: 'POST',
    body: {
      parent: {
        type: 'data_source_id',
        data_source_id: dataSourceId
      },
      properties: buildTaskProperties(task, dataSource)
    }
  });
}

async function updatePage(pageId, task, dataSource, token) {
  return notionRequest(`/pages/${pageId}`, token, {
    method: 'PATCH',
    body: {
      properties: buildTaskProperties(task, dataSource)
    }
  });
}

router.get('/status', (req, res) => {
  const settings = getSettings();
  const authorized = Boolean(settings.notion_token);
  const connected = Boolean(settings.notion_token && settings.notion_data_source_id);

  res.json({
    authorized,
    connected,
    hasToken: Boolean(settings.notion_token),
    hasOAuthConfig: Boolean(getOauthClientId(settings) && getOauthClientSecret(settings)),
    authMode: settings.notion_refresh_token ? 'oauth' : settings.notion_token ? 'token' : null,
    databaseId: settings.notion_database_id || '',
    dataSourceId: settings.notion_data_source_id || '',
    lastSyncedAt: settings.notion_last_synced_at || null,
    workspaceName: settings.notion_workspace_name || '',
    workspaceId: settings.notion_workspace_id || '',
    oauthRedirectUri: getOauthRedirectUri(req)
  });
});

router.post('/oauth/configure', (req, res) => {
  const settings = getSettings();
  const clientId = String(req.body.clientId || '').trim() || settings.notion_oauth_client_id || '';
  const clientSecret = String(req.body.clientSecret || '').trim() || settings.notion_oauth_client_secret || '';

  if (!clientId || !clientSecret) {
    return res.status(400).json({ error: 'Notion OAuth client ID and client secret are required.' });
  }

  db.prepare(`
    UPDATE settings
    SET notion_oauth_client_id = ?,
        notion_oauth_client_secret = ?
    WHERE id = 1
  `).run(clientId, clientSecret);

  res.json({ success: true });
});

router.get('/oauth/start', (req, res) => {
  const settings = getSettings();
  const clientId = getOauthClientId(settings);
  const clientSecret = getOauthClientSecret(settings);

  if (!clientId || !clientSecret) {
    return res.redirect(getNotionSetupUrl());
  }

  return res.redirect(buildNotionOauthUrl(req, settings));
});

router.get('/oauth/auth', (req, res) => {
  const settings = getSettings();
  const clientId = getOauthClientId(settings);
  const clientSecret = getOauthClientSecret(settings);

  if (!clientId || !clientSecret) {
    return res.status(400).json({
      error: 'Save your Notion public integration client ID and client secret first.',
      oauthRedirectUri: getOauthRedirectUri(req)
    });
  }

  res.json({
    authUrl: buildNotionOauthUrl(req, settings),
    oauthRedirectUri: getOauthRedirectUri(req)
  });
});

router.get('/oauth/callback', async (req, res) => {
  const settings = getSettings();
  const clientId = getOauthClientId(settings);
  const clientSecret = getOauthClientSecret(settings);
  const expectedState = settings.notion_oauth_state;

  if (req.query.error) {
    clearOauthState();
    return res.redirect(withBasePath(`/?notion=error&reason=${encodeURIComponent(String(req.query.error))}`));
  }

  if (!clientId || !clientSecret) {
    clearOauthState();
    return res.status(400).send('Notion OAuth client configuration is missing.');
  }

  if (!req.query.code || !req.query.state || req.query.state !== expectedState) {
    clearOauthState();
    return res.status(400).send('Invalid Notion OAuth state.');
  }

  try {
    const tokenResponse = await createOauthToken({
      clientId,
      clientSecret,
      code: String(req.query.code),
      redirectUri: getOauthRedirectUri(req)
    });

    db.prepare(`
      UPDATE settings
      SET notion_token = ?,
          notion_refresh_token = ?,
          notion_connected = 0,
          notion_workspace_id = ?,
          notion_workspace_name = ?,
          notion_workspace_icon = ?,
          notion_bot_id = ?,
          notion_last_synced_at = NULL
      WHERE id = 1
    `).run(
      tokenResponse.access_token,
      tokenResponse.refresh_token || null,
      tokenResponse.workspace_id || null,
      tokenResponse.workspace_name || null,
      tokenResponse.workspace_icon || null,
      tokenResponse.bot_id || null
    );

    clearOauthState();

    const sharedSources = await searchDataSources(tokenResponse.access_token, '');
    if (sharedSources.length === 1) {
      db.prepare(`
        UPDATE settings
        SET notion_database_id = ?,
            notion_data_source_id = ?,
            notion_connected = 1
        WHERE id = 1
      `).run(sharedSources[0].databaseId || '', sharedSources[0].dataSourceId);

      return res.redirect(withBasePath('/?notion=connected&mode=ready'));
    }

    return res.redirect(withBasePath('/?notion=connected&mode=select'));
  } catch (error) {
    clearOauthState();
    return res.redirect(withBasePath(`/?notion=error&reason=${encodeURIComponent(error.message)}`));
  }
});

router.post('/data-sources', async (req, res) => {
  const query = String(req.body.query || '').trim();

  try {
    const results = await withNotionToken((token) => searchDataSources(token, query));

    res.json({ results });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/configure', async (req, res) => {
  const settings = getSettings();
  const token = String(req.body.token || '').trim() || settings.notion_token;
  const databaseId = String(req.body.databaseId || '').trim() || settings.notion_data_source_id || settings.notion_database_id;

  if (!token) {
    return res.status(400).json({ error: 'Notion integration token is required.' });
  }

  if (!databaseId) {
    return res.status(400).json({ error: 'Notion database or data source URL/ID is required.' });
  }

  try {
    const resolved = await resolveDataSource(databaseId, token);
    db.prepare(`
      UPDATE settings
      SET notion_token = ?, notion_database_id = ?, notion_data_source_id = ?, notion_connected = 1
      WHERE id = 1
    `).run(token, resolved.databaseId || normalizeNotionId(databaseId), resolved.dataSourceId);

    res.json({
      success: true,
      connected: true,
      databaseId: resolved.databaseId || normalizeNotionId(databaseId),
      dataSourceId: resolved.dataSourceId
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/disconnect', (req, res) => {
  db.prepare(`
    UPDATE settings
    SET notion_token = NULL,
        notion_refresh_token = NULL,
        notion_database_id = NULL,
        notion_data_source_id = NULL,
        notion_connected = 0,
        notion_last_synced_at = NULL,
        notion_workspace_id = NULL,
        notion_workspace_name = NULL,
        notion_workspace_icon = NULL,
        notion_bot_id = NULL
    WHERE id = 1
  `).run();
  db.prepare('UPDATE tasks SET notion_page_id = NULL').run();
  res.json({ success: true });
});

router.post('/sync', async (req, res) => {
  const settings = getSettings();
  if (!settings.notion_token || !settings.notion_data_source_id) {
    return res.status(400).json({ error: 'Configure Notion first.' });
  }

  try {
    const resolved = await withNotionToken((token) => resolveDataSource(settings.notion_data_source_id, token));
    const tasks = db.prepare(`
      SELECT * FROM tasks
      ORDER BY due_date ASC, priority DESC, created_at DESC
    `).all();

    let created = 0;
    let updated = 0;
    const errors = [];

    for (const task of tasks) {
      try {
        let page;

        if (task.notion_page_id) {
          try {
            page = await withNotionToken((token) => updatePage(task.notion_page_id, task, resolved.dataSource, token));
            updated += 1;
          } catch (updateError) {
            if (!/Could not find page|does not exist|404/i.test(updateError.message)) {
              throw updateError;
            }
          }
        }

        if (!page) {
          page = await withNotionToken((token) => createPage(task, resolved.dataSourceId, resolved.dataSource, token));
          created += 1;
        }

        db.prepare('UPDATE tasks SET notion_page_id = ? WHERE id = ?').run(page.id, task.id);
      } catch (taskError) {
        errors.push({ task: task.title, error: taskError.message });
      }
    }

    db.prepare(`
      UPDATE settings
      SET notion_connected = 1,
          notion_database_id = ?,
          notion_data_source_id = ?,
          notion_last_synced_at = datetime('now', 'localtime')
      WHERE id = 1
    `).run(resolved.databaseId || settings.notion_database_id, resolved.dataSourceId);

    res.json({
      success: true,
      total: tasks.length,
      created,
      updated,
      failed: errors.length,
      errors: errors.slice(0, 10)
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

module.exports = router;
