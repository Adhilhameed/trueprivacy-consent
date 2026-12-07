/**
 * Retention Policy, Expiry Calculator, Legal Hold & Simulated Deletion service.
 */

import {
  getState,
  updateState,
  uid,
  nowIso,
  assertRequired,
  normalizeList,
  appendAudit,
  cloneValue,
} from './store.js';
import { computeNodeTrace } from './lineageService.js';
import { triggerMatchingWorkflowsInDraft } from './workflowService.js';

export const DELETION_STATUSES = [
  'Pending',
  'Under review',
  'Approved',
  'In progress',
  'Completed',
  'Failed',
  'Blocked by legal hold',
];

/**
 * Exact calendar date expiry calculation.
 * Example: startDate = '2026-01-01', 180 days -> '2026-06-30'.
 */
export function calculateExpiryDate(startDateStr, durationValue, durationUnit = 'days') {
  assertRequired(startDateStr, 'Start date');
  const val = Number(durationValue);
  if (!(val > 0)) throw new Error('Duration must be greater than 0');

  const parts = String(startDateStr).slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    throw new Error('Invalid date format (expected YYYY-MM-DD)');
  }
  const [y, m, d] = parts;

  if (durationUnit === 'days') {
    const ms = Date.UTC(y, m - 1, d) + val * 86400000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  if (durationUnit === 'months') {
    const targetMonth = m - 1 + val;
    const dt = new Date(Date.UTC(y, targetMonth, 1));
    const maxDay = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
    dt.setUTCDate(Math.min(d, maxDay));
    return dt.toISOString().slice(0, 10);
  }
  if (durationUnit === 'years') {
    const dt = new Date(Date.UTC(y + val, m - 1, 1));
    const maxDay = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
    dt.setUTCDate(Math.min(d, maxDay));
    return dt.toISOString().slice(0, 10);
  }
  throw new Error(`Unsupported duration unit: ${durationUnit}`);
}

export async function listRetentionPolicies() {
  const s = await getState();
  return cloneValue(s.retentionPolicies);
}

export async function createRetentionPolicy(payload) {
  assertRequired(payload?.name, 'Policy name');
  assertRequired(payload?.dataCategory, 'Data category');
  assertRequired(payload?.startEvent, 'Start event');
  const durationValue = Number(payload.durationValue);
  if (!(durationValue > 0)) throw new Error('Duration must be greater than 0');

  return updateState((draft) => {
    const policy = {
      id: uid('pol'),
      name: payload.name.trim(),
      dataCategory: payload.dataCategory.trim(),
      processingActivityId: payload.processingActivityId || null,
      assetIds: normalizeList(payload.assetIds),
      durationValue,
      durationUnit: payload.durationUnit || 'days',
      startEvent: payload.startEvent.trim(),
      expiryAction: (payload.expiryAction || 'Evaluate deletion eligibility').trim(),
      active: payload.active !== false,
      notes: (payload.notes || '').trim(),
    };
    draft.retentionPolicies.push(policy);
    appendAudit(draft, 'retention.policy_created', `${policy.name} (${policy.durationValue} ${policy.durationUnit})`);
    return cloneValue(policy);
  });
}

export async function updateRetentionPolicy(policyId, updates) {
  assertRequired(policyId, 'Policy ID');
  return updateState((draft) => {
    const pol = draft.retentionPolicies.find((p) => p.id === policyId);
    if (!pol) throw new Error('Retention policy not found');

    if (updates.name !== undefined) {
      assertRequired(updates.name, 'Policy name');
      pol.name = updates.name.trim();
    }
    if (updates.dataCategory !== undefined) pol.dataCategory = String(updates.dataCategory).trim();
    if (updates.processingActivityId !== undefined) pol.processingActivityId = updates.processingActivityId || null;
    if (updates.assetIds !== undefined) pol.assetIds = normalizeList(updates.assetIds);
    if (updates.durationValue !== undefined) {
      const v = Number(updates.durationValue);
      if (!(v > 0)) throw new Error('Duration must be greater than 0');
      pol.durationValue = v;
    }
    if (updates.durationUnit !== undefined) pol.durationUnit = updates.durationUnit;
    if (updates.startEvent !== undefined) pol.startEvent = String(updates.startEvent).trim();
    if (updates.expiryAction !== undefined) pol.expiryAction = String(updates.expiryAction).trim();
    if (updates.active !== undefined) pol.active = Boolean(updates.active);
    if (updates.notes !== undefined) pol.notes = String(updates.notes).trim();

    appendAudit(draft, 'retention.policy_updated', `${pol.name}`);
    return cloneValue(pol);
  });
}

