/**
 * Transfer Event & Pre-Transfer Privacy Policy Gate Service.
 * Separates configured lineage edges (data_lineage_edges) from actual transfer events (data_transfer_events),
 * enforces purpose-level consent gates before transfer, and powers Unified Customer 360° Lineage.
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

export async function listTransferEvents(filters = {}) {
  const s = await getState();
  const events = (s.transferEvents || []).filter((ev) => {
    if (filters.customerId && ev.customerId !== filters.customerId) return false;
    if (filters.decision && ev.decision !== filters.decision) return false;
    if (filters.destinationSystemId && ev.destinationSystemId !== filters.destinationSystemId) return false;
    return true;
  });
  return cloneValue(events);
}

/**
 * Pre-Transfer Privacy Policy Gate.
 * Checks purpose authorization & customer consent BEFORE permitting an integration transfer.
 */
export async function executeGatedTransfer({
  customerId,
  applicationId,
  sourceSystemId,
  destinationSystemId,
  processingActivityId,
  dataFields,
  transferMethod = 'HTTPS REST API',
  purposeLabel,
}) {
  assertRequired(customerId, 'Customer ID');
  assertRequired(sourceSystemId, 'Source system');
  assertRequired(destinationSystemId, 'Destination system');
  assertRequired(processingActivityId, 'Processing activity');

  return updateState((draft) => {
    const cust = draft.customers.find((c) => c.id === customerId);
    if (!cust) throw new Error(`Customer ${customerId} not found`);

    const src = draft.assets.find((a) => a.id === sourceSystemId);
    const dst = draft.assets.find((a) => a.id === destinationSystemId);
    const pa = draft.processingActivities.find((p) => p.id === processingActivityId);
    if (!src || !dst || !pa) throw new Error('Invalid system or processing activity');

    draft.stats.checks += 1;

    let permitted = true;
    let reason = `Permitted under legal basis "${pa.legalBasis}"`;

    if (pa.legalBasis === 'none') {
      permitted = false;
      reason = `Blocked: "${pa.name}" has no approved legal basis`;
    } else if (pa.legalBasis === 'consent') {
      const active = draft.consents.find(
        (c) => c.customerId === cust.id && c.purposeId === pa.id && c.status === 'granted'
      );
      if (active) {
        reason = `Consent granted (${active.channel}, v${active.version})`;
      } else {
        permitted = false;
        draft.stats.denied += 1;
        const prior = draft.consents.find((c) => c.customerId === cust.id && c.purposeId === pa.id);
        reason = `Blocked by Privacy Policy Engine: "${pa.name}" consent is ${
          prior ? prior.status.toUpperCase() : 'NOT GRANTED'
        }`;
      }
    }

    const prefix =
      destinationSystemId === 'asset_kyc_provider'
        ? 'KYC-REF'
        : destinationSystemId === 'asset_credit_bureau'
          ? 'CRB-REF'
          : destinationSystemId === 'asset_bank_verify'
            ? 'BNK-REF'
            : destinationSystemId === 'asset_sms_provider'
              ? permitted
                ? 'SMS-REF'
                : 'BLK-SMS'
              : permitted
                ? 'TX-REF'
                : 'BLK-TX';

    const refId = `${prefix}-${Math.floor(1000 + Math.random() * 8999)}`;
    const fields = normalizeList(dataFields).length
      ? normalizeList(dataFields)
      : [...(dst.fields || ['customer_id'])].slice(0, 5);

    const evt = {
      id: uid('evt_tx'),
      customerId: cust.id,
      applicationId: applicationId || cust.applicationId || 'LOAN-NEW',
      sourceSystemId: src.id,
      destinationSystemId: dst.id,
      dataCategory: (pa.dataCategories || ['Identity']).join(' / '),
      dataFields: fields,
      processingActivityId: pa.id,
      purpose: purposeLabel || pa.purpose,
      legalBasis: pa.legalBasis,
      transferMethod,
      timestamp: nowIso(),
      decision: permitted ? 'PERMITTED' : 'BLOCKED',
      status: permitted ? 'Completed' : 'Blocked',
      referenceId: refId,
      reason,
    };

    if (!Array.isArray(draft.transferEvents)) draft.transferEvents = [];
    draft.transferEvents.unshift(evt);

    // Ensure lineage edge exists or update record count
    const edge = draft.dataFlows.find(
      (f) =>
        f.sourceSystemId === src.id &&
        f.destinationSystemId === dst.id &&
        f.processingActivityId === pa.id
    );
    if (edge) {
      edge.recordCount = (edge.recordCount || 0) + (permitted ? 1 : 0);
    }

    // Update integration lastSyncAt
    const intg = draft.integrations.find((i) => i.assetId === dst.id);
    if (intg) {
      intg.lastSyncAt = evt.timestamp;
    }

    appendAudit(
      draft,
      permitted ? 'transfer.permitted' : 'transfer.blocked',
      `${cust.name} (${cust.id}): ${src.name} -> ${dst.name} [${pa.name}] = ${evt.decision} (${refId})`
    );

    return cloneValue({
      event: evt,
      sourceName: src.name,
      destinationName: dst.name,
      activityName: pa.name,
      customerName: cust.name,
    });
  });
}

