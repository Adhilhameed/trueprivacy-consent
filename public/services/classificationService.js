/**
 * Data Classification & Automated Governance Pipeline Service.
 * Connects: Data Inventory -> Data Classification -> RoPA -> Automated Data Map / Lineage.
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

export function matchFieldToType(fieldName, types, categories) {
  const fLow = String(fieldName || '').trim().toLowerCase();
  if (!fLow) return null;

  // Custom types matched first, then built-in types
  const ordered = [
    ...types.filter((t) => !t.builtIn),
    ...types.filter((t) => t.builtIn),
  ];

  for (const t of ordered) {
    const patterns = t.patterns || [];
    if (patterns.some((p) => fLow === p.toLowerCase() || fLow.includes(p.toLowerCase()))) {
      const cat = categories.find((c) => c.id === t.categoryId);
      return { type: t, category: cat || null };
    }
  }
  return null;
}

export function computeSystemGovernance(asset, flows, types, categories) {
  const assetFlows = flows.filter(
    (f) => f.sourceSystemId === asset.id || f.destinationSystemId === asset.id
  );
  const fields = asset.fields || [];
  let hasSensitive = false;
  let hasPersonal = false;
  let classifiedCount = 0;

  fields.forEach((f) => {
    const m = matchFieldToType(f, types, categories);
    if (m) {
      classifiedCount++;
      if (m.type.sensitivity === 'Sensitive' || m.category?.sensitivity === 'Sensitive') {
        hasSensitive = true;
      } else {
        hasPersonal = true;
      }
    }
  });

  const sensitivity = hasSensitive
    ? 'Sensitive'
    : hasPersonal
      ? 'Personal'
      : (asset.dataCategories || []).some((c) => /kyc|financial|credit|gov|delinquency/i.test(c))
        ? 'Sensitive'
        : (asset.dataCategories || []).length > 0
          ? 'Personal'
          : 'Not defined';

  const hasOwner = Boolean(asset.owner && !/no owner/i.test(asset.owner));
  const isConnected = assetFlows.length > 0;
  const unverified = assetFlows.some((f) => f.verificationStatus !== 'Verified');
  const noPurpose = !asset.purposeId && assetFlows.some((f) => !f.purpose || f.legalBasis === 'none');

  let risk = 'Low';
  if (sensitivity === 'Sensitive' && (asset.classification === 'External' || !hasOwner || noPurpose)) {
    risk = 'Critical risk';
  } else if (sensitivity === 'Sensitive' || asset.classification === 'External' || unverified) {
    risk = 'High';
  } else if (sensitivity === 'Personal') {
    risk = 'Medium';
  } else {
    risk = 'Unassessed';
  }

  let score = 0;
  if (hasOwner) score += 25;
  if (isConnected) score += 25;
  if (classifiedCount > 0 || (asset.dataCategories || []).length > 0) score += 25;
  if (asset.purposeId && !noPurpose) score += 25;

  const issues = [];
  if (!hasOwner) issues.push('No owner');
  if (noPurpose) issues.push('Missing approved purpose');
  if (unverified) issues.push('Unverified flow');
  if (fields.length > classifiedCount) issues.push(`${fields.length - classifiedCount} unclassified field(s)`);

  return {
    sensitivity,
    risk,
    completionPct: score,
    connectionCount: assetFlows.length,
    connected: isConnected,
    hasOwner,
    classifiedCount,
    unclassifiedCount: fields.length - classifiedCount,
    issues,
  };
}

export async function getClassificationOverview() {
  const s = await getState();
  const categories = s.classificationCategories || [];
  const types = s.classificationTypes || [];
  const assets = s.assets || [];

  const fieldRows = [];
  const unclassifiedFields = [];
  const catStats = {};
  const typeStats = {};

  categories.forEach((c) => {
    catStats[c.id] = { types: 0, fields: 0, systems: new Set() };
  });
  types.forEach((t) => {
    typeStats[t.id] = { fields: 0, systems: new Set() };
    if (catStats[t.categoryId]) catStats[t.categoryId].types += 1;
  });

  assets.forEach((asset) => {
    (asset.fields || []).forEach((field) => {
      const m = matchFieldToType(field, types, categories);
      if (m) {
        fieldRows.push({
          field,
          assetId: asset.id,
          assetName: asset.name,
          typeId: m.type.id,
          typeName: m.type.name,
          categoryId: m.category?.id || m.type.categoryId,
          categoryName: m.category?.name || 'Uncategorized',
          sensitivity: m.type.sensitivity,
        });
        if (typeStats[m.type.id]) {
          typeStats[m.type.id].fields += 1;
          typeStats[m.type.id].systems.add(asset.id);
        }
        if (catStats[m.type.categoryId]) {
          catStats[m.type.categoryId].fields += 1;
          catStats[m.type.categoryId].systems.add(asset.id);
        }
      } else {
        unclassifiedFields.push({
          field,
          assetId: asset.id,
          assetName: asset.name,
        });
      }
    });
  });

  const enrichedCategories = categories.map((c) => ({
    ...c,
    typeCount: catStats[c.id]?.types || 0,
    fieldCount: catStats[c.id]?.fields || 0,
    systemCount: catStats[c.id]?.systems?.size || 0,
  }));

  const enrichedTypes = types.map((t) => ({
    ...t,
    categoryName: categories.find((c) => c.id === t.categoryId)?.name || 'Uncategorized',
    fieldCount: typeStats[t.id]?.fields || 0,
    systemCount: typeStats[t.id]?.systems?.size || 0,
  }));

  return {
    categories: cloneValue(enrichedCategories),
    types: cloneValue(enrichedTypes),
    fieldRows,
    unclassifiedFields,
    summary: {
      totalClassifications: categories.length + types.length,
      categoryCount: categories.length,
      typeCount: types.length,
      customCategoryCount: categories.filter((c) => !c.builtIn).length,
      customTypeCount: types.filter((t) => !t.builtIn).length,
      customTotal: categories.filter((c) => !c.builtIn).length + types.filter((t) => !t.builtIn).length,
      classifiedFieldCount: fieldRows.length,
      unclassifiedCount: unclassifiedFields.length,
    },
  };
}

export async function createDataCategory({ name, description, sensitivity = 'Personal', countsAs = 'Personal data (PII)' }) {
  assertRequired(name, 'Category name');
  return updateState((draft) => {
    const clean = name.trim();
    if (draft.classificationCategories.some((c) => c.name.toLowerCase() === clean.toLowerCase())) {
      throw new Error(`Category "${clean}" already exists`);
    }
    const cat = {
      id: uid('cat'),
      name: clean,
      description: (description || `Custom data category: ${clean}`).trim(),
      sensitivity,
      countsAs,
      builtIn: false,
    };
    draft.classificationCategories.unshift(cat);
    appendAudit(draft, 'classification.category_created', `${cat.name} (${cat.sensitivity})`);
    return cloneValue(cat);
  });
}

export async function createDataType({ name, categoryId, sensitivity = 'Personal', patterns }) {
  assertRequired(name, 'Data type name');
  assertRequired(categoryId, 'Data category');
  return updateState((draft) => {
    const clean = name.trim();
    const patList = normalizeList(patterns);
    const dt = {
      id: uid('dt'),
      name: clean,
      categoryId,
      sensitivity,
      patterns: patList.length ? patList : [clean.toLowerCase().replace(/\s+/g, '_')],
      builtIn: false,
    };
    draft.classificationTypes.unshift(dt);
    appendAudit(draft, 'classification.type_created', `${dt.name} -> patterns: ${dt.patterns.join(', ')}`);
    return cloneValue(dt);
  });
}

/**
 * Automated End-to-End Governance Pipeline:
 * Stage 1: Data Inventory (sync pending discovery items into assets)
 * Stage 2: Data Classification (classify every field across assets -> update asset categories & sensitivity)
 * Stage 3: RoPA Generation (create/update RoPA activities from classified assets without duplicating or overwriting manual edits)
 * Stage 4: Automated Data Lineage (infer Suggested Flows across collection -> storage -> external vendors/recipients)
 */
