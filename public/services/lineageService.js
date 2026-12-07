/**
 * Data Lineage Graph, Metrics, Tracing, Relationship CRUD & CSV Export service.
 * Dynamically computes all nodes, edges, findings, and KPIs from centralized state.
 */

import {
  getState,
  updateState,
  uid,
  assertRequired,
  normalizeList,
  appendAudit,
  cloneValue,
} from './store.js';

export const RELATIONSHIP_SOURCES = [
  'Manually configured',
  'Discovered',
  'Inferred',
  'Verified',
];

export const VERIFICATION_STATUSES = [
  'Verified',
  'Unverified',
  'Pending review',
];

function computeVendorRisk(vendor, activities) {
  const allowed = new Set(
    (vendor.purposeIds || []).flatMap((pid) => {
      const pa = activities.find((a) => a.id === pid);
      return pa ? pa.dataCategories : [];
    })
  );
  const sensitiveTokens = ['pan', 'aadhaar', 'dob', 'date_of_birth', 'income', 'credit'];
  const shared = vendor.dataShared || [];
  const sensitiveShared = shared.filter((f) => sensitiveTokens.some((t) => f.toLowerCase().includes(t)));
  const daysToExpiry = Math.round((new Date(vendor.assessment?.expiresAt || Date.now()) - Date.now()) / 864e5);
  const score = vendor.assessment?.score ?? 0;

  let pts = 0;
  if (sensitiveShared.length >= 2) pts += 2;
  else if (sensitiveShared.length === 1) pts += 1;
  if (daysToExpiry < 0) pts += 2;
  else if (daysToExpiry < 30) pts += 1;
  if (score < 60) pts += 2;
  else if (score < 75) pts += 1;
  if (!vendor.connected) pts += 1;

  const risk = pts >= 4 ? 'high' : pts >= 2 ? 'medium' : 'low';
  return { ...vendor, allowedCategories: [...allowed], daysToExpiry, risk };
}

export async function listDataFlows() {
  const s = await getState();
  return cloneValue(s.dataFlows);
}

export async function createDataFlow(payload) {
  assertRequired(payload?.sourceSystemId, 'Source system');
  assertRequired(payload?.destinationSystemId, 'Destination system');
  if (payload.sourceSystemId === payload.destinationSystemId) {
    throw new Error('Source and destination systems must be different');
  }

  return updateState((draft) => {
    const src = draft.assets.find((a) => a.id === payload.sourceSystemId);
    const dst = draft.assets.find((a) => a.id === payload.destinationSystemId);
    if (!src || !dst) throw new Error('Invalid source or destination system');

    const pa = payload.processingActivityId
      ? draft.processingActivities.find((p) => p.id === payload.processingActivityId)
      : null;

    const classification =
      payload.classification ||
      (dst.classification === 'External' || src.classification === 'External' ? 'External' : 'Internal');

    const legalBasis = payload.legalBasis || pa?.legalBasis || 'none';
    const flow = {
      id: uid('flow'),
      sourceSystemId: src.id,
      destinationSystemId: dst.id,
      dataCategories: normalizeList(payload.dataCategories).length
        ? normalizeList(payload.dataCategories)
        : [...(pa?.dataCategories || dst.dataCategories || ['Identity'])],
      dataFields: normalizeList(payload.dataFields).length
        ? normalizeList(payload.dataFields)
        : [...(dst.fields || ['customer_id'])],
      processingActivityId: pa ? pa.id : null,
      purpose: (payload.purpose || pa?.purpose || '').trim(),
      legalBasis,
      transferMethod: (payload.transferMethod || 'HTTPS REST API').trim(),
      classification,
      consentRequired: payload.consentRequired !== undefined ? Boolean(payload.consentRequired) : legalBasis === 'consent',
      relationshipSource: payload.relationshipSource || 'Manually configured',
      verificationStatus: payload.verificationStatus || 'Pending review',
      riskLevel: payload.riskLevel || (classification === 'External' ? 'high' : 'medium'),
      recordCount: Math.max(0, Number(payload.recordCount) || Math.min(src.recordCount || 1000, dst.recordCount || 1000)),
      isSimulated: true,
      notes: (payload.notes || 'Configured in simulated frontend data lineage.').trim(),
    };

    draft.dataFlows.push(flow);
    appendAudit(draft, 'lineage.flow_created', `${src.name} -> ${dst.name} (${flow.relationshipSource})`);
    return cloneValue(flow);
  });
}

