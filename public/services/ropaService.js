/**
 * RoPA (Record of Processing Activities) service.
 * Manages processing activities, purposes, legal bases, and draft synchronization.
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

export const LEGAL_BASES = [
  { id: 'consent', name: 'Consent' },
  { id: 'contract', name: 'Contract' },
  { id: 'legal_obligation', name: 'Legal obligation' },
  { id: 'legitimate_interest', name: 'Legitimate interest' },
  { id: 'none', name: 'None (Unassigned)' },
];

export async function listProcessingActivities() {
  const s = await getState();
  return cloneValue(s.processingActivities);
}

export async function getProcessingActivity(id) {
  const s = await getState();
  const pa = s.processingActivities.find((x) => x.id === id);
  if (!pa) throw new Error(`Processing activity ${id} not found`);
  return cloneValue(pa);
}

export async function createProcessingActivity(payload) {
  assertRequired(payload?.name, 'Activity name');
  assertRequired(payload?.legalBasis, 'Legal basis');

  return updateState((draft) => {
    const slug = payload.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const id = payload.id || `pa_${slug}_${Math.random().toString(36).slice(2, 5)}`;
    if (draft.processingActivities.some((x) => x.id === id || x.name.toLowerCase() === payload.name.trim().toLowerCase())) {
      throw new Error('A processing activity with that name already exists');
    }
    const activity = {
      id,
      name: payload.name.trim(),
      purpose: (payload.purpose || payload.name).trim(),
      legalBasis: payload.legalBasis,
      status: payload.status || (payload.legalBasis === 'none' ? 'Draft' : 'Approved'),
      dataCategories: normalizeList(payload.dataCategories),
      assetIds: normalizeList(payload.assetIds),
      retainSystems: payload.retainSystems || {},
      retentionDays: Number(payload.retentionDays) || 365,
      consentRequired: payload.legalBasis === 'consent' || Boolean(payload.consentRequired),
      version: Number(payload.version) || 1,
      owner: (payload.owner || 'Privacy Office').trim(),
      manuallyConfigured: true,
      source: 'Manual RoPA Entry',
      discoveryKey: null,
      updatedAt: nowIso(),
    };
    draft.processingActivities.push(activity);
    appendAudit(draft, 'ropa.created', `${activity.name} (${activity.legalBasis})`);
    return cloneValue(activity);
  });
}

export async function updateProcessingActivity(id, updates) {
  assertRequired(id, 'Activity ID');
  return updateState((draft) => {
    const pa = draft.processingActivities.find((x) => x.id === id);
    if (!pa) throw new Error(`Processing activity ${id} not found`);

    if (updates.name !== undefined) {
      assertRequired(updates.name, 'Activity name');
      pa.name = updates.name.trim();
    }
    if (updates.purpose !== undefined) {
      pa.purpose = String(updates.purpose).trim();
      pa.manuallyConfigured = true;
    }
    if (updates.legalBasis !== undefined) {
      pa.legalBasis = updates.legalBasis;
      pa.consentRequired = updates.legalBasis === 'consent';
      pa.manuallyConfigured = true;
    }
    if (updates.status !== undefined) {
      pa.status = updates.status;
    }
    if (updates.dataCategories !== undefined) {
      pa.dataCategories = normalizeList(updates.dataCategories);
    }
    if (updates.assetIds !== undefined) {
      pa.assetIds = normalizeList(updates.assetIds);
    }
    if (updates.retentionDays !== undefined) {
      pa.retentionDays = Math.max(1, Number(updates.retentionDays) || pa.retentionDays);
    }
    if (updates.owner !== undefined) {
      pa.owner = String(updates.owner).trim();
    }
    pa.updatedAt = nowIso();

    // Propagate updated purpose/legalBasis to linked flows if requested or matching
    draft.dataFlows.forEach((f) => {
      if (f.processingActivityId === pa.id) {
        f.purpose = pa.purpose;
        f.legalBasis = pa.legalBasis;
        f.consentRequired = pa.legalBasis === 'consent';
      }
    });

    appendAudit(draft, 'ropa.updated', `${pa.name} (${pa.status}, ${pa.legalBasis})`);
    return cloneValue(pa);
  });
}

/**
 * Internal draft-upsert used by simulated discovery sync.
 * Prevents duplicate activities and preserves manually configured purpose & legal basis.
 */
export function upsertActivityFromDiscovery(draft, item) {
  const existing = draft.processingActivities.find(
    (pa) =>
      (item.discoveryKey && pa.discoveryKey === item.discoveryKey) ||
      pa.name.toLowerCase() === item.suggestedActivityName.toLowerCase()
  );

  if (existing) {
    const mergedCats = [...new Set([...(existing.dataCategories || []), ...(item.dataCategories || [])])];
    const mergedAssets = [...new Set([...(existing.assetIds || []), item.assetId])];
    const preservedManual = Boolean(existing.manuallyConfigured || (existing.purpose && existing.legalBasis && existing.legalBasis !== 'none'));

    existing.dataCategories = mergedCats;
    existing.assetIds = mergedAssets;
    if (!preservedManual) {
      existing.purpose = item.suggestedPurpose;
      existing.legalBasis = item.suggestedLegalBasis || 'none';
      existing.consentRequired = existing.legalBasis === 'consent';
    }
    existing.updatedAt = nowIso();
    return { action: 'updated', activity: existing, preservedManual };
  }

  const created = {
    id: uid('pa_sync'),
    name: item.suggestedActivityName,
    purpose: item.suggestedPurpose,
    legalBasis: item.suggestedLegalBasis || 'none',
    status: 'Draft',
    dataCategories: [...(item.dataCategories || [])],
    assetIds: [item.assetId],
    retainSystems: {},
    retentionDays: 365,
    consentRequired: item.suggestedLegalBasis === 'consent',
    version: 1,
    owner: item.owner || 'Data Governance Review',
    manuallyConfigured: false,
    source: 'Simulated Discovery Sync',
    discoveryKey: item.discoveryKey,
    updatedAt: nowIso(),
  };
  draft.processingActivities.push(created);
  return { action: 'created', activity: created, preservedManual: false };
}

export async function exportRopaCsv() {
  const s = await getState();
  const assetName = (id) => s.assets.find((a) => a.id === id)?.name || id;
  const q = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;

  const headers = [
    'activity_id',
    'activity_name',
    'purpose',
    'legal_basis',
    'status',
    'data_categories',
    'systems',
    'retention_days',
    'consent_required',
    'owner',
    'source',
    'updated_at',
  ];

  const rows = s.processingActivities.map((pa) => [
    pa.id,
    pa.name,
    pa.purpose,
    pa.legalBasis,
    pa.status,
    (pa.dataCategories || []).join('; '),
    (pa.assetIds || []).map(assetName).join('; '),
    pa.retentionDays,
    pa.consentRequired ? 'yes' : 'no',
    pa.owner,
    pa.source,
    pa.updatedAt,
  ]);

  return [headers, ...rows].map((r) => r.map(q).join(',')).join('\n');
}

export async function exportRopaJson() {
  const s = await getState();
  const assetName = (id) => s.assets.find((a) => a.id === id)?.name || id;
  return JSON.stringify(
    {
      reportTitle: 'Article 30 / DPDP Record of Processing Activities (RoPA)',
      generatedAt: nowIso(),
      totalActivities: s.processingActivities.length,
      activities: s.processingActivities.map((pa) => ({
        ...pa,
        systemNames: (pa.assetIds || []).map(assetName),
      })),
    },
    null,
    2
  );
}