export async function listHolds() {
  const s = await getState();
  return cloneValue(s.holds);
}

export async function createHold(payload) {
  assertRequired(payload?.customerId, 'Customer');
  assertRequired(payload?.reason, 'Reason');

  return updateState((draft) => {
    const cust = draft.customers.find((c) => c.id === payload.customerId);
    if (!cust) throw new Error('Unknown customer');

    const hold = {
      id: uid('hold'),
      customerId: cust.id,
      assetId: payload.assetId || null,
      dataCategory: payload.dataCategory || null,
      type: payload.type || 'legal',
      reason: payload.reason.trim(),
      createdAt: nowIso(),
    };
    draft.holds.push(hold);
    appendAudit(draft, 'hold.created', `${cust.name} (${cust.id}): ${hold.reason}`);
    return cloneValue(hold);
  });
}

export async function releaseHold(holdId) {
  return updateState((draft) => {
    const idx = draft.holds.findIndex((h) => h.id === holdId);
    if (idx < 0) throw new Error('Hold not found');
    const [removed] = draft.holds.splice(idx, 1);
    appendAudit(draft, 'hold.released', `${removed.customerId}: ${removed.reason}`);
    return { ok: true };
  });
}

function evaluateRecordInDraft(draft, record, asOfDate) {
  const policy = draft.retentionPolicies.find((p) => p.id === record.policyId);
  const customer = draft.customers.find((c) => c.id === record.customerId);
  const asset = draft.assets.find((a) => a.id === record.assetId);
  const activity = draft.processingActivities.find((pa) => pa.id === record.processingActivityId);

  const expiryDate = policy
    ? calculateExpiryDate(record.startDate, policy.durationValue, policy.durationUnit)
    : record.startDate;

  const isExpired = expiryDate <= asOfDate;

  // Trace downstream relationships from affected asset
  const edges = draft.dataFlows.map((f) => ({ from: f.sourceSystemId, to: f.destinationSystemId }));
  const trace = computeNodeTrace(edges, record.assetId);
  const downstreamAssets = trace.downstream
    .map((id) => draft.assets.find((a) => a.id === id))
    .filter(Boolean)
    .map((a) => ({ id: a.id, name: a.name, classification: a.classification }));

  // Check legal holds
  const matchingHold = draft.holds.find(
    (h) =>
      h.customerId === record.customerId &&
      (!h.assetId || h.assetId === record.assetId || trace.downstream.includes(h.assetId))
  );

  // Check overlapping statutory / contract retention requirements
  const contractRetentionRule = draft.retentionPolicies.find(
    (p) => p.id === 'pol_loan_contract' && p.active
  );
  const blockedByContract =
    record.hasActiveLoanContract && contractRetentionRule
      ? `Retained by "${contractRetentionRule.name}" (${contractRetentionRule.durationValue} ${contractRetentionRule.durationUnit})`
      : activity?.retainSystems?.[record.assetId] || null;

  let eligibility = 'Active (Not Expired)';
  let blockReason = null;
  let eligibleForDeletion = false;

  if (record.deleted) {
    eligibility = 'Deleted (Simulated)';
  } else if (!isExpired) {
    eligibility = 'Active (Not Expired)';
  } else if (matchingHold) {
    eligibility = 'Blocked by legal hold';
    blockReason = `Legal hold (${matchingHold.type}): ${matchingHold.reason}`;
  } else if (blockedByContract) {
    eligibility = 'Retained by overlapping rule';
    blockReason = blockedByContract;
  } else if (policy?.expiryAction === 'Retain for statutory compliance') {
    eligibility = 'Retained by statutory policy';
    blockReason = policy.notes || policy.expiryAction;
  } else {
    eligibility = 'Eligible for simulated deletion';
    eligibleForDeletion = true;
  }

  return {
    ...record,
    policyName: policy?.name || 'Unlinked Policy',
    durationLabel: policy ? `${policy.durationValue} ${policy.durationUnit}` : '-',
    startEvent: policy?.startEvent || '-',
    customerName: customer?.name || record.customerId,
    assetName: asset?.name || record.assetId,
    activityName: activity?.name || '-',
    expiryDate,
    asOfDate,
    isExpired,
    downstreamAssets,
    matchingHold: matchingHold ? cloneValue(matchingHold) : null,
    eligibleForDeletion,
    eligibility,
    blockReason,
  };
}