/**
 * Registers a FinTrust loan applicant & captures purpose-separated consent preferences.
 */
export async function registerFinTrustApplicant({
  customerId,
  name,
  email,
  phone,
  applicationId,
  loanType = 'Personal Loan',
  preferences = {},
}) {
  assertRequired(name, 'Customer name');
  assertRequired(email, 'Email');

  return updateState((draft) => {
    const cid = (customerId || `CUST-${Math.floor(2000 + Math.random() * 7999)}`).trim();
    let cust = draft.customers.find((c) => c.id === cid);
    const appId = (applicationId || `LOAN-${Math.floor(6000 + Math.random() * 3999)}`).trim();

    if (!cust) {
      cust = {
        id: cid,
        name: name.trim(),
        email: email.trim(),
        phone: (phone || '').trim(),
        applicationId: appId,
        loanType,
        kycRef: `KYC-REF-${Math.floor(1000 + Math.random() * 8999)}`,
        creditRef: `CRB-REF-${Math.floor(1000 + Math.random() * 8999)}`,
      };
      draft.customers.unshift(cust);
    } else {
      cust.name = name.trim();
      cust.email = email.trim();
      cust.phone = (phone || cust.phone || '').trim();
      cust.applicationId = appId;
    }

    const consentPurposes = ['pa_credit', 'pa_marketing', 'pa_analytics'];
    for (const pid of consentPurposes) {
      const pa = draft.processingActivities.find((p) => p.id === pid);
      if (!pa) continue;
      const desired = preferences[pid] === false ? 'withdrawn' : 'granted';
      const existing = draft.consents.find((c) => c.customerId === cid && c.purposeId === pid);
      if (existing) {
        existing.status = desired;
        existing.at = nowIso();
        existing.channel = 'FinTrust Mobile App';
      } else {
        draft.consents.push({
          id: uid('cns'),
          customerId: cid,
          purposeId: pid,
          purposeName: pa.name,
          status: desired,
          version: pa.version,
          channel: 'FinTrust Mobile App',
          at: nowIso(),
        });
      }
    }

    appendAudit(
      draft,
      'customer.registered',
      `${cust.name} (${cid}) registered application ${appId} with purpose-level preferences`
    );

    return cloneValue(cust);
  });
}

/**
 * Executes lineage-driven DSR orchestration for a customer, producing per-system verification statuses
 * (Completed, De-identified, Retained, Pending) instead of blindly deleting everything.
 */
export async function executeFinTrustDsrOrchestration(customerId, requestId = null) {
  assertRequired(customerId, 'Customer ID');

  return updateState((draft) => {
    const cust = draft.customers.find((c) => c.id === customerId);
    if (!cust) throw new Error(`Customer ${customerId} not found`);

    const hasHold = draft.holds.find((h) => h.customerId === customerId);

    let req = requestId
      ? draft.requests.find((r) => r.id === requestId)
      : draft.requests.find((r) => r.customerId === customerId && r.type === 'erasure' && r.status !== 'completed');

    if (!req) {
      const now = nowIso();
      req = {
        id: `DSR-${Math.floor(5100 + Math.random() * 4800)}`,
        customerId: cust.id,
        type: 'erasure',
        channel: 'Privacy Portal',
        note: `Lineage-driven erasure orchestration for ${cust.name} (${cust.applicationId || cust.id})`,
        status: 'in_progress',
        createdAt: now,
        dueAt: new Date(Date.now() + 30 * 864e5).toISOString(),
        timeline: [
          { step: 'received', at: now },
          { step: 'verified', at: now },
          { step: 'in_progress', at: now },
        ],
        systemResults: [],
        result: null,
      };
      draft.requests.unshift(req);
    }

    const systemResults = [
      {
        systemId: 'asset_crm',
        systemName: 'CRM Platform',
        action: 'Delete / suppress marketing profile',
        status: hasHold ? 'Retained' : 'Completed',
      },
      {
        systemId: 'asset_sms_provider',
        systemName: 'SMS & OTP Gateway',
        action: 'Delete eligible promotional logs',
        status: hasHold ? 'Retained' : 'Completed',
      },
      {
        systemId: 'asset_analytics',
        systemName: 'Analytics Platform',
        action: 'De-identify customer-linked events',
        status: hasHold ? 'Retained' : 'De-identified',
      },
      {
        systemId: 'asset_core_banking',
        systemName: 'Core Banking System',
        action: hasHold ? `Legal hold: ${hasHold.reason}` : 'Statutory loan retention review',
        status: 'Retained',
      },
      {
        systemId: 'asset_kyc_provider',
        systemName: 'KYC Verification Provider',
        action: 'Provider deletion/restriction request',
        status: 'Pending',
      },
      {
        systemId: 'asset_credit_bureau',
        systemName: 'Credit Bureau',
        action: 'Legal & bureau retention review',
        status: 'Pending',
      },
    ];

    req.status = 'in_progress';
    req.systemResults = systemResults;

    const wfRuns = triggerMatchingWorkflowsInDraft(draft, 'Data subject deletion request', {
      customerId: cust.id,
      hasLegalHold: Boolean(hasHold),
      downstreamNames: systemResults.map((s) => s.systemName),
      externalVendors: draft.vendors.filter((v) =>
        ['asset_sms_provider', 'asset_kyc_provider', 'asset_credit_bureau'].includes(v.assetId)
      ),
      summary: `Lineage DSR orchestration (${req.id}) for ${cust.name}: ${
        systemResults.filter((s) => s.status === 'Completed' || s.status === 'De-identified').length
      } completed, ${systemResults.filter((s) => s.status === 'Retained').length} retained, ${
        systemResults.filter((s) => s.status === 'Pending').length
      } pending vendor review`,
    });

    appendAudit(
      draft,
      'dsr.orchestrated',
      `${req.id} (${cust.id}): traversed ${systemResults.length} systems — ${
        systemResults.filter((s) => s.status === 'Pending').length
      } pending vendor confirmation`
    );

    return cloneValue({ request: req, systemResults, workflowExecutions: wfRuns });
  });
}

