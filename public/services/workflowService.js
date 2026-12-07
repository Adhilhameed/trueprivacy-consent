/**
 * Custom Workflow Builder & Execution Engine (Frontend Simulation).
 * Evaluates triggers, conditions, and actions against local demo state.
 */

import {
  getState,
  updateState,
  uid,
  nowIso,
  assertRequired,
  appendAudit,
  cloneValue,
} from './store.js';

export const WORKFLOW_TRIGGERS = [
  'Discovery completed',
  'New data asset discovered',
  'Consent withdrawn',
  'Retention expired',
  'New vendor relationship',
  'Data subject deletion request',
];

export const WORKFLOW_ACTIONS = [
  'Update processing activity',
  'Notify administrator',
  'Request approval',
  'Identify downstream systems',
  'Create deletion task',
  'Simulate external API call',
  'Verify deletion',
  'Update workflow status',
];

export const WORKFLOW_CONDITIONS = [
  { id: 'always', label: 'Always execute' },
  { id: 'if_external_vendor', label: 'If external vendor is involved' },
  { id: 'if_no_legal_hold', label: 'If no active legal hold' },
  { id: 'if_legal_hold', label: 'If active legal hold exists' },
  { id: 'if_high_risk', label: 'If high-risk data or flow' },
  { id: 'if_consent_required', label: 'If consent is required' },
  { id: 'if_unverified', label: 'If unverified or missing legal basis' },
];

export async function listWorkflows() {
  const s = await getState();
  return cloneValue(s.workflows);
}

export async function listWorkflowExecutions() {
  const s = await getState();
  return cloneValue(s.workflowExecutions);
}

export async function createWorkflow(payload) {
  assertRequired(payload?.name, 'Workflow name');
  assertRequired(payload?.trigger, 'Trigger');
  if (!Array.isArray(payload.steps) || payload.steps.length === 0) {
    throw new Error('At least one workflow step is required');
  }

  return updateState((draft) => {
    const wf = {
      id: uid('wf'),
      name: payload.name.trim(),
      description: (payload.description || '').trim(),
      trigger: payload.trigger,
      enabled: payload.enabled !== false,
      steps: payload.steps.map((st, idx) => ({
        id: st.id || `st_${idx + 1}`,
        action: st.action,
        condition: st.condition || 'always',
        label: (st.label || st.action).trim(),
      })),
      createdAt: nowIso(),
    };
    draft.workflows.unshift(wf);
    appendAudit(draft, 'workflow.created', `${wf.name} (Trigger: ${wf.trigger})`);
    return cloneValue(wf);
  });
}

export async function toggleWorkflow(workflowId) {
  return updateState((draft) => {
    const wf = draft.workflows.find((w) => w.id === workflowId);
    if (!wf) throw new Error('Workflow not found');
    wf.enabled = !wf.enabled;
    appendAudit(draft, 'workflow.toggled', `${wf.name} -> ${wf.enabled ? 'Enabled' : 'Disabled'}`);
    return cloneValue(wf);
  });
}

export async function deleteWorkflow(workflowId) {
  return updateState((draft) => {
    const idx = draft.workflows.findIndex((w) => w.id === workflowId);
    if (idx < 0) throw new Error('Workflow not found');
    const [removed] = draft.workflows.splice(idx, 1);
    appendAudit(draft, 'workflow.deleted', removed.name);
    return { ok: true };
  });
}

function evaluateCondition(condition, ctx) {
  switch (condition) {
    case 'always':
    case undefined:
      return true;
    case 'if_external_vendor':
      return Boolean(ctx.externalVendors?.length || ctx.hasExternalVendor);
    case 'if_no_legal_hold':
      return !ctx.hasLegalHold;
    case 'if_legal_hold':
      return Boolean(ctx.hasLegalHold);
    case 'if_high_risk':
      return Boolean(ctx.isHighRisk);
    case 'if_consent_required':
      return Boolean(ctx.consentRequired);
    case 'if_unverified':
      return Boolean(ctx.hasUnverified);
    default:
      return true;
  }
}

/**
 * Pure draft-level execution engine so other services can trigger workflows atomically within a store mutation.
 */
