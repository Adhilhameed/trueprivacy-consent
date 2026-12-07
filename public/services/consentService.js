/**
 * Consent Management & Lineage Impact Simulation service.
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
import { computeNodeTrace } from './lineageService.js';
import { triggerMatchingWorkflowsInDraft } from './workflowService.js';

export async function listCustomers() {
  const s = await getState();
  return cloneValue(s.customers);
}

export async function listConsents(customerId = '') {
  const s = await getState();
  return cloneValue(
    s.consents.filter((c) => !customerId || c.customerId === customerId)
  );
}

export async function listWithdrawals() {
  const s = await getState();
  return cloneValue(s.withdrawals);
}

export async function checkConsent(customerId, purposeId) {
  assertRequired(customerId, 'Customer');
  assertRequired(purposeId, 'Purpose / Activity');

  return updateState((draft) => {
    const cust = draft.customers.find((c) => c.id === customerId);
    if (!cust) throw new Error('Unknown customer');
    const pa = draft.processingActivities.find((p) => p.id === purposeId);
    if (!pa) throw new Error('Unknown processing activity');

    let decision;
    if (pa.legalBasis !== 'consent') {
      decision = {
        allowed: true,
        reason: `legal_basis_${pa.legalBasis}`,
        legal_basis: pa.legalBasis,
      };
    } else {
      const active = draft.consents.find(
        (c) => c.customerId === customerId && c.purposeId === purposeId && c.status === 'granted'
      );
      if (active) {
        decision = {
          allowed: true,
          reason: 'consent_granted',
          legal_basis: 'consent',
        };
      } else {
        const prior = draft.consents.some(
          (c) => c.customerId === customerId && c.purposeId === purposeId
        );
        decision = {
          allowed: false,
          reason: prior ? 'withdrawn' : 'no_consent',
          legal_basis: null,
        };
      }
    }

    draft.stats.checks += 1;
    if (!decision.allowed) draft.stats.denied += 1;

    return {
      ...decision,
      purpose: purposeId,
      purpose_name: pa.name,
      customer_id: customerId,
      decision_id: uid('dec'),
      decided_at: nowIso(),
      simulated: true,
    };
  });
}

export async function grantConsent(customerId, purposeId, channel = 'dashboard') {
  assertRequired(customerId, 'Customer');
  assertRequired(purposeId, 'Purpose / Activity');

  return updateState((draft) => {
    const cust = draft.customers.find((c) => c.id === customerId);
    if (!cust) throw new Error('Unknown customer');
    const pa = draft.processingActivities.find((p) => p.id === purposeId);
    if (!pa) throw new Error('Unknown processing activity');

    const existing = draft.consents.find(
      (c) => c.customerId === customerId && c.purposeId === purposeId
    );

    let record;
    if (existing) {
      existing.status = 'granted';
      existing.version = pa.version;
      existing.channel = channel;
      existing.at = nowIso();
      record = existing;
    } else {
      record = {
        id: uid('cns'),
        customerId,
        purposeId,
        purposeName: pa.name,
        status: 'granted',
        version: pa.version,
        channel,
        at: nowIso(),
      };
      draft.consents.push(record);
    }

    appendAudit(draft, 'consent.granted', `${cust.name} (${customerId}) / ${pa.name}`);
    return cloneValue(record);
  });
}

/**
 * Simulates consent withdrawal without automatically deleting records.
 * Traces affected flows, CRM/marketing/external vendors, and triggers matching workflows.
 */