export async function updateDataFlow(flowId, updates) {
  assertRequired(flowId, 'Flow ID');
  return updateState((draft) => {
    const flow = draft.dataFlows.find((f) => f.id === flowId);
    if (!flow) throw new Error(`Data flow ${flowId} not found`);

    if (updates.processingActivityId !== undefined) {
      flow.processingActivityId = updates.processingActivityId || null;
      const pa = draft.processingActivities.find((p) => p.id === flow.processingActivityId);
      if (pa && updates.purpose === undefined) flow.purpose = pa.purpose;
      if (pa && updates.legalBasis === undefined) {
        flow.legalBasis = pa.legalBasis;
        flow.consentRequired = pa.legalBasis === 'consent';
      }
    }
    if (updates.purpose !== undefined) flow.purpose = String(updates.purpose).trim();
    if (updates.legalBasis !== undefined) {
      flow.legalBasis = updates.legalBasis;
      if (updates.consentRequired === undefined) {
        flow.consentRequired = updates.legalBasis === 'consent';
      }
    }
    if (updates.dataCategories !== undefined) flow.dataCategories = normalizeList(updates.dataCategories);
    if (updates.dataFields !== undefined) flow.dataFields = normalizeList(updates.dataFields);
    if (updates.transferMethod !== undefined) flow.transferMethod = String(updates.transferMethod).trim();
    if (updates.classification !== undefined) flow.classification = updates.classification;
    if (updates.consentRequired !== undefined) flow.consentRequired = Boolean(updates.consentRequired);
    if (updates.relationshipSource !== undefined) flow.relationshipSource = updates.relationshipSource;
    if (updates.verificationStatus !== undefined) flow.verificationStatus = updates.verificationStatus;
    if (updates.riskLevel !== undefined) flow.riskLevel = updates.riskLevel;
    if (updates.notes !== undefined) flow.notes = String(updates.notes).trim();

    appendAudit(draft, 'lineage.flow_updated', `${flow.id} (${flow.verificationStatus}, ${flow.legalBasis})`);
    return cloneValue(flow);
  });
}

export async function deleteDataFlow(flowId) {
  return updateState((draft) => {
    const idx = draft.dataFlows.findIndex((f) => f.id === flowId);
    if (idx < 0) throw new Error('Flow not found');
    const [removed] = draft.dataFlows.splice(idx, 1);
    appendAudit(draft, 'lineage.flow_deleted', removed.id);
    return { ok: true };
  });
}

/**
 * Computes upstream and downstream reachability across graph edges for a node ID.
 */
export function computeNodeTrace(edges, nodeId) {
  const grow = (direction) => {
    const visited = new Set([nodeId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const e of edges) {
        const from = direction === 'up' ? e.to : e.from;
        const to = direction === 'up' ? e.from : e.to;
        if (visited.has(from) && !visited.has(to)) {
          visited.add(to);
          changed = true;
        }
      }
    }
    visited.delete(nodeId);
    return [...visited];
  };
  return { upstream: grow('up'), downstream: grow('dn') };
}

/**
 * Builds the full 4-column Data Lineage model + dynamically computed KPIs + compliance findings.
 */