export async function runAutomatedGovernancePipeline({ autoAcceptSuggested = false } = {}) {
  return updateState((draft) => {
    const categories = draft.classificationCategories || [];
    const types = draft.classificationTypes || [];
    const ts = nowIso();

    let inventorySynced = 0;
    let fieldsClassified = 0;
    let ropaCreated = 0;
    let ropaUpdated = 0;
    let suggestedCreated = 0;
    let flowsPromoted = 0;

    // Stage 1: Merge any pending discovery catalog items into Inventory
    (draft.discoveryCatalog?.items || []).forEach((item) => {
      let asset = draft.assets.find((a) => a.id === item.assetId);
      if (!asset) {
        asset = {
          id: item.assetId,
          name: item.assetName,
          type: item.assetType || 'Database',
          lineageColumn: item.lineageColumn || 'storage',
          tier: item.tier ?? 2,
          classification: item.classification || 'Internal',
          owner: item.owner || 'Discovered Owner',
          environment: 'Production',
          datasets: [],
          dataCategories: [...(item.dataCategories || [])],
          fields: [...(item.discoveredFields || [])],
          discoveredFields: [...(item.discoveredFields || [])],
          recordCount: item.recordCount || 0,
          discoveryStatus: 'Discovered (Synced)',
          purposeId: null,
          vendorId: null,
          lastDiscoveredAt: ts,
          notes: item.notes || '',
        };
        draft.assets.push(asset);
        inventorySynced++;
      } else {
        asset.fields = [...new Set([...(asset.fields || []), ...(item.discoveredFields || [])])];
        asset.discoveredFields = [...new Set([...(asset.discoveredFields || []), ...(item.discoveredFields || [])])];
        asset.discoveryStatus = 'Discovered (Synced)';
        asset.lastDiscoveredAt = ts;
      }
    });

    // Stage 2: Classify every asset's fields -> enrich asset.dataCategories
    const assetClassifiedMap = new Map();
    draft.assets.forEach((asset) => {
      const catNames = new Set(asset.dataCategories || []);
      const matchedFields = [];
      (asset.fields || []).forEach((f) => {
        const m = matchFieldToType(f, types, categories);
        if (m) {
          fieldsClassified++;
          matchedFields.push({ field: f, type: m.type, category: m.category });
          if (m.category) catNames.add(m.category.name);
        }
      });
      asset.dataCategories = [...catNames];
      assetClassifiedMap.set(asset.id, matchedFields);
    });

    // Stage 3: Auto-generate / enrich RoPA Processing Activities from classified assets
    draft.assets.forEach((asset) => {
      const matched = assetClassifiedMap.get(asset.id) || [];
      if (matched.length === 0 && (asset.dataCategories || []).length === 0) return;

      const existingPa =
        draft.processingActivities.find((pa) => pa.id === asset.purposeId) ||
        draft.processingActivities.find((pa) => (pa.assetIds || []).includes(asset.id));

      if (existingPa) {
        existingPa.dataCategories = [...new Set([...(existingPa.dataCategories || []), ...(asset.dataCategories || [])])];
        if (!(existingPa.assetIds || []).includes(asset.id)) {
          existingPa.assetIds = [...(existingPa.assetIds || []), asset.id];
        }
        existingPa.updatedAt = ts;
        if (!asset.purposeId) asset.purposeId = existingPa.id;
        ropaUpdated++;
      } else {
        const hasGovOrFin = matched.some((m) => ['cat_gov_id', 'cat_financial'].includes(m.category?.id));
        const hasMkt = matched.some((m) => m.category?.id === 'cat_marketing');
        const inferredBasis = hasMkt ? 'consent' : hasGovOrFin ? 'contract' : 'legitimate_interest';
        const pa = {
          id: uid('pa_auto'),
          name: `${asset.name} Data Processing`,
          purpose: `Automated RoPA from classified fields in ${asset.name}`,
          legalBasis: inferredBasis,
          status: 'Draft',
          dataCategories: [...(asset.dataCategories || [])],
          assetIds: [asset.id],
          retainSystems: {},
          retentionDays: hasGovOrFin ? 1825 : 365,
          consentRequired: inferredBasis === 'consent',
          version: 1,
          owner: asset.owner || 'Data Governance',
          manuallyConfigured: false,
          source: 'Automated Classification → RoPA',
          discoveryKey: `auto_${asset.id}`,
          updatedAt: ts,
        };
        draft.processingActivities.push(pa);
        asset.purposeId = pa.id;
        ropaCreated++;
      }
    });

    // Stage 4: Automated Data Map / Lineage — infer Suggested Flows from Inventory + Classification + RoPA
    const existingEdgeKeys = new Set(
      [...draft.dataFlows, ...(draft.suggestedFlows || [])].map(
        (f) => `${f.sourceSystemId}->${f.destinationSystemId}`
      )
    );

    const collections = draft.assets.filter((a) => a.lineageColumn === 'collection');
    const storages = draft.assets.filter((a) => a.lineageColumn === 'storage').sort((a, b) => (a.tier || 0) - (b.tier || 0));
    const recipients = draft.assets.filter((a) => a.lineageColumn === 'recipient');

    const trySuggestFlow = (src, dst, reasonNote) => {
      if (!src || !dst || src.id === dst.id) return;
      const key = `${src.id}->${dst.id}`;
      if (existingEdgeKeys.has(key)) return;

      const sharedFields = (src.fields || []).filter((f) => (dst.fields || []).includes(f));
      const sharedCats = (src.dataCategories || []).filter((c) => (dst.dataCategories || []).includes(c));
      if (sharedFields.length === 0 && sharedCats.length === 0) return;

      const pa =
        draft.processingActivities.find((p) => p.id === dst.purposeId) ||
        draft.processingActivities.find((p) => p.id === src.purposeId) ||
        null;

      const flowObj = {
        id: uid('flow_auto'),
        sourceSystemId: src.id,
        destinationSystemId: dst.id,
        sourceDataset: src.datasets?.[0] || `${src.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_dataset`,
        destinationDataset: dst.datasets?.[0] || `${dst.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_dataset`,
        dataCategories: sharedCats.length ? sharedCats : [...(dst.dataCategories || ['Identity'])],
        dataFields: sharedFields.length ? sharedFields : [...(dst.fields || []).slice(0, 5)],
        fieldMappings: sharedFields.slice(0, 3).map((sf) => ({
          sourceField: sf,
          destinationField: sf,
          category: sharedCats[0] || 'Classified',
        })),
        processingActivityId: pa ? pa.id : null,
        purpose: pa?.purpose || `Inferred flow sharing ${sharedFields.slice(0, 3).join(', ')}`,
        legalBasis: pa?.legalBasis || 'none',
        transferMethod: dst.classification === 'External' ? 'Inferred External API' : 'Inferred Internal Sync',
        classification: dst.classification === 'External' ? 'External' : 'Internal',
        consentRequired: pa?.legalBasis === 'consent',
        relationshipSource: 'Auto-Generated (Pipeline)',
        verificationStatus: autoAcceptSuggested ? 'Pending review' : 'Unverified',
        riskLevel: dst.classification === 'External' ? 'high' : 'medium',
        recordCount: Math.min(src.recordCount || 1000, dst.recordCount || 1000) || 1000,
        isSimulated: true,
        isSuggested: !autoAcceptSuggested,
        notes: reasonNote,
      };

      if (autoAcceptSuggested) {
        draft.dataFlows.push(flowObj);
        flowsPromoted++;
      } else {
        if (!Array.isArray(draft.suggestedFlows)) draft.suggestedFlows = [];
        draft.suggestedFlows.push(flowObj);
        suggestedCreated++;
      }
      existingEdgeKeys.add(key);
    };

    // Infer collection -> primary storage
    collections.forEach((col) => {
      const target = storages[0];
      if (target) trySuggestFlow(col, target, 'Auto-inferred from overlapping classified fields at collection');
    });

    // Infer storage tier hops
    for (let i = 0; i < storages.length - 1; i++) {
      trySuggestFlow(storages[i], storages[i + 1], 'Auto-inferred storage pipeline from matching classified fields');
    }

    // Infer storage -> external recipients sharing fields/categories
    storages.forEach((st) => {
      recipients.forEach((rec) => {
        trySuggestFlow(st, rec, 'Auto-inferred external vendor transfer from matching classified data');
      });
    });

    draft.pipelineLastRunAt = ts;
    appendAudit(
      draft,
      'pipeline.automated_lineage',
      `Pipeline ran: ${fieldsClassified} fields classified, ${ropaCreated} RoPA created, ${suggestedCreated} suggested flows, ${flowsPromoted} active flows`
    );

    return cloneValue({
      ranAt: ts,
      inventorySynced,
      fieldsClassified,
      ropaCreated,
      ropaUpdated,
      suggestedCreated,
      flowsPromoted,
    });
  });
}

export async function acceptSuggestedFlow(flowId) {
  return updateState((draft) => {
    const idx = (draft.suggestedFlows || []).findIndex((f) => f.id === flowId);
    if (idx < 0) throw new Error('Suggested flow not found');
    const [flow] = draft.suggestedFlows.splice(idx, 1);
    flow.isSuggested = false;
    flow.verificationStatus = 'Pending review';
    draft.dataFlows.push(flow);
    appendAudit(draft, 'lineage.suggested_accepted', `${flow.sourceSystemId} -> ${flow.destinationSystemId}`);
    return cloneValue(flow);
  });
}

export async function acceptAllSuggestedFlows() {
  return updateState((draft) => {
    const list = draft.suggestedFlows || [];
    const count = list.length;
    list.forEach((flow) => {
      flow.isSuggested = false;
      flow.verificationStatus = 'Pending review';
      draft.dataFlows.push(flow);
    });
    draft.suggestedFlows = [];
    if (count > 0) {
      appendAudit(draft, 'lineage.suggested_accepted_all', `Accepted ${count} automated suggested flow(s)`);
    }
    return { accepted: count };
  });
}