export async function getRetentionOverview(asOfDate = new Date().toISOString().slice(0, 10)) {
  const s = await getState();
  const evaluations = s.retentionRecords.map((rec) => evaluateRecordInDraft(s, rec, asOfDate));
  return {
    asOfDate,
    isSimulated: true,
    policies: cloneValue(s.retentionPolicies),
    holds: cloneValue(s.holds),
    evaluations,
    deletionJobs: cloneValue(s.deletionJobs),
    executionLogs: cloneValue(s.retentionLogs),
    summary: {
      totalRecords: evaluations.filter((e) => !e.deleted).length,
      expiredCount: evaluations.filter((e) => !e.deleted && e.isExpired).length,
      eligibleCount: evaluations.filter((e) => !e.deleted && e.eligibleForDeletion).length,
      blockedByHoldCount: evaluations.filter((e) => !e.deleted && e.eligibility === 'Blocked by legal hold').length,
      retainedByRuleCount: evaluations.filter((e) => !e.deleted && e.eligibility.startsWith('Retained')).length,
      deletedCount: evaluations.filter((e) => e.deleted).length,
    },
  };
}

/**
 * Evaluates an expired record (or all expired records), traces downstream systems,
 * checks legal holds & overlapping rules, creates simulated deletion tasks, and logs execution.
 */
