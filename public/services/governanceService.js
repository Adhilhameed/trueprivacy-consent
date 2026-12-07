/**
 * Governance Service: Home KPIs, DSAR Requests, Vendors, Assessments, Incidents, Integrations & Audit Log.
 * Backs existing TruePrivacy modules with the centralized localStorage data layer.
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
import { triggerMatchingWorkflowsInDraft } from './workflowService.js';
import { buildConsentArtifact } from './consentService.js';

const DAY = 864e5;
const HR = 36e5;
const SLA = { access: 30, correction: 30, erasure: 30, grievance: 15 };

function computeVendorView(v, activities) {
  const allowed = new Set(
    (v.purposeIds || []).flatMap((pid) => {
      const pa = activities.find((p) => p.id === pid);
      return pa ? pa.dataCategories : [];
    })
  );
  const sensitive = ['pan', 'aadhaar', 'dob', 'date_of_birth', 'income'];
  const shared = v.dataShared || [];
  const days = Math.round((new Date(v.assessment?.expiresAt || Date.now()) - Date.now()) / DAY);
  const excess = shared.filter((f) => {
    const low = f.toLowerCase();
    return low === 'date_of_birth' || low === 'dob'
      ? !(v.purposeIds || []).includes('pa_credit')
      : false;
  });
  const sensCount = shared.filter((f) => sensitive.some((t) => f.toLowerCase().includes(t))).length;
  const pts =
    excess.length * 2 +
    (sensCount >= 2 ? 2 : sensCount) +
    (days < 0 ? 2 : days < 30 ? 1 : 0) +
    ((v.assessment?.score || 0) < 60 ? 2 : (v.assessment?.score || 0) < 75 ? 1 : 0);

  return {
    ...cloneValue(v),
    excess,
    daysToExpiry: days,
    risk: pts >= 4 ? 'high' : pts >= 2 ? 'medium' : 'low',
    allowedCategories: [...allowed],
  };
}

export async function getHomeSummary() {
  const s = await getState();
  const vv = s.vendors.map((v) => computeVendorView(v, s.processingActivities));
  const unmappedFlows = s.dataFlows.filter((f) => !f.purpose || f.legalBasis === 'none');
  const unverifiedFlows = s.dataFlows.filter((f) => f.verificationStatus !== 'Verified');
  const openReq = s.requests.filter((r) => r.status !== 'completed');
  const dueSoon = openReq.filter((r) => new Date(r.dueAt) - Date.now() < 3 * DAY);
  const highRiskVendors = vv.filter((v) => v.risk === 'high');
  const expiringVendors = vv.filter((v) => v.daysToExpiry < 30);
  const openInc = s.incidents
    .filter((i) => i.status !== 'closed')
    .map((i) => ({
      ...i,
      hoursLeft: Math.round((new Date(i.regulatorDeadline) - Date.now()) / HR),
    }));

  const tasks = s.withdrawals.flatMap((w) => w.tasks || []);
  const failedTasks = tasks.filter((t) => t.status === 'failed').length;
  const pendingWithdrawals = s.withdrawals.filter((w) =>
    (w.tasks || []).some((t) => t.status === 'failed' || t.verification === 'pending_review')
  ).length;

  const actions = [];
  openInc
    .filter((i) => i.status !== 'notified')
    .forEach((i) =>
      actions.push({
        level: 'danger',
        n: 7,
        title: 'Privacy incident needs a regulator notice',
        detail: `${i.title}. ${i.hoursLeft}h left.`,
        route: 'incidents',
        cta: 'Open incident',
      })
    );
  if (unmappedFlows.length) {
    actions.push({
      level: 'warn',
      n: unmappedFlows.length,
      title: `${unmappedFlows.length} data flow(s) lack an approved purpose`,
      detail: 'Review unmapped or inferred flows in Data Lineage & RoPA.',
      route: 'lineage',
      cta: 'Inspect Lineage',
    });
  }
  if (unverifiedFlows.length) {
    actions.push({
      level: 'warn',
      n: unverifiedFlows.length,
      title: `${unverifiedFlows.length} unverified lineage relationships`,
      detail: 'Verify discovered or inferred relationships across banking systems.',
      route: 'lineage',
      cta: 'Verify Flows',
    });
  }
  if (!s.discoveryCatalog?.lastSyncAt) {
    actions.push({
      level: 'info',
      n: s.discoveryCatalog?.items?.length || 0,
      title: 'Discovery scan results ready to sync',
      detail: 'AWS S3 Data Warehouse and other assets have pending simulated discovery fields.',
      route: 'inventory',
      cta: 'Sync Discovery',
    });
  }
  if (dueSoon.length) {
    actions.push({
      level: 'info',
      n: dueSoon.length,
      title: `${dueSoon.length} DSAR request(s) due within 3 days`,
      detail: 'Verify and complete open privacy requests.',
      route: 'requests',
      cta: 'Open requests',
    });
  }
  if (highRiskVendors.length || expiringVendors.length) {
    actions.push({
      level: 'info',
      n: highRiskVendors.length + expiringVendors.length,
      title: `${highRiskVendors.length} high-risk vendors, ${expiringVendors.length} assessments expiring`,
      detail: highRiskVendors.map((v) => v.name).join(', ') || 'Review vendor assessments.',
      route: 'vendors',
      cta: 'Review vendors',
    });
  }

  const perPurpose = s.processingActivities
    .filter((p) => p.legalBasis === 'consent')
    .map((p) => ({
      id: p.id,
      name: p.name,
      pct: s.customers.length
        ? Math.round(
            (100 * s.consents.filter((c) => c.purposeId === p.id && c.status === 'granted').length) /
              s.customers.length
          )
        : 0,
    }));

  const posture = Math.max(
    0,
    100 -
      unmappedFlows.length * 6 -
      unverifiedFlows.length * 4 -
      failedTasks * 4 -
      dueSoon.length * 3 -
      highRiskVendors.length * 4 -
      openInc.length * 6
  );

  return {
    mockDataEnabled: Boolean(s.mockDataEnabled),
    dataStores: s.assets.length,
    totalFlows: s.dataFlows.length,
    unmappedCount: unmappedFlows.length,
    unverifiedCount: unverifiedFlows.length,
    activeConsents: s.consents.filter((c) => c.status === 'granted').length,
    checks: s.stats.checks,
    denied: s.stats.denied,
    withdrawalsPending: pendingWithdrawals,
    failedTasks,
    openIncidents: openInc.length,
    openRequests: openReq.length,
    posture,
    perPurpose,
    actions,
    latestWithdrawal: s.withdrawals[0] || null,
    vendors: vv.sort((a, b) => ['low', 'medium', 'high'].indexOf(b.risk) - ['low', 'medium', 'high'].indexOf(a.risk)).slice(0, 4),
    requests: openReq.slice().sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt)).slice(0, 4),
    retention: {
      policies: s.retentionPolicies.length,
      holds: s.holds.length,
      jobsRun: s.deletionJobs.length,
    },
    incident: openInc[0] || null,
    workflowExecutions: s.workflowExecutions.length,
  };
}

export async function listRequests() {
  const s = await getState();
  return cloneValue(s.requests);
}

export async function createRequest({ customerId, type, channel, note }) {
  assertRequired(customerId, 'Customer');
  if (!SLA[type]) throw new Error('Unknown request type');

  return updateState((draft) => {
    const cust = draft.customers.find((c) => c.id === customerId);
    if (!cust) throw new Error('Unknown customer');
    const created = nowIso();
    const due = new Date(Date.now() + SLA[type] * DAY).toISOString();
    const req = {
      id: uid('REQ'),
      customerId,
      type,
      channel: channel || 'web',
      note: (note || '').trim(),
      status: 'received',
      createdAt: created,
      dueAt: due,
      timeline: [{ step: 'received', at: created }],
      result: null,
    };
    draft.requests.unshift(req);
    appendAudit(draft, `request.${type}`, `${cust.name} (${customerId}) via ${req.channel}`);

    if (type === 'erasure') {
      triggerMatchingWorkflowsInDraft(draft, 'Data subject deletion request', {
        customerId,
        hasLegalHold: draft.holds.some((h) => h.customerId === customerId),
        downstreamNames: draft.assets.filter((a) => a.lineageColumn !== 'collection').map((a) => a.name),
        externalVendors: draft.vendors,
        summary: `Erasure DSAR received for ${cust.name} (${req.id})`,
      });
    }

    return cloneValue(req);
  });
}

export async function advanceRequest(requestId) {
  const NEXT = { received: 'verified', verified: 'in_progress', in_progress: 'completed' };
  return updateState((draft) => {
    const r = draft.requests.find((x) => x.id === requestId);
    if (!r) throw new Error('Request not found');
    const nx = NEXT[r.status];
    if (!nx) throw new Error('Request is already completed');

    r.status = nx;
    r.timeline.push({ step: nx, at: nowIso() });

    if (nx === 'completed') {
      if (r.type === 'erasure') {
        const hasHold = draft.holds.find((h) => h.customerId === r.customerId);
        let deleted = 0;
        let kept = 0;
        const reasons = new Set();

        draft.retentionRecords
          .filter((rec) => rec.customerId === r.customerId && !rec.deleted)
          .forEach((rec) => {
            if (hasHold) {
              kept++;
              reasons.add(`Legal hold: ${hasHold.reason}`);
            } else if (rec.hasActiveLoanContract) {
              kept++;
              reasons.add('Loan Contract & Core Ledger rule (7 years)');
            } else {
              rec.deleted = true;
              deleted++;
            }
          });

        r.result = { deleted, kept, reasons: [...reasons] };
      } else if (r.type === 'access') {
        const custConsents = draft.consents.filter((c) => c.customerId === r.customerId);
        r.result = {
          records: Math.max(custConsents.length, draft.retentionRecords.filter((x) => x.customerId === r.customerId).length),
          systems: draft.assets.filter((a) => a.lineageColumn !== 'collection').length,
        };
      }
    }

    appendAudit(draft, `request.${nx}`, `${r.id} (${r.type})`);
    return cloneValue(r);
  });
}

export async function listVendors() {
  const s = await getState();
  return s.vendors.map((v) => computeVendorView(v, s.processingActivities));
}

export async function createVendor({ name, dataShared, purposeIds, connected }) {
  assertRequired(name, 'Vendor name');
  return updateState((draft) => {
    const cleanName = name.trim();
    const vid = uid('ven');
    const assetId = uid('asset');
    const shared = normalizeList(dataShared);
    const pIds = normalizeList(purposeIds);

    const vendor = {
      id: vid,
      name: cleanName,
      assetId,
      purposeIds: pIds,
      dataShared: shared,
      connected: Boolean(connected),
      assessment: { score: 50, expiresAt: new Date(Date.now() - DAY).toISOString() },
    };
    draft.vendors.push(vendor);

    draft.assets.push({
      id: assetId,
      name: cleanName,
      type: 'External Vendor',
      lineageColumn: 'recipient',
      tier: 0,
      classification: 'External',
      owner: `${cleanName} (3rd Party)`,
      environment: 'External',
      dataCategories: shared,
      fields: shared,
      discoveredFields: [],
      recordCount: 0,
      discoveryStatus: 'Manually Added',
      purposeId: pIds[0] || null,
      vendorId: vid,
      lastDiscoveredAt: nowIso(),
      notes: 'Added via Vendor Inventory.',
    });

    appendAudit(draft, 'vendor.added', cleanName);
    triggerMatchingWorkflowsInDraft(draft, 'New vendor relationship', {
      externalVendors: [vendor],
      downstreamNames: [cleanName],
      isHighRisk: true,
      summary: `New external vendor onboarded: ${cleanName}`,
    });

    return computeVendorView(vendor, draft.processingActivities);
  });
}

export async function assessVendor(vendorId, score, months = 12) {
  const num = Number(score);
  if (Number.isNaN(num) || num < 0 || num > 100) {
    throw new Error('Score must be between 0 and 100');
  }
  return updateState((draft) => {
    const v = draft.vendors.find((x) => x.id === vendorId);
    if (!v) throw new Error('Vendor not found');
    v.assessment = {
      score: num,
      expiresAt: new Date(Date.now() + (Number(months) || 12) * 30 * DAY).toISOString(),
    };
    appendAudit(draft, 'vendor.assessed', `${v.name}: ${num}/100`);
    return computeVendorView(v, draft.processingActivities);
  });
}

export async function listIncidents() {
  const s = await getState();
  return cloneValue(s.incidents);
}

export async function createIncident({ title, vendorId, affected, owner, categories }) {
  assertRequired(title, 'Incident title');
  return updateState((draft) => {
    const v = draft.vendors.find((x) => x.id === vendorId) || null;
    const detectedAt = nowIso();
    const inc = {
      id: uid('INC'),
      title: title.trim(),
      vendorId: v ? v.id : null,
      vendorName: v ? v.name : null,
      systemIds: v && v.assetId ? [v.assetId] : [],
      categories: normalizeList(categories).length ? normalizeList(categories) : v ? [...v.dataShared] : ['Identity'],
      affected: Math.max(0, Number(affected) || 0),
      owner: (owner || 'DPO Office').trim(),
      status: 'detected',
      detectedAt,
      regulatorDeadline: new Date(Date.now() + 72 * HR).toISOString(),
      timeline: [{ step: 'detected', at: detectedAt }],
    };
    draft.incidents.unshift(inc);
    appendAudit(draft, 'incident.detected', inc.title);
    return cloneValue(inc);
  });
}

export async function advanceIncident(incidentId) {
  const NEXTI = { detected: 'triaged', triaged: 'notified', notified: 'closed' };
  return updateState((draft) => {
    const i = draft.incidents.find((x) => x.id === incidentId);
    if (!i) throw new Error('Incident not found');
    const nx = NEXTI[i.status];
    if (!nx) throw new Error('Incident is already closed');
    i.status = nx;
    i.timeline.push({ step: nx, at: nowIso() });
    appendAudit(draft, `incident.${nx}`, i.id);
    return cloneValue(i);
  });
}

export async function listIntegrations() {
  const s = await getState();
  return cloneValue(s.integrations);
}

export async function listAuditLog() {
  const s = await getState();
  return cloneValue(s.audit);
}

export async function getPortalData(customerId) {
  const s = await getState();
  const c = s.customers.find((x) => x.id === customerId);
  if (!c) throw new Error('Unknown customer');

  const permissions = s.processingActivities.map((pa) => {
    const mine = s.consents.filter((x) => x.customerId === c.id && x.purposeId === pa.id);
    const active = mine.find((x) => x.status === 'granted');
    const latest = mine[mine.length - 1] || null;
    const status =
      pa.legalBasis !== 'consent'
        ? 'required'
        : active
          ? 'granted'
          : mine.length
            ? 'withdrawn'
            : 'none';
    const sysNames = (pa.assetIds || []).map((aid) => s.assets.find((a) => a.id === aid)?.name || aid);
    return {
      purposeId: pa.id,
      name: pa.name,
      purpose: pa.purpose,
      legalBasis: pa.legalBasis,
      version: pa.version,
      status,
      systems: sysNames,
      consentId: latest?.id || null,
      artifact: latest ? buildConsentArtifact(latest, c, pa) : null,
    };
  });

  return {
    customer: cloneValue(c),
    permissions,
    requests: cloneValue(s.requests.filter((r) => r.customerId === c.id)),
  };
}

export async function listDpiaAssessments() {
  const s = await getState();
  return cloneValue(s.assessments || []);
}

export async function createDpiaAssessment({
  title,
  assetId,
  processesSensitive = false,
  externalVendor = false,
  crossBorder = false,
  automatedDecision = false,
  controlsVerified = false,
}) {
  assertRequired(title, 'Assessment title');
  return updateState((draft) => {
    const asset = draft.assets.find((a) => a.id === assetId) || null;
    let score = 15;
    if (processesSensitive) score += 30;
    if (externalVendor) score += 25;
    if (crossBorder) score += 20;
    if (automatedDecision) score += 15;
    if (controlsVerified) score = Math.max(10, score - 15);
    score = Math.min(100, score);

    const inherentRisk =
      score >= 75 ? 'Critical risk' : score >= 55 ? 'High' : score >= 35 ? 'Medium' : 'Low';
    const recommendation =
      score >= 55
        ? 'DPO sign-off & encryption safeguards required before transfer'
        : 'Standard monitoring & periodic retention check';

    const assessment = {
      id: uid('dpia'),
      name: title.trim(),
      assetId: asset ? asset.id : null,
      assetName: asset ? asset.name : 'General Workspace',
      responses: {
        processesSensitive: Boolean(processesSensitive),
        externalVendor: Boolean(externalVendor),
        crossBorder: Boolean(crossBorder),
        automatedDecision: Boolean(automatedDecision),
        controlsVerified: Boolean(controlsVerified),
      },
      score,
      risk: inherentRisk,
      recommendation,
      status: score >= 55 ? 'DPO Review Required' : 'Approved',
      createdAt: nowIso(),
    };

    if (!Array.isArray(draft.assessments)) draft.assessments = [];
    draft.assessments.unshift(assessment);
    if (asset) {
      asset.assessmentRisk = inherentRisk;
    }

    appendAudit(draft, 'dpia.created', `${assessment.name} -> ${inherentRisk} (${score}/100)`);
    return cloneValue(assessment);
  });
}

export async function exportCustomerDataBundle(customerId) {
  const s = await getState();
  const c = s.customers.find((x) => x.id === customerId);
  if (!c) throw new Error('Customer not found');

  const consents = s.consents
    .filter((x) => x.customerId === c.id)
    .map((rec) => {
      const pa = s.processingActivities.find((p) => p.id === rec.purposeId);
      return {
        ...rec,
        dpdpArtifact: buildConsentArtifact(rec, c, pa),
      };
    });

  const events = (s.transferEvents || []).filter((e) => e.customerId === c.id);
  const requests = s.requests.filter((r) => r.customerId === c.id);
  const systems = s.assets.filter(
    (a) =>
      events.some((e) => e.sourceSystemId === a.id || e.destinationSystemId === a.id) ||
      s.retentionRecords.some((r) => r.customerId === c.id && r.assetId === a.id)
  );

  return {
    exportedAt: nowIso(),
    standard: 'DPDP Right to Access & Data Portability Package',
    dataPrincipal: cloneValue(c),
    consents,
    systemsHoldingData: systems.map((a) => ({
      id: a.id,
      name: a.name,
      residency: a.residency || 'Unspecified',
      categories: a.dataCategories,
      fields: a.fields,
    })),
    transferHistory: cloneValue(events),
    privacyRequests: cloneValue(requests),
  };
}