export function executeWorkflowInDraft(draft, workflow, context = {}) {
  const ctx = {
    downstreamNames: context.downstreamNames || [],
    externalVendors: context.externalVendors || [],
    hasExternalVendor: Boolean(context.hasExternalVendor || (context.externalVendors && context.externalVendors.length > 0)),
    hasLegalHold: Boolean(context.hasLegalHold),
    isHighRisk: Boolean(context.isHighRisk),
    consentRequired: Boolean(context.consentRequired),
    hasUnverified: Boolean(context.hasUnverified),
    customerId: context.customerId || null,
    purposeName: context.purposeName || null,
    summary: context.summary || `${workflow.trigger} simulated execution`,
    ...context,
  };

  const stepResults = [];
  let hasFailure = false;
  let hasBlock = false;
  let failureReason = null;

  for (const step of workflow.steps) {
    const matched = evaluateCondition(step.condition, ctx);
    if (!matched) {
      stepResults.push({
        id: step.id,
        action: step.action,
        condition: step.condition,
        label: step.label,
        status: 'skipped',
        detail: `Condition "${step.condition}" evaluated to false`,
        timestamp: nowIso(),
      });
      continue;
    }

    let status = 'completed';
    let detail = `Simulated "${step.action}" completed`;

    if (step.action === 'Identify downstream systems') {
      const list = ctx.downstreamNames.length ? ctx.downstreamNames.join(', ') : 'None identified';
      detail = `Traced downstream assets: ${list}`;
    } else if (step.action === 'Update processing activity') {
      if (ctx.processingActivityId) {
        const pa = draft.processingActivities.find((p) => p.id === ctx.processingActivityId);
        if (pa) {
          pa.updatedAt = nowIso();
          detail = `Updated RoPA activity "${pa.name}" (${pa.status})`;
        }
      } else {
        detail = 'Refreshed linked RoPA activity metadata (simulated)';
      }
    } else if (step.action === 'Notify administrator') {
      detail = `Administrator alert queued: ${ctx.summary}`;
      appendAudit(draft, 'workflow.notify_admin', `${workflow.name}: ${ctx.summary}`);
    } else if (step.action === 'Request approval') {
      detail = 'Approval request recorded for Privacy Officer review (simulated)';
    } else if (step.action === 'Create deletion task') {
      if (ctx.hasLegalHold) {
        status = 'blocked';
        hasBlock = true;
        failureReason = failureReason || 'Blocked by active legal hold';
        detail = 'Deletion task creation blocked by legal hold';
      } else {
        detail = `Simulated deletion task queued (${ctx.downstreamNames.length || 1} target scope)`;
      }
    } else if (step.action === 'Simulate external API call') {
      const unconnected = (ctx.externalVendors || []).filter((v) => v && v.connected === false);
      if (unconnected.length > 0) {
        status = 'failed';
        hasFailure = true;
        failureReason = `External API unavailable for manual vendor: ${unconnected.map((v) => v.name).join(', ')}`;
        detail = failureReason;
      } else {
        const names = (ctx.externalVendors || []).map((v) => v.name || v).join(', ') || 'Connected vendors';
        detail = `Simulated HTTPS suppression/sync API call acknowledged by ${names}`;
      }
    } else if (step.action === 'Verify deletion') {
      if (ctx.hasLegalHold) {
        status = 'blocked';
        hasBlock = true;
        detail = 'Verification skipped — records retained due to legal hold';
      } else {
        detail = 'Simulated post-action verification check passed (0 residual test records)';
      }
    } else if (step.action === 'Update workflow status') {
      detail = hasFailure
        ? 'Workflow finalized with partial failures'
        : hasBlock
          ? 'Workflow finalized with legal hold block'
          : 'Workflow execution completed successfully';
    }

    stepResults.push({
      id: step.id,
      action: step.action,
      condition: step.condition,
      label: step.label,
      status,
      detail,
      timestamp: nowIso(),
    });
  }

  const finalResult = hasFailure ? 'Partial / Failed' : hasBlock ? 'Blocked by Hold' : 'Completed (Simulated)';
  const execution = {
    id: uid('wfe'),
    workflowId: workflow.id,
    workflowName: workflow.name,
    trigger: workflow.trigger,
    executedAt: nowIso(),
    result: finalResult,
    failureReason,
    contextSummary: ctx.summary,
    steps: stepResults,
  };

  draft.workflowExecutions.unshift(execution);
  if (draft.workflowExecutions.length > 100) draft.workflowExecutions.length = 100;
  appendAudit(draft, 'workflow.executed', `${workflow.name} [${workflow.trigger}] -> ${finalResult}`);
  return execution;
}

export function triggerMatchingWorkflowsInDraft(draft, triggerName, context = {}) {
  const matching = draft.workflows.filter((w) => w.enabled && w.trigger === triggerName);
  return matching.map((wf) => executeWorkflowInDraft(draft, wf, context));
}

export async function runWorkflowManually(workflowId, context = {}) {
  return updateState((draft) => {
    const wf = draft.workflows.find((w) => w.id === workflowId);
    if (!wf) throw new Error('Workflow not found');

    // Enrich default context from live state if caller didn't pass one
    const enriched = {
      downstreamNames: context.downstreamNames || draft.assets.filter((a) => a.lineageColumn !== 'collection').slice(0, 4).map((a) => a.name),
      externalVendors: context.externalVendors || draft.vendors.filter((v) => v.connected).slice(0, 2),
      hasLegalHold: context.hasLegalHold ?? false,
      isHighRisk: context.isHighRisk ?? draft.dataFlows.some((f) => f.riskLevel === 'high'),
      consentRequired: context.consentRequired ?? true,
      hasUnverified: context.hasUnverified ?? draft.dataFlows.some((f) => f.verificationStatus !== 'Verified'),
      summary: context.summary || `Manual test run of "${wf.name}"`,
      ...context,
    };

    const exec = executeWorkflowInDraft(draft, wf, enriched);
    return cloneValue(exec);
  });
}
