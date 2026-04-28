const db = require('../db/database');
const { ensureUserSettings } = require('./userStore');

function formatDateLocal(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDateValue(value) {
  if (!value) return null;
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function addDays(value, days) {
  const next = new Date(value);
  next.setDate(next.getDate() + days);
  return next;
}

function diffInDays(a, b) {
  const ms = parseDateValue(a).getTime() - parseDateValue(b).getTime();
  return Math.round(ms / 86400000);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function getWorkspaceFilter(activeWorkspaceId) {
  if (!activeWorkspaceId) {
    return { clause: 'user_id = ?', params: [] };
  }

  return {
    clause: 'user_id = ? AND (workspace_id = ? OR workspace_id IS NULL)',
    params: [activeWorkspaceId]
  };
}

function sortLineupTasks(a, b, today) {
  const aInProgress = a.status === 'in_progress' ? 1 : 0;
  const bInProgress = b.status === 'in_progress' ? 1 : 0;
  if (aInProgress !== bInProgress) return bInProgress - aInProgress;

  const aDueDelta = a.due_date ? diffInDays(a.due_date, today) : 9999;
  const bDueDelta = b.due_date ? diffInDays(b.due_date, today) : 9999;
  if (aDueDelta !== bDueDelta) return aDueDelta - bDueDelta;

  if ((a.priority || 0) !== (b.priority || 0)) return (b.priority || 0) - (a.priority || 0);
  if ((a.interest_level || 0) !== (b.interest_level || 0)) return (b.interest_level || 0) - (a.interest_level || 0);
  if ((a.estimated_minutes || 0) !== (b.estimated_minutes || 0)) return (a.estimated_minutes || 0) - (b.estimated_minutes || 0);

  return String(a.created_at || '').localeCompare(String(b.created_at || ''));
}

function getPlanningWindow(settings, today) {
  const todayDate = parseDateValue(today) || new Date();
  const configuredStart = parseDateValue(settings?.start_date) || todayDate;
  const configuredDays = clamp(parseInt(settings?.campaign_days, 10) || 7, 1, 60);

  let startDate = configuredStart;
  let endDate = addDays(configuredStart, configuredDays - 1);

  if (endDate < todayDate) {
    startDate = todayDate;
    endDate = addDays(todayDate, configuredDays - 1);
  }

  const remainingDays = Math.max(1, Math.round((endDate.getTime() - todayDate.getTime()) / 86400000) + 1);
  return {
    startDate,
    endDate,
    remainingDays,
    endDateLabel: formatDateLocal(endDate)
  };
}

function getLineupCapacity(freshCount, carryoverCount, remainingDays) {
  const freshPerDay = clamp(Math.ceil(freshCount / remainingDays) || 1, 1, 2);
  const carryoverPerDay = carryoverCount > 0 ? clamp(Math.ceil(carryoverCount / remainingDays), 1, 2) : 0;
  const dailyCap = clamp(freshPerDay + carryoverPerDay, 1, 4);
  return { freshPerDay, carryoverPerDay, dailyCap };
}

function findNextAvailablePlanningDate({ userId, activeWorkspaceId = null, taskId, startDate, dailyCap }) {
  const workspaceFilter = getWorkspaceFilter(activeWorkspaceId);
  const start = parseDateValue(startDate) || addDays(new Date(), 1);

  for (let offset = 0; offset < 45; offset += 1) {
    const candidate = formatDateLocal(addDays(start, offset));
    const count = db.prepare(`
      SELECT COUNT(*) AS count
      FROM tasks
      WHERE ${workspaceFilter.clause}
        AND id != ?
        AND status != 'completed'
        AND planned_date = ?
    `).get(userId, ...workspaceFilter.params, taskId, candidate).count;

    if (count < dailyCap) {
      return candidate;
    }
  }

  return formatDateLocal(addDays(start, 45));
}

function getActiveTasks(userId, activeWorkspaceId) {
  const workspaceFilter = getWorkspaceFilter(activeWorkspaceId);
  return db.prepare(`
    SELECT *
    FROM tasks
    WHERE ${workspaceFilter.clause}
      AND status != 'completed'
    ORDER BY created_at ASC
  `).all(userId, ...workspaceFilter.params);
}

function rebalanceDailyLineup({ userId, activeWorkspaceId = null }) {
  const settings = ensureUserSettings(userId);
  const today = formatDateLocal();
  const activeTasks = getActiveTasks(userId, activeWorkspaceId);
  const planningWindow = getPlanningWindow(settings, today);

  if (activeTasks.length === 0) {
    return {
      today,
      tasks: [],
      planningWindow,
      stats: { freshPerDay: 0, carryoverPerDay: 0, dailyCap: 0 }
    };
  }

  const carryoverQueue = activeTasks
    .filter((task) => task.planned_date && task.planned_date < today)
    .sort((a, b) => sortLineupTasks(a, b, today));

  const pinnedQueue = activeTasks
    .filter((task) => task.planned_date && task.planned_date >= today)
    .sort((a, b) => {
      if (a.planned_date !== b.planned_date) return String(a.planned_date).localeCompare(String(b.planned_date));
      return sortLineupTasks(a, b, today);
    });

  const unscheduledQueue = activeTasks
    .filter((task) => !task.planned_date)
    .sort((a, b) => sortLineupTasks(a, b, today));

  const capacity = getLineupCapacity(unscheduledQueue.length, carryoverQueue.length, planningWindow.remainingDays);
  const assignments = [];
  const dayBuckets = [];
  const pinnedMaxOffset = pinnedQueue.reduce((max, task) => {
    const offset = Math.max(0, diffInDays(task.planned_date, today));
    return Math.max(max, offset + 1);
  }, 0);
  const totalTasks = carryoverQueue.length + pinnedQueue.length + unscheduledQueue.length;
  const requiredDays = Math.max(
    planningWindow.remainingDays,
    Math.ceil(totalTasks / Math.max(capacity.dailyCap, 1)),
    pinnedMaxOffset
  );
  const maxDays = clamp(requiredDays + 3, 1, 45);

  for (let offset = 0; offset < maxDays; offset += 1) {
    dayBuckets.push({
      date: formatDateLocal(addDays(parseDateValue(today), offset)),
      carryovers: 0,
      fresh: 0,
      tasks: []
    });
  }

  const bucketLookup = new Map(dayBuckets.map((bucket) => [bucket.date, bucket]));
  for (const task of pinnedQueue) {
    const bucket = bucketLookup.get(task.planned_date);
    if (!bucket) continue;
    bucket.tasks.push({
      ...task,
      planned_date: task.planned_date,
      carryover_count: task.carryover_count || 0,
      wasCarryover: false
    });
    bucket.fresh += 1;
  }

  for (const bucket of dayBuckets) {
    bucket.tasks.sort((a, b) => sortLineupTasks(a, b, today));

    while (
      carryoverQueue.length
      && bucket.carryovers < capacity.carryoverPerDay
      && bucket.tasks.length < capacity.dailyCap
    ) {
      const task = carryoverQueue.shift();
      bucket.tasks.push({
        ...task,
        planned_date: bucket.date,
        carryover_count: (task.carryover_count || 0) + 1,
        wasCarryover: true
      });
      bucket.carryovers += 1;
    }

    while (
      unscheduledQueue.length
      && bucket.fresh < capacity.freshPerDay
      && bucket.tasks.length < capacity.dailyCap
    ) {
      const task = unscheduledQueue.shift();
      bucket.tasks.push({
        ...task,
        planned_date: bucket.date,
        carryover_count: task.carryover_count || 0,
        wasCarryover: false
      });
      bucket.fresh += 1;
    }

    if (!carryoverQueue.length && !unscheduledQueue.length) break;
  }

  const remaining = [
    ...carryoverQueue.map((task) => ({ ...task, wasCarryover: true })),
    ...unscheduledQueue.map((task) => ({ ...task, wasCarryover: false }))
  ];
  if (remaining.length) {
    const lastBucket = dayBuckets[dayBuckets.length - 1];
    for (const task of remaining) {
      lastBucket.tasks.push({
        ...task,
        planned_date: lastBucket.date,
        carryover_count: (task.carryover_count || 0) + (task.wasCarryover ? 1 : 0),
        wasCarryover: task.wasCarryover
      });
    }
  }

  for (const bucket of dayBuckets) {
    bucket.tasks.forEach((task, index) => {
      assignments.push({
        id: task.id,
        planned_date: task.planned_date,
        lineup_order: index + 1,
        carryover_count: task.carryover_count || 0,
        last_rescheduled_at: task.wasCarryover ? new Date().toISOString() : task.last_rescheduled_at || null
      });
    });
  }

  const updateTask = db.prepare(`
    UPDATE tasks
    SET planned_date = ?,
        lineup_order = ?,
        carryover_count = ?,
        last_rescheduled_at = COALESCE(?, last_rescheduled_at),
        updated_at = datetime('now', 'localtime')
    WHERE id = ? AND user_id = ?
  `);

  const tx = db.transaction((rows) => {
    for (const row of rows) {
      updateTask.run(
        row.planned_date,
        row.lineup_order,
        row.carryover_count,
        row.last_rescheduled_at,
        row.id,
        userId
      );
    }
  });

  tx(assignments);

  return {
    today,
    planningWindow,
    stats: capacity,
    tasks: assignments
  };
}

function getDailyLineupSummary({ userId, activeWorkspaceId = null }) {
  const settings = ensureUserSettings(userId);
  const today = formatDateLocal();
  const now = new Date();
  const hour = now.getHours();

  rebalanceDailyLineup({ userId, activeWorkspaceId });

  const workspaceFilter = getWorkspaceFilter(activeWorkspaceId);

  const todayLineup = db.prepare(`
    SELECT *
    FROM tasks
    WHERE ${workspaceFilter.clause}
      AND planned_date = ?
    ORDER BY lineup_order ASC, priority DESC, created_at ASC
  `).all(userId, ...workspaceFilter.params, today);

  const tomorrow = formatDateLocal(addDays(parseDateValue(today), 1));
  const tomorrowCount = db.prepare(`
    SELECT COUNT(*) AS count
    FROM tasks
    WHERE ${workspaceFilter.clause}
      AND planned_date = ?
      AND status != 'completed'
  `).get(userId, ...workspaceFilter.params, tomorrow).count;

  const pendingToday = todayLineup.filter((task) => task.status !== 'completed');
  const completedToday = todayLineup.filter((task) => task.status === 'completed');
  const carryoverToday = pendingToday.filter((task) => (task.carryover_count || 0) > 0);
  const freshToday = pendingToday.filter((task) => (task.carryover_count || 0) === 0);
  const totalEstimatedMinutes = pendingToday.reduce((sum, task) => sum + (task.estimated_minutes || 0), 0);
  const planningWindow = getPlanningWindow(settings, today);

  return {
    date: today,
    pendingCount: pendingToday.length,
    completedCount: completedToday.length,
    carryoverCount: carryoverToday.length,
    freshCount: freshToday.length,
    totalEstimatedMinutes,
    endDate: planningWindow.endDateLabel,
    remainingDays: planningWindow.remainingDays,
    tomorrowCount,
    lineup: todayLineup,
    prompts: {
      morning: {
        show: hour < 12 && pendingToday.length > 0,
        title: 'Today\'s lineup is ready',
        message: `Focus on ${pendingToday.length} task${pendingToday.length === 1 ? '' : 's'} today${carryoverToday.length ? `, including ${carryoverToday.length} carryover` : ''}.`
      },
      evening: {
        show: hour >= 18 && pendingToday.length > 0,
        title: 'Day-end review',
        message: `${pendingToday.length} task${pendingToday.length === 1 ? '' : 's'} still need a decision. Mark done or move them forward.`
      }
    }
  };
}

function deferTaskToNextLineup({ userId, taskId, activeWorkspaceId = null }) {
  const workspaceFilter = getWorkspaceFilter(activeWorkspaceId);
  const task = db.prepare(`
    SELECT *
    FROM tasks
    WHERE id = ?
      AND ${workspaceFilter.clause}
  `).get(taskId, userId, ...workspaceFilter.params);

  if (!task) return null;

  const rebalanceResult = rebalanceDailyLineup({ userId, activeWorkspaceId });
  const tomorrow = formatDateLocal(addDays(new Date(), 1));
  const nextDate = findNextAvailablePlanningDate({
    userId,
    activeWorkspaceId,
    taskId,
    startDate: tomorrow,
    dailyCap: Math.max(rebalanceResult?.stats?.dailyCap || 1, 1)
  });
  const nextOrder = db.prepare(`
    SELECT COALESCE(MAX(lineup_order), 0) + 1 AS next_order
    FROM tasks
    WHERE ${workspaceFilter.clause}
      AND id != ?
      AND status != 'completed'
      AND planned_date = ?
  `).get(userId, ...workspaceFilter.params, taskId, nextDate).next_order;

  db.prepare(`
    UPDATE tasks
    SET status = 'pending',
        planned_date = ?,
        lineup_order = ?,
        carryover_count = ?,
        last_rescheduled_at = ?,
        updated_at = datetime('now', 'localtime')
    WHERE id = ? AND user_id = ?
  `).run(
    nextDate,
    nextOrder,
    (task.carryover_count || 0) + 1,
    new Date().toISOString(),
    taskId,
    userId
  );

  return getDailyLineupSummary({ userId, activeWorkspaceId });
}

module.exports = {
  deferTaskToNextLineup,
  formatDateLocal,
  getDailyLineupSummary,
  rebalanceDailyLineup
};