export async function withdrawConsent(customerId, purposeId) {
  assertRequired(customerId, 'Customer');
  assertRequired(purposeId, 'Purpose / Activity');

  return updateState((draft) => {
    const cust = draft.customers.find((c) => c.id === customerId);
    if (!cust) throw new Error('Unknown customer');
    const pa = draft.processingActivities.find((p) => p.id === purposeId);
    if (!pa) throw new Error('Unknown processing activity');
    if (pa.legalBasis !== 'consent') {
      throw new Error(`"${pa.name}" uses legal basis "${pa.legalBasis}" and cannot be withdrawn via consent`);
    }

    const active = draft.consents.find(
      (c) => c.customerId === customerId && c.purposeId === purposeId && c.status === 'granted'
    );
    if (!active) {
      throw new Error(`No active consent found for ${cust.name} on "${pa.name}"`);
    }

    // 1. Update consent status to withdrawn (records are NOT automatically deleted)
    active.status = 'withdrawn';
    active.at = nowIso();

    // 2. Find directly associated flows and downstream assets/vendors
    const directFlows = draft.dataFlows.filter((f) => f.processingActivityId === pa.id);
    const simpleEdges = draft.dataFlows.map((f) => ({ from: f.sourceSystemId, to: f.destinationSystemId }));

    const affectedAssetIds = new Set();
    directFlows.forEach((f) => {
      affectedAssetIds.add(f.sourceSystemId);
      affectedAssetIds.add(f.destinationSystemId);
      const trace = computeNodeTrace(simpleEdges, f.destinationSystemId);
      trace.downstream.forEach((nid) => affectedAssetIds.add(nid));
    });

    const affectedAssets = draft.assets.filter((a) => affectedAssetIds.has(a.id));
    const affectedVendors = draft.vendors.filter(
      (v) =>
        (v.purposeIds || []).includes(pa.id) ||
        affectedAssets.some((a) => a.vendorId === v.id)
    );

    const hasHold = draft.holds.some((h) => h.customerId === customerId);

    // Build per-asset tasks (respecting retainSystems and legal holds, never auto-deleting)
    const tasks = affectedAssets
      .filter((a) => a.lineageColumn !== 'collection')
      .map((a) => {
        const retainRule = pa.retainSystems?.[a.id];
        if (hasHold) {
          return {
            id: uid('tsk'),
            systemId: a.id,
            systemName: a.name,
            status: 'retained',
            verification: 'verified',
            reason: 'Active legal hold prevents deletion; processing paused',
            updatedAt: nowIso(),
          };
        }
        if (retainRule) {
          return {
            id: uid('tsk'),
            systemId: a.id,
            systemName: a.name,
            status: 'retained',
            verification: 'verified',
            reason: retainRule,
            updatedAt: nowIso(),
          };
        }
        const vendor = a.vendorId ? draft.vendors.find((v) => v.id === a.vendorId) : null;
        return {
          id: uid('tsk'),
          systemId: a.id,
          systemName: a.name,
          status: vendor && !vendor.connected ? 'failed' : 'acknowledged',
          verification: 'pending_review',
          reason:
            vendor && !vendor.connected
              ? 'External vendor has no API connector — manual stop notice required'
              : 'Stop-processing signal sent (records preserved pending retention review)',
          updatedAt: nowIso(),
        };
      });

    // 3. Trigger matching "Consent withdrawn" custom workflows
    const wfExecutions = triggerMatchingWorkflowsInDraft(draft, 'Consent withdrawn', {
      customerId,
      processingActivityId: pa.id,
      purposeName: pa.name,
      downstreamNames: affectedAssets.map((a) => a.name),
      externalVendors: affectedVendors,
      hasLegalHold: hasHold,
      consentRequired: true,
      isHighRisk: directFlows.some((f) => f.riskLevel === 'high'),
      summary: `${cust.name} withdrew consent for "${pa.name}" (${directFlows.length} flows, ${affectedVendors.length} vendors)`,
    });

    const withdrawal = {
      id: uid('wd'),
      customerId,
      customerName: cust.name,
      purposeId: pa.id,
      purposeName: pa.name,
      createdAt: nowIso(),
      autoDeleted: false,
      note: 'Consent marked withdrawn. Customer records are preserved (not automatically deleted) while downstream stop-processing workflows execute.',
      impactedFlows: directFlows.map((f) => ({
        id: f.id,
        sourceName: draft.assets.find((a) => a.id === f.sourceSystemId)?.name || f.sourceSystemId,
        destinationName: draft.assets.find((a) => a.id === f.destinationSystemId)?.name || f.destinationSystemId,
        classification: f.classification,
        transferMethod: f.transferMethod,
      })),
      impactedAssets: affectedAssets.map((a) => ({ id: a.id, name: a.name, classification: a.classification })),
      impactedVendors: affectedVendors.map((v) => ({ id: v.id, name: v.name, connected: v.connected })),
      tasks,
      workflowExecutions: wfExecutions.map((e) => ({
        id: e.id,
        workflowName: e.workflowName,
        result: e.result,
        failureReason: e.failureReason,
        steps: e.steps,
      })),
    };

    draft.withdrawals.unshift(withdrawal);
    appendAudit(
      draft,
      'consent.withdrawn',
      `${cust.name} (${customerId}) withdrew "${pa.name}" -> ${withdrawal.impactedFlows.length} flows & ${withdrawal.impactedVendors.length} vendors impacted (no auto-delete)`
    );

    return cloneValue(withdrawal);
  });
}

export async function retryWithdrawalTask(withdrawalId, taskId) {
  return updateState((draft) => {
    const wd = draft.withdrawals.find((w) => w.id === withdrawalId);
    if (!wd) throw new Error('Withdrawal not found');
    const task = wd.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error('Task not found');
    task.status = 'acknowledged';
    task.verification = 'verified';
    task.reason = 'Simulated manual verification / retry acknowledged';
    task.updatedAt = nowIso();
    appendAudit(draft, 'withdrawal.retry', `${wd.id} -> ${task.systemName}`);
    return cloneValue(task);
  });
}

export async function getConsentPurposeSummary() {
  const s = await getState();
  const consentActivities = s.processingActivities.filter((p) => p.legalBasis === 'consent');
  return consentActivities.map((pa) => {
    const granted = s.consents.filter((c) => c.purposeId === pa.id && c.status === 'granted').length;
    const withdrawn = s.consents.filter((c) => c.purposeId === pa.id && c.status === 'withdrawn').length;
    const linkedFlows = s.dataFlows.filter((f) => f.processingActivityId === pa.id);
    const pct = s.customers.length ? Math.round((granted / s.customers.length) * 100) : 0;
    return {
      purposeId: pa.id,
      name: pa.name,
      granted,
      withdrawn,
      totalCustomers: s.customers.length,
      pct,
      flowCount: linkedFlows.length,
      flows: linkedFlows.map((f) => ({
        id: f.id,
        label: `${s.assets.find((a) => a.id === f.sourceSystemId)?.name || f.sourceSystemId} → ${s.assets.find((a) => a.id === f.destinationSystemId)?.name || f.destinationSystemId}`,
        classification: f.classification,
      })),
    };
  });
}