/**
 * Unified Customer Data Lineage Search (Customer 360° Footprint).
 * Searches by customer ID, name, email, phone, or application ID.
 */
export async function getCustomer360Footprint(searchQuery = 'CUST-1001') {
  const s = await getState();
  const q = String(searchQuery || '').trim().toLowerCase();

  let customer = s.customers.find(
    (c) =>
      c.id.toLowerCase() === q ||
      c.name.toLowerCase() === q ||
      (c.applicationId || '').toLowerCase() === q
  );
  if (!customer && q) {
    customer = s.customers.find((c) =>
      [c.id, c.name, c.email, c.phone, c.applicationId].filter(Boolean).join(' ').toLowerCase().includes(q)
    );
  }
  if (!customer) {
    customer = s.customers[0];
  }
  if (!customer) return null;

  const events = (s.transferEvents || []).filter((e) => e.customerId === customer.id);
  const consents = s.consents.filter((c) => c.customerId === customer.id);
  const requests = s.requests.filter((r) => r.customerId === customer.id);
  const holds = s.holds.filter((h) => h.customerId === customer.id);
  const retentionRecords = s.retentionRecords.filter((r) => r.customerId === customer.id);

  // Determine connected systems & vendors for this customer from transfer events, consents, and core lending flows
  const systemIds = new Set(['asset_web_app', 'asset_kyc_db', 'asset_los', 'asset_core_banking']);
  events.forEach((e) => {
    systemIds.add(e.sourceSystemId);
    systemIds.add(e.destinationSystemId);
  });
  consents.forEach((c) => {
    const pa = s.processingActivities.find((p) => p.id === c.purposeId);
    (pa?.assetIds || []).forEach((aid) => systemIds.add(aid));
  });
  retentionRecords.forEach((r) => systemIds.add(r.assetId));

  const connectedAssets = s.assets.filter((a) => systemIds.has(a.id));
  const vendorIds = new Set(connectedAssets.map((a) => a.vendorId).filter(Boolean));
  const thirdPartyVendors = s.vendors.filter((v) => vendorIds.has(v.id));

  const activityIds = new Set([
    'pa_kyc',
    'pa_loan',
    'pa_transactional_sms',
    'pa_core',
    ...events.map((e) => e.processingActivityId),
    ...consents.map((c) => c.purposeId),
  ]);
  const processingActivities = s.processingActivities.filter((p) => activityIds.has(p.id));

  const categories = [...new Set(connectedAssets.flatMap((a) => a.dataCategories || []))];
  const fields = [...new Set(connectedAssets.flatMap((a) => a.fields || []))];

  const activeConsents = consents.filter((c) => c.status === 'granted');
  const restrictedConsents = consents.filter((c) => c.status !== 'granted');
  const blockedTransfers = events.filter((e) => e.decision === 'BLOCKED');
  const pendingActions = requests.filter((r) => r.status !== 'completed');

  return {
    customer: cloneValue(customer),
    metrics: {
      connectedSystems: connectedAssets.length,
      thirdPartyVendors: thirdPartyVendors.length,
      processingActivities: processingActivities.length,
      dataCategories: categories.length,
      activeConsents: activeConsents.length,
      restrictions: restrictedConsents.length,
      pendingActions: pendingActions.length,
      transferEventsCount: events.length,
      blockedTransfersCount: blockedTransfers.length,
    },
    connectedAssets: cloneValue(connectedAssets),
    thirdPartyVendors: cloneValue(thirdPartyVendors),
    processingActivities: cloneValue(processingActivities),
    categories,
    fields,
    consents: cloneValue(consents),
    events: cloneValue(events),
    requests: cloneValue(requests),
    holds: cloneValue(holds),
    allCustomers: cloneValue(s.customers),
  };
}