export async function runSimulatedDeletionJob(targetRecordId = null, asOfDate = new Date().toISOString().slice(0, 10)) {
  return updateState((draft) => {
    const candidates = draft.retentionRecords.filter(
      (r) => !r.deleted && (!targetRecordId || r.id === targetRecordId)
    );
    const evaluated = candidates
      .map((r) => evaluateRecordInDraft(draft, r, asOfDate))
      .filter((ev) => ev.isExpired);

    if (evaluated.length === 0) {
      throw new Error(`No expired retention records found as of ${asOfDate}`);
    }

    const jobId = uid('deljob');
    const tasks = [];
    const logs = [];

    for (const ev of evaluated) {
      const targetSystems = [
        { id: ev.assetId, name: ev.assetName, isPrimary: true },
        ...ev.downstreamAssets.map((a) => ({ id: a.id, name: a.name, isPrimary: false })),
      ];

      if (ev.matchingHold) {
        tasks.push({
          id: uid('dtsk'),
          recordId: ev.id,
          customerId: ev.customerId,
          customerName: ev.customerName,
          assetName: ev.assetName,
          downstreamNames: ev.downstreamAssets.map((a) => a.name),
          status: 'Blocked by legal hold',
          reason: ev.blockReason,
          updatedAt: nowIso(),
        });
        logs.unshift({
          id: uid('rlog'),
          jobId,
          at: nowIso(),
          level: 'warn',
          message: `[SIMULATED] ${ev.customerName} (${ev.policyName}): Blocked by legal hold — ${ev.blockReason}`,
        });

        triggerMatchingWorkflowsInDraft(draft, 'Retention expired', {
          customerId: ev.customerId,
          processingActivityId: ev.processingActivityId,
          downstreamNames: targetSystems.map((t) => t.name),
          hasLegalHold: true,
          isHighRisk: true,
          summary: `Retention expired for ${ev.customerName} on ${ev.assetName} (blocked by legal hold)`,
        });
        continue;
      }

      if (!ev.eligibleForDeletion) {
        tasks.push({
          id: uid('dtsk'),
          recordId: ev.id,
          customerId: ev.customerId,
          customerName: ev.customerName,
          assetName: ev.assetName,
          downstreamNames: ev.downstreamAssets.map((a) => a.name),
          status: 'Failed',
          reason: ev.blockReason || ev.eligibility,
          updatedAt: nowIso(),
        });
        logs.unshift({
          id: uid('rlog'),
          jobId,
          at: nowIso(),
          level: 'info',
          message: `[SIMULATED] ${ev.customerName} (${ev.policyName}): Retained — ${ev.blockReason || ev.eligibility}`,
        });
        continue;
      }

      // Eligible record: create simulated task initially in 'Pending' -> 'Under review' -> 'Approved' -> 'In progress' -> 'Completed'
      // Or allow user to step through statuses AND provide immediate simulation!
      const rawRecord = draft.retentionRecords.find((r) => r.id === ev.id);
      rawRecord.deleted = true;

      const task = {
        id: uid('dtsk'),
        recordId: ev.id,
        customerId: ev.customerId,
        customerName: ev.customerName,
        assetName: ev.assetName,
        downstreamNames: ev.downstreamAssets.map((a) => a.name),
        status: 'Completed',
        statusHistory: ['Pending', 'Under review', 'Approved', 'In progress', 'Completed'],
        reason: `Simulated deletion completed across ${ev.assetName}${ev.downstreamAssets.length ? ' and ' + ev.downstreamAssets.length + ' downstream systems' : ''}`,
        updatedAt: nowIso(),
      };
      tasks.push(task);

      logs.unshift({
        id: uid('rlog'),
        jobId,
        at: nowIso(),
        level: 'ok',
        message: `[SIMULATED] Deleted expired ${ev.dataCategory} for ${ev.customerName} (expired ${ev.expiryDate}). Downstream scope: ${targetSystems.map((t) => t.name).join(' → ')}`,
      });

      triggerMatchingWorkflowsInDraft(draft, 'Retention expired', {
        customerId: ev.customerId,
        processingActivityId: ev.processingActivityId,
        downstreamNames: targetSystems.map((t) => t.name),
        hasLegalHold: false,
        isHighRisk: ev.downstreamAssets.some((a) => a.classification === 'External'),
        externalVendors: draft.vendors.filter((v) => ev.downstreamAssets.some((a) => a.id === v.assetId)),
        summary: `Retention expired for ${ev.customerName} on ${ev.assetName} — simulated deletion executed`,
      });
    }

    const job = {
      id: jobId,
      isSimulated: true,
      asOfDate,
      createdAt: nowIso(),
      totalEvaluated: evaluated.length,
      completedCount: tasks.filter((t) => t.status === 'Completed').length,
      blockedCount: tasks.filter((t) => t.status === 'Blocked by legal hold').length,
      failedOrRetainedCount: tasks.filter((t) => t.status === 'Failed').length,
      tasks,
    };

    draft.deletionJobs.unshift(job);
    draft.retentionLogs = [...logs, ...draft.retentionLogs].slice(0, 120);

    appendAudit(
      draft,
      'retention.simulated_job',
      `Simulated deletion job ${job.id}: ${job.completedCount} completed, ${job.blockedCount} blocked by hold, ${job.failedOrRetainedCount} retained/failed`
    );

    return cloneValue(job);
  });
}

