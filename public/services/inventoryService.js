/**
 * Data Inventory & Simulated Discovery Synchronization service.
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
import { upsertActivityFromDiscovery } from './ropaService.js';
import { triggerMatchingWorkflowsInDraft } from './workflowService.js';

export async function listAssets() {
  const s = await getState();
  return cloneValue(s.assets);
}

export async function getAsset(id) {
  const s = await getState();
  const asset = s.assets.find((a) => a.id === id);
  if (!asset) throw new Error(`Asset ${id} not found`);
  return cloneValue(asset);
}

export async function getDiscoveryStatus() {
  const s = await getState();
  return {
    lastSyncAt: s.discoveryCatalog?.lastSyncAt || null,
    lastSyncSummary: cloneValue(s.lastSyncSummary),
    catalogCount: (s.discoveryCatalog?.items || []).length,
    catalogItems: cloneValue(s.discoveryCatalog?.items || []),
  };
}

export async function createAsset(payload) {
  assertRequired(payload?.name, 'Asset name');
  assertRequired(payload?.type, 'Asset type');

  return updateState((draft) => {
    const name = payload.name.trim();
    if (draft.assets.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`Asset "${name}" already exists`);
    }
    const classification = payload.classification === 'External' ? 'External' : 'Internal';
    const lineageColumn =
      payload.lineageColumn ||
      (classification === 'External' ? 'recipient' : 'storage');

    const asset = {
      id: payload.id || uid('asset'),
      name,
      type: payload.type.trim(),
      lineageColumn,
      tier: Number(payload.tier ?? (lineageColumn === 'storage' ? 2 : 0)),
      classification,
      owner: (payload.owner || 'IT Architecture').trim(),
      environment: (payload.environment || 'Production').trim(),
      dataCategories: normalizeList(payload.dataCategories),
      fields: normalizeList(payload.fields),
      discoveredFields: normalizeList(payload.discoveredFields),
      recordCount: Math.max(0, Number(payload.recordCount) || 0),
      discoveryStatus: payload.discoveryStatus || 'Manually Added',
      purposeId: payload.purposeId || null,
      vendorId: payload.vendorId || null,
      lastDiscoveredAt: nowIso(),
      notes: (payload.notes || '').trim(),
    };

    draft.assets.push(asset);

    if (classification === 'External' && !asset.vendorId) {
      const vid = uid('ven');
      asset.vendorId = vid;
      draft.vendors.push({
        id: vid,
        name: asset.name,
        assetId: asset.id,
        purposeIds: asset.purposeId ? [asset.purposeId] : [],
        dataShared: asset.fields.length ? [...asset.fields] : [...asset.dataCategories],
        connected: false,
        assessment: { score: 0, expiresAt: nowIso() },
      });
    }

    appendAudit(draft, 'asset.created', `${asset.name} (${asset.classification})`);
    return cloneValue(asset);
  });
}

export async function updateAsset(id, updates) {
  assertRequired(id, 'Asset ID');
  return updateState((draft) => {
    const asset = draft.assets.find((a) => a.id === id);
    if (!asset) throw new Error(`Asset ${id} not found`);

    if (updates.name !== undefined) {
      assertRequired(updates.name, 'Asset name');
      asset.name = updates.name.trim();
    }
    if (updates.type !== undefined) asset.type = String(updates.type).trim();
    if (updates.owner !== undefined) asset.owner = String(updates.owner).trim();
    if (updates.classification !== undefined) {
      asset.classification = updates.classification === 'External' ? 'External' : 'Internal';
    }
    if (updates.lineageColumn !== undefined) asset.lineageColumn = updates.lineageColumn;
    if (updates.dataCategories !== undefined) asset.dataCategories = normalizeList(updates.dataCategories);
    if (updates.fields !== undefined) asset.fields = normalizeList(updates.fields);
    if (updates.recordCount !== undefined) asset.recordCount = Math.max(0, Number(updates.recordCount) || 0);
    if (updates.purposeId !== undefined) asset.purposeId = updates.purposeId || null;
    if (updates.discoveryStatus !== undefined) asset.discoveryStatus = updates.discoveryStatus;
    if (updates.notes !== undefined) asset.notes = String(updates.notes).trim();

    appendAudit(draft, 'asset.updated', `${asset.name}`);
    return cloneValue(asset);
  });
}

/**
 * Simulated frontend discovery synchronization.
 * Reads discoveryCatalog, updates Data Inventory, creates/updates RoPA Drafts without duplicates,
 * preserves manually configured purposes/legal bases, and records sync summary.
 */