export async function getLineageDashboardData(filters = {}) {
  const s = await getState();
  const assets = s.assets;
  const activities = s.processingActivities;
  const rawFlows = s.dataFlows;
  const suggestedFlows = s.suggestedFlows || [];
  const combinedSourceFlows = filters.includeSuggested ? [...rawFlows, ...suggestedFlows] : rawFlows;
  const vendors = s.vendors.map((v) => computeVendorRisk(v, activities));
  const policies = s.retentionPolicies;
  const holds = s.holds;
  const consents = s.consents;
  const customers = s.customers;

  const customerId = filters.customerId || '';
  const customer = customerId ? customers.find((c) => c.id === customerId) || null : null;
  const customerHold = customer ? holds.find((h) => h.customerId === customer.id) || null : null;

  const hasApprovedPurpose = (flow) => {
    const pa = activities.find((p) => p.id === flow.processingActivityId);
    if (!flow.purpose || flow.legalBasis === 'none') return false;
    if (pa && pa.status === 'Draft' && pa.legalBasis === 'none') return false;
    return true;
  };

  const isConsentCovered = (flow) => {
    if (!flow.consentRequired && flow.legalBasis !== 'consent') return true;
    const pid = flow.processingActivityId;
    if (customer) {
      return consents.some((c) => c.customerId === customer.id && c.purposeId === pid && c.status === 'granted');
    }
    return consents.some((c) => c.purposeId === pid && c.status === 'granted');
  };

  // Filter raw flows if search/filter criteria provided
  const query = (filters.query || '').trim().toLowerCase();
  const filteredFlows = combinedSourceFlows.filter((f) => {
    const src = assets.find((a) => a.id === f.sourceSystemId);
    const dst = assets.find((a) => a.id === f.destinationSystemId);
    const pa = activities.find((p) => p.id === f.processingActivityId);

    if (filters.legalBasis && f.legalBasis !== filters.legalBasis) return false;
    if (filters.verificationStatus && f.verificationStatus !== filters.verificationStatus) return false;
    if (filters.classification && f.classification !== filters.classification) return false;
    if (filters.consentOnly && !f.consentRequired) return false;
    if (filters.relationshipSource && f.relationshipSource !== filters.relationshipSource) return false;
    if (query) {
      const hay = [
        src?.name,
        dst?.name,
        pa?.name,
        f.purpose,
        f.transferMethod,
        ...(f.dataCategories || []),
        ...(f.dataFields || []),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  // 4-Column Nodes
  // Col 0: Where data is collected? (collection assets)
  // Col 1: Why is data used? (RoPA processing activities)
  // Col 2: Where is data stored? (internal storage/processing assets)
  // Col 3: Who receives the data? (external vendor recipients)
  const nodes = [];

  const getAssetRetention = (assetId) =>
    policies.filter((p) => p.active && (p.assetIds || []).includes(assetId));

  assets.forEach((a) => {
    const col = a.lineageColumn === 'collection' ? 0 : a.lineageColumn === 'recipient' ? 3 : 2;
    const vendor = a.vendorId ? vendors.find((v) => v.id === a.vendorId) : null;
    const retPolicies = getAssetRetention(a.id);

    nodes.push({
      id: a.id,
      nodeType: a.classification === 'External' ? 'vendor' : a.lineageColumn === 'collection' ? 'collection' : 'asset',
      column: col,
      tier: a.tier ?? 0,
      label: a.name,
      sublabel:
        col === 3 && vendor
          ? `${vendor.risk.toUpperCase()} risk · ${vendor.connected ? 'Connected' : 'Manual'}`
          : `${a.type} · ${a.fields.length} fields`,
      asset: cloneValue(a),
      vendor: vendor ? cloneValue(vendor) : null,
      retentionPolicies: cloneValue(retPolicies),
    });
  });

  activities.forEach((pa) => {
    const activeCount = consents.filter((c) => c.purposeId === pa.id && c.status === 'granted').length;
    const custConsent = customer
      ? pa.legalBasis !== 'consent'
        ? 'Not required'
        : consents.find((c) => c.customerId === customer.id && c.purposeId === pa.id)?.status || 'None'
      : null;

    nodes.push({
      id: pa.id,
      nodeType: 'activity',
      column: 1,
      tier: 0,
      label: pa.name,
      sublabel:
        pa.legalBasis === 'consent'
          ? customer
            ? `Consent: ${custConsent}`
            : `Consent (${activeCount}/${customers.length}) · ${pa.status}`
          : `${pa.legalBasis.replace('_', ' ')} · ${pa.status}`,
      activity: cloneValue(pa),
      retentionPolicies: cloneValue(policies.filter((p) => p.active && p.processingActivityId === pa.id)),
    });
  });

  // Build graph edges from dataFlows:
  // If a flow originates at a Col 0 collection node, route it through its Processing Activity (Col 1) -> Destination (Col 2/3)
  // so all 4 columns connect smoothly, while preserving flowId on both segments!
  // Plus connect Processing Activity nodes in Col 1 to their system-to-system flows when in 4-column governance mode.
  const edges = [];
  filteredFlows.forEach((f) => {
    const srcNode = nodes.find((n) => n.id === f.sourceSystemId);
    const dstNode = nodes.find((n) => n.id === f.destinationSystemId);
    if (!srcNode || !dstNode) return;

    const approved = hasApprovedPurpose(f);
    const covered = isConsentCovered(f);
    const enrichedFlow = {
      ...cloneValue(f),
      sourceName: srcNode.label,
      destinationName: dstNode.label,
      activityName: activities.find((p) => p.id === f.processingActivityId)?.name || 'Unassigned Activity',
      approvedPurpose: approved,
      consentCovered: covered,
    };

    if (srcNode.column === 0 && f.processingActivityId && nodes.some((n) => n.id === f.processingActivityId)) {
      edges.push({
        id: `${f.id}__col_act`,
        flowId: f.id,
        from: f.sourceSystemId,
        to: f.processingActivityId,
        kind: 'collect_to_purpose',
        flow: enrichedFlow,
      });
      edges.push({
        id: `${f.id}__act_dst`,
        flowId: f.id,
        from: f.processingActivityId,
        to: f.destinationSystemId,
        kind: 'purpose_to_store',
        flow: enrichedFlow,
      });
    } else {
      edges.push({
        id: f.id,
        flowId: f.id,
        from: f.sourceSystemId,
        to: f.destinationSystemId,
        kind: dstNode.column === 3 ? 'external_transfer' : 'system_transfer',
        flow: enrichedFlow,
      });
    }
  });

  // Link remaining Col 1 Processing Activities to their primary destination asset with governance links
  // so every Processing Activity node in Column 2 is visibly connected in the 4-column map!
  const governanceLinks = [];
  activities.forEach((pa) => {
    const alreadyConnected = edges.some((e) => e.from === pa.id || e.to === pa.id);
    const linkedFlows = filteredFlows.filter((f) => f.processingActivityId === pa.id);
    if (!alreadyConnected && linkedFlows.length > 0) {
      const firstFlow = linkedFlows[0];
      const dstNode = nodes.find((n) => n.id === firstFlow.destinationSystemId);
      if (dstNode) {
        governanceLinks.push({
          id: `gov_${pa.id}_${dstNode.id}`,
          flowId: firstFlow.id,
          from: pa.id,
          to: dstNode.id,
          kind: 'governance_link',
          flow: {
            ...cloneValue(firstFlow),
            sourceName: assets.find((a) => a.id === firstFlow.sourceSystemId)?.name || firstFlow.sourceSystemId,
            destinationName: dstNode.label,
            activityName: pa.name,
            approvedPurpose: hasApprovedPurpose(firstFlow),
            consentCovered: isConsentCovered(firstFlow),
          },
        });
      }
    }
  });

  const allGraphEdges = [...edges, ...governanceLinks];

  // Dynamic KPI metrics (calculated from full centralized dataset, never hardcoded)
  const connectedSystemIds = new Set();
  rawFlows.forEach((f) => {
    connectedSystemIds.add(f.sourceSystemId);
    connectedSystemIds.add(f.destinationSystemId);
  });

  const storageAndRecipientAssets = assets.filter((a) => a.lineageColumn !== 'collection');
  const coveredAssetsCount = storageAndRecipientAssets.filter((a) => getAssetRetention(a.id).length > 0).length;
  const retentionCoveragePct = storageAndRecipientAssets.length
    ? Math.round((coveredAssetsCount / storageAndRecipientAssets.length) * 100)
    : 0;

  const metrics = {
    totalFlows: rawFlows.length,
    connectedSystems: connectedSystemIds.size,
    totalAssets: assets.length,
    externalVendors: assets.filter((a) => a.classification === 'External').length,
    flowsWithoutApprovedPurpose: rawFlows.filter((f) => !hasApprovedPurpose(f)).length,
    unverifiedRelationships: rawFlows.filter((f) => f.verificationStatus !== 'Verified').length,
    highRiskFlows: rawFlows.filter(
      (f) => f.riskLevel === 'high' || (f.classification === 'External' && !hasApprovedPurpose(f))
    ).length,
    retentionCoveragePct,
    coveredAssetsCount,
    totalGovernedAssets: storageAndRecipientAssets.length,
  };

  // Dynamic Compliance Findings
  const findings = [];

  rawFlows.forEach((f) => {
    const srcName = assets.find((a) => a.id === f.sourceSystemId)?.name || f.sourceSystemId;
    const dstName = assets.find((a) => a.id === f.destinationSystemId)?.name || f.destinationSystemId;

    if (!hasApprovedPurpose(f)) {
      findings.push({
        id: `fnd_nopurp_${f.id}`,
        level: 'danger',
        category: 'Unapproved Purpose',
        title: `Flow lacks approved purpose: ${srcName} → ${dstName}`,
        detail: `Relationship source: ${f.relationshipSource}. Assign a purpose and legal basis in Flow Details or RoPA.`,
        nodeIds: [f.sourceSystemId, f.destinationSystemId].concat(f.processingActivityId ? [f.processingActivityId] : []),
        flowId: f.id,
      });
    }
    if (f.verificationStatus !== 'Verified') {
      findings.push({
        id: `fnd_unver_${f.id}`,
        level: 'warn',
        category: 'Unverified Flow',
        title: `${f.verificationStatus} relationship: ${srcName} → ${dstName}`,
        detail: `Origin: ${f.relationshipSource} (${f.transferMethod}). Review and verify flow metadata.`,
        nodeIds: [f.sourceSystemId, f.destinationSystemId],
        flowId: f.id,
      });
    }
    if (f.consentRequired && !isConsentCovered(f)) {
      findings.push({
        id: `fnd_noconsent_${f.id}`,
        level: 'danger',
        category: 'Consent Gap',
        title: `Consent-required flow missing active consent: ${srcName} → ${dstName}`,
        detail: customer
          ? `${customer.name} has withdrawn or not granted consent for this processing activity.`
          : 'No active customer consents recorded for this consent-based flow.',
        nodeIds: [f.sourceSystemId, f.destinationSystemId].concat(f.processingActivityId ? [f.processingActivityId] : []),
        flowId: f.id,
      });
    }
  });

  // Uncovered retention assets
  storageAndRecipientAssets.forEach((a) => {
    if (getAssetRetention(a.id).length === 0) {
      findings.push({
        id: `fnd_noret_${a.id}`,
        level: 'warn',
        category: 'Retention Coverage',
        title: `No active retention policy for ${a.name}`,
        detail: `Asset "${a.name}" has ${a.recordCount.toLocaleString()} records without an assigned retention schedule.`,
        nodeIds: [a.id],
      });
    }
  });

  // Vendor findings
  vendors.forEach((v) => {
    if (v.daysToExpiry < 0) {
      findings.push({
        id: `fnd_ven_exp_${v.id}`,
        level: 'warn',
        category: 'Vendor Assessment',
        title: `${v.name} privacy assessment expired`,
        detail: `Expired ${Math.abs(v.daysToExpiry)} days ago (Score: ${v.assessment?.score ?? 0}/100).`,
        nodeIds: [v.assetId].filter(Boolean),
      });
    }
    if (!v.connected) {
      findings.push({
        id: `fnd_ven_disc_${v.id}`,
        level: 'info',
        category: 'Vendor Integration',
        title: `${v.name} has no automated API connector`,
        detail: 'Simulated withdrawal and deletion tasks require manual vendor notification.',
        nodeIds: [v.assetId].filter(Boolean),
      });
    }
  });

  // Draft RoPA activities
  activities
    .filter((pa) => pa.status === 'Draft')
    .forEach((pa) => {
      findings.push({
        id: `fnd_ropa_${pa.id}`,
        level: 'info',
        category: 'RoPA Draft',
        title: `RoPA activity in Draft status: ${pa.name}`,
        detail: `Source: ${pa.source}. Review purpose and approve in RoPA module.`,
        nodeIds: [pa.id, ...(pa.assetIds || [])],
      });
    });

  if (customerHold) {
    findings.push({
      id: `fnd_hold_${customerHold.id}`,
      level: 'info',
      category: 'Legal Hold',
      title: `Active legal hold on ${customer.name}`,
      detail: `${customerHold.reason} — blocks automated deletion across downstream assets.`,
      nodeIds: customerHold.assetId ? [customerHold.assetId] : [],
    });
  }

  return {
    isSimulated: true,
    customer: customer ? cloneValue(customer) : null,
    customerHold: customerHold ? cloneValue(customerHold) : null,
    customers: cloneValue(customers),
    nodes,
    edges: allGraphEdges,
    rawFlows: cloneValue(filteredFlows),
    suggestedFlows: cloneValue(suggestedFlows),
    suggestedFlowsCount: suggestedFlows.length,
    allFlowsCount: rawFlows.length,
    metrics,
    findings,
    lastSyncAt: s.discoveryCatalog?.lastSyncAt || null,
    pipelineLastRunAt: s.pipelineLastRunAt || null,
  };
}

export async function exportFlowsCsv() {
  const s = await getState();
  const assetName = (id) => s.assets.find((a) => a.id === id)?.name || id;
  const activityName = (id) => s.processingActivities.find((p) => p.id === id)?.name || '';
  const q = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;

  const headers = [
    'flow_id',
    'source_system',
    'destination_system',
    'data_categories',
    'data_fields',
    'processing_activity',
    'purpose',
    'legal_basis',
    'transfer_method',
    'classification',
    'consent_required',
    'relationship_source',
    'verification_status',
    'risk_level',
    'simulated_demo_flag',
  ];

  const rows = s.dataFlows.map((f) => [
    f.id,
    assetName(f.sourceSystemId),
    assetName(f.destinationSystemId),
    (f.dataCategories || []).join('; '),
    (f.dataFields || []).join('; '),
    activityName(f.processingActivityId),
    f.purpose || '',
    f.legalBasis,
    f.transferMethod,
    f.classification,
    f.consentRequired ? 'yes' : 'no',
    f.relationshipSource,
    f.verificationStatus,
    f.riskLevel,
    f.isSimulated !== false ? 'simulated' : 'verified',
  ]);

  return [headers, ...rows].map((r) => r.map(q).join(',')).join('\n');
}