export async function createRetentionTaskWithStatus(recordId, status = 'Pending', asOfDate = new Date().toISOString().slice(0, 10)) {
  if (!DELETION_STATUSES.includes(status)) {
    throw new Error(`Invalid deletion status: ${status}`);
  }
  return updateState((draft) => {
    const rec = draft.retentionRecords.find((r) => r.id === recordId);
    if (!rec) throw new Error('Retention record not found');
    const ev = evaluateRecordInDraft(draft, rec, asOfDate);

    const effectiveStatus = ev.matchingHold ? 'Blocked by legal hold' : status;
    if (effectiveStatus === 'Completed' && !ev.matchingHold && ev.eligibleForDeletion) {
      rec.deleted = true;
    }

    const job = {
      id: uid('deljob'),
      isSimulated: true,
      asOfDate,
      createdAt: nowIso(),
      totalEvaluated: 1,
      completedCount: effectiveStatus === 'Completed' ? 1 : 0,
      blockedCount: effectiveStatus === 'Blocked by legal hold' ? 1 : 0,
      failedOrRetainedCount: effectiveStatus === 'Failed' ? 1 : 0,
      tasks: [
        {
          id: uid('dtsk'),
          recordId: rec.id,
          customerId: rec.customerId,
          customerName: ev.customerName,
          assetName: ev.assetName,
          downstreamNames: ev.downstreamAssets.map((a) => a.name),
          status: effectiveStatus,
          statusHistory: [effectiveStatus],
          reason: ev.matchingHold ? ev.blockReason : `Simulated task created with status "${effectiveStatus}"`,
          updatedAt: nowIso(),
        },
      ],
    };
    draft.deletionJobs.unshift(job);
    draft.retentionLogs.unshift({
      id: uid('rlog'),
      jobId: job.id,
      at: nowIso(),
      level: effectiveStatus === 'Completed' ? 'ok' : effectiveStatus === 'Blocked by legal hold' ? 'warn' : 'info',
      message: `[SIMULATED] Task for ${ev.customerName} (${ev.assetName}) set to ${effectiveStatus}`,
    });
    return cloneValue(job);
  });
}

export async function advanceDeletionTaskStatus(jobId, taskId, nextStatus) {
  if (!DELETION_STATUSES.includes(nextStatus)) {
    throw new Error(`Invalid status: ${nextStatus}`);
  }
  return updateState((draft) => {
    const job = draft.deletionJobs.find((j) => j.id === jobId);
    if (!job) throw new Error('Job not found');
    const task = job.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error('Task not found');

    const hasHold = draft.holds.some((h) => h.customerId === task.customerId);
    if (hasHold && nextStatus !== 'Blocked by legal hold') {
      task.status = 'Blocked by legal hold';
      task.reason = 'Blocked by active legal hold';
    } else {
      task.status = nextStatus;
      task.statusHistory = [...(task.statusHistory || []), nextStatus];
      task.updatedAt = nowIso();
      if (nextStatus === 'Completed') {
        const rec = draft.retentionRecords.find((r) => r.id === task.recordId);
        if (rec) rec.deleted = true;
        task.reason = 'Simulated deletion verified and marked Completed';
      }
    }

    job.completedCount = job.tasks.filter((t) => t.status === 'Completed').length;
    job.blockedCount = job.tasks.filter((t) => t.status === 'Blocked by legal hold').length;
    job.failedOrRetainedCount = job.tasks.filter((t) => t.status === 'Failed').length;

    draft.retentionLogs.unshift({
      id: uid('rlog'),
      jobId: job.id,
      at: nowIso(),
      level: task.status === 'Completed' ? 'ok' : task.status === 'Blocked by legal hold' ? 'warn' : 'info',
      message: `[SIMULATED] Task ${task.id} (${task.customerName}) transitioned to ${task.status}`,
    });
    appendAudit(draft, 'retention.task_updated', `${task.customerName} -> ${task.status}`);
    return cloneValue(task);
  });
}