export async function syncFromDiscovery() {
  return updateState((draft) => {
    const catalog = draft.discoveryCatalog?.items || [];
    const syncTime = nowIso();

    let newAssets = 0;
    let updatedAssets = 0;
    let ropaCreated = 0;
    let ropaUpdated = 0;
    let manualPreserved = 0;
    const discoveredHighlights = [];
    const newlyAddedAssetNames = [];

    for (const item of catalog) {
      let asset = draft.assets.find((a) => a.id === item.assetId);

      if (!asset) {
        asset = {
          id: item.assetId,
          name: item.assetName,
          type: item.assetType || 'Database',
          lineageColumn: item.lineageColumn || 'storage',
          tier: item.tier ?? 3,
          classification: item.classification || 'Internal',
          owner: item.owner || 'Discovered Owner',
          environment: 'Production',
          dataCategories: [...(item.dataCategories || [])],
          fields: [...(item.discoveredFields || [])],
          discoveredFields: [...(item.discoveredFields || [])],
          recordCount: item.recordCount || 0,
          discoveryStatus: 'Discovered (Synced)',
          purposeId: null,
          vendorId: null,
          lastDiscoveredAt: syncTime,
          notes: item.notes || 'Added via simulated discovery sync.',
        };
        draft.assets.push(asset);
        newAssets++;
        newlyAddedAssetNames.push(asset.name);
      } else {
        const mergedFields = [...new Set([...(asset.fields || []), ...(item.discoveredFields || [])])];
        const mergedDiscovered = [...new Set([...(asset.discoveredFields || []), ...(item.discoveredFields || [])])];
        const mergedCats = [...new Set([...(asset.dataCategories || []), ...(item.dataCategories || [])])];

        asset.fields = mergedFields;
        asset.discoveredFields = mergedDiscovered;
        asset.dataCategories = mergedCats;
        asset.recordCount = Math.max(asset.recordCount || 0, item.recordCount || 0);
        asset.discoveryStatus = 'Discovered (Synced)';
        asset.lastDiscoveredAt = syncTime;
        updatedAssets++;
      }

      const ropaRes = upsertActivityFromDiscovery(draft, item);
      if (ropaRes.action === 'created') {
        ropaCreated++;
        if (!asset.purposeId) asset.purposeId = ropaRes.activity.id;
      } else {
        ropaUpdated++;
        if (ropaRes.preservedManual) manualPreserved++;
      }

      // Ensure a discovered data flow exists if sourceSystemId is defined and missing
      if (item.sourceSystemId) {
        const flowExists = draft.dataFlows.some(
          (f) => f.sourceSystemId === item.sourceSystemId && f.destinationSystemId === asset.id
        );
        if (!flowExists) {
          draft.dataFlows.push({
            id: uid('flow_dsc'),
            sourceSystemId: item.sourceSystemId,
            destinationSystemId: asset.id,
            dataCategories: [...(item.dataCategories || [])],
            dataFields: [...(item.discoveredFields || [])],
            processingActivityId: ropaRes.activity.id,
            purpose: ropaRes.activity.purpose,
            legalBasis: ropaRes.activity.legalBasis,
            transferMethod: 'Simulated Schema Scan',
            classification: asset.classification,
            consentRequired: ropaRes.activity.legalBasis === 'consent',
            relationshipSource: 'Discovered',
            verificationStatus: 'Unverified',
            riskLevel: 'high',
            recordCount: item.recordCount || 0,
            isSimulated: true,
            notes: `Automatically linked from simulated discovery sync (${item.scanner}).`,
          });
        } else {
          // Enrich existing discovered flow fields without overwriting manual purpose/legalBasis
          const existingFlow = draft.dataFlows.find(
            (f) => f.sourceSystemId === item.sourceSystemId && f.destinationSystemId === asset.id
          );
          if (existingFlow) {
            existingFlow.dataFields = [...new Set([...(existingFlow.dataFields || []), ...(item.discoveredFields || [])])];
            existingFlow.dataCategories = [...new Set([...(existingFlow.dataCategories || []), ...(item.dataCategories || [])])];
            existingFlow.recordCount = Math.max(existingFlow.recordCount || 0, item.recordCount || 0);
          }
        }
      }

      discoveredHighlights.push({
        assetId: asset.id,
        assetName: asset.name,
        fields: item.discoveredFields,
        ropaActivity: ropaRes.activity.name,
        ropaStatus: ropaRes.activity.status,
      });
    }

    // Update integrations timestamps
    draft.integrations.forEach((intg) => {
      if (catalog.some((c) => c.assetId === intg.assetId)) {
        intg.lastSyncAt = syncTime;
        intg.status = 'Synced (Simulated)';
      }
    });

    draft.discoveryCatalog.lastSyncAt = syncTime;
    const summary = {
      mode: 'Simulated Frontend Synchronization',
      syncedAt: syncTime,
      assetsScanned: catalog.length,
      newAssets,
      updatedAssets,
      ropaCreated,
      ropaUpdated,
      manualPreserved,
      highlights: discoveredHighlights,
    };
    draft.lastSyncSummary = summary;

    appendAudit(
      draft,
      'discovery.synced',
      `Simulated sync: ${newAssets} new assets, ${updatedAssets} updated, ${ropaCreated} RoPA drafts created, ${manualPreserved} manual purposes preserved`
    );

    const wfRuns = triggerMatchingWorkflowsInDraft(draft, 'Discovery completed', {
      downstreamNames: discoveredHighlights.map((h) => h.assetName),
      hasUnverified: true,
      summary: `Simulated discovery sync scanned ${catalog.length} sources (${ropaCreated} new RoPA drafts)`,
    });

    if (newAssets > 0) {
      triggerMatchingWorkflowsInDraft(draft, 'New data asset discovered', {
        downstreamNames: newlyAddedAssetNames,
        hasUnverified: true,
        summary: `Discovered new asset(s): ${newlyAddedAssetNames.join(', ')}`,
      });
    }

    return { summary: cloneValue(summary), workflowsTriggered: wfRuns.length };
  });
}
