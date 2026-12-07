/**
 * Data Import & Export Service.
 * Allows users to start from a clean empty platform and import custom JSON or CSV datasets
 * (full workspace or individual entities) for testing, plus export current workspace state.
 */

import {
  getState,
  updateState,
  uid,
  nowIso,
  normalizeList,
  appendAudit,
  cloneValue,
} from './store.js';

export const IMPORT_TARGETS = [
  { id: 'full_workspace', label: 'Full Workspace (JSON Bundle)' },
  { id: 'assets', label: 'Data Assets / Systems' },
  { id: 'processingActivities', label: 'RoPA Processing Activities' },
  { id: 'dataFlows', label: 'Data Lineage Flows' },
  { id: 'vendors', label: 'External Vendors' },
  { id: 'customers', label: 'Customers' },
  { id: 'consents', label: 'Consent Records' },
  { id: 'retentionPolicies', label: 'Retention Policies' },
  { id: 'workflows', label: 'Custom Workflows' },
  { id: 'discoveryCatalog', label: 'Discovery Scan Items' },
  { id: 'transferEvents', label: 'Data Transfer Events' },
];

export async function getWorkspaceStatus() {
  const s = await getState();
  return {
    mockDataEnabled: Boolean(s.mockDataEnabled),
    counts: {
      assets: s.assets.length,
      processingActivities: s.processingActivities.length,
      dataFlows: s.dataFlows.length,
      vendors: s.vendors.length,
      customers: s.customers.length,
      consents: s.consents.length,
      retentionPolicies: s.retentionPolicies.length,
      workflows: s.workflows.length,
      discoveryItems: s.discoveryCatalog?.items?.length || 0,
      transferEvents: (s.transferEvents || []).length,
      requests: s.requests.length,
      audit: s.audit.length,
    },
  };
}

/**
 * RFC-4180 CSV parser supporting quoted fields, embedded commas, and escaped quotes.
 */
export function parseCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!clean) return [];

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);

  if (rows.length < 2) {
    throw new Error('CSV must include a header row and at least one data row');
  }

  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((cols) => {
    const obj = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cols[idx] ?? '';
    });
    return obj;
  });
}

function resolveAssetId(draft, ref) {
  if (!ref) return null;
  const s = String(ref).trim();
  const byId = draft.assets.find((a) => a.id === s);
  if (byId) return byId.id;
  const byName = draft.assets.find((a) => a.name.toLowerCase() === s.toLowerCase());
  return byName ? byName.id : null;
}

function resolveActivityId(draft, ref) {
  if (!ref) return null;
  const s = String(ref).trim();
  const byId = draft.processingActivities.find((p) => p.id === s);
  if (byId) return byId.id;
  const byName = draft.processingActivities.find((p) => p.name.toLowerCase() === s.toLowerCase());
  return byName ? byName.id : null;
}

function upsertByIdOrName(list, item, matchByName = true) {
  const idx = list.findIndex(
    (x) =>
      x.id === item.id ||
      (matchByName && item.name && x.name && x.name.toLowerCase() === item.name.toLowerCase())
  );
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...item };
    return 'updated';
  }
  list.push(item);
  return 'created';
}

function normalizeImportedAsset(raw) {
  const name = String(raw.name || raw.asset_name || '').trim();
  if (!name) throw new Error('Asset row missing "name"');
  const classification =
    String(raw.classification || '').toLowerCase() === 'external' ? 'External' : 'Internal';
  const colRaw = String(raw.lineageColumn || raw.lineage_column || '').toLowerCase();
  const lineageColumn = ['collection', 'storage', 'recipient'].includes(colRaw)
    ? colRaw
    : classification === 'External'
      ? 'recipient'
      : 'storage';

  return {
    id: raw.id || uid('asset'),
    name,
    type: String(raw.type || 'Application').trim(),
    lineageColumn,
    tier: Number(raw.tier ?? (lineageColumn === 'storage' ? 1 : 0)),
    classification,
    owner: String(raw.owner || 'Imported Owner').trim(),
    environment: String(raw.environment || 'Production').trim(),
    datasets: normalizeList(raw.datasets),
    dataCategories: normalizeList(raw.dataCategories || raw.data_categories),
    fields: normalizeList(raw.fields || raw.dataFields || raw.data_fields),
    discoveredFields: normalizeList(raw.discoveredFields || raw.fields),
    recordCount: Math.max(0, Number(raw.recordCount || raw.record_count) || 0),
    discoveryStatus: String(raw.discoveryStatus || raw.discovery_status || 'Imported').trim(),
    purposeId: raw.purposeId || raw.purpose_id || null,
    vendorId: raw.vendorId || raw.vendor_id || null,
    lastDiscoveredAt: raw.lastDiscoveredAt || nowIso(),
    notes: String(raw.notes || 'Imported custom asset').trim(),
  };
}

function normalizeImportedActivity(draft, raw) {
  const name = String(raw.name || raw.activity_name || '').trim();
  if (!name) throw new Error('Processing activity missing "name"');
  const legalBasis = String(raw.legalBasis || raw.legal_basis || 'none').trim();
  const assetRefs = normalizeList(raw.assetIds || raw.assets);
  const resolvedAssets = assetRefs.map((r) => resolveAssetId(draft, r) || r);

  return {
    id: raw.id || uid('pa'),
    name,
    purpose: String(raw.purpose || name).trim(),
    legalBasis,
    status: String(raw.status || (legalBasis === 'none' ? 'Draft' : 'Approved')).trim(),
    dataCategories: normalizeList(raw.dataCategories || raw.data_categories),
    assetIds: resolvedAssets,
    retainSystems: raw.retainSystems || {},
    retentionDays: Math.max(1, Number(raw.retentionDays || raw.retention_days) || 365),
    consentRequired: raw.consentRequired !== undefined ? Boolean(raw.consentRequired && raw.consentRequired !== 'false' && raw.consentRequired !== 'no') : legalBasis === 'consent',
    version: Number(raw.version) || 1,
    owner: String(raw.owner || 'Privacy Team').trim(),
    manuallyConfigured: true,
    source: String(raw.source || 'Imported').trim(),
    discoveryKey: raw.discoveryKey || null,
    updatedAt: nowIso(),
  };
}

function normalizeImportedFlow(draft, raw, rowIndex) {
  const srcRef = raw.sourceSystemId || raw.source_system || raw.source;
  const dstRef = raw.destinationSystemId || raw.destination_system || raw.destination;
  const srcId = resolveAssetId(draft, srcRef);
  const dstId = resolveAssetId(draft, dstRef);

  if (!srcId) {
    throw new Error(`Row ${rowIndex + 1}: Source system "${srcRef || ''}" not found in Assets. Import Assets first.`);
  }
  if (!dstId) {
    throw new Error(`Row ${rowIndex + 1}: Destination system "${dstRef || ''}" not found in Assets. Import Assets first.`);
  }

  const paRef = raw.processingActivityId || raw.processing_activity;
  const paId = paRef ? resolveActivityId(draft, paRef) : null;
  const legalBasis = String(raw.legalBasis || raw.legal_basis || 'none').trim();
  const dstAsset = draft.assets.find((a) => a.id === dstId);
  const classification = String(raw.classification || dstAsset?.classification || 'Internal').trim();
  const consentRaw = raw.consentRequired ?? raw.consent_required;
  const consentRequired =
    consentRaw !== undefined && consentRaw !== ''
      ? ['true', 'yes', '1'].includes(String(consentRaw).toLowerCase())
      : legalBasis === 'consent';

  return {
    id: raw.id || raw.flow_id || uid('flow'),
    sourceSystemId: srcId,
    destinationSystemId: dstId,
    sourceDataset: String(raw.sourceDataset || raw.source_dataset || '').trim(),
    destinationDataset: String(raw.destinationDataset || raw.destination_dataset || '').trim(),
    dataCategories: normalizeList(raw.dataCategories || raw.data_categories),
    dataFields: normalizeList(raw.dataFields || raw.data_fields),
    fieldMappings: Array.isArray(raw.fieldMappings) ? raw.fieldMappings : [],
    processingActivityId: paId,
    purpose: String(raw.purpose || '').trim(),
    legalBasis,
    transferMethod: String(raw.transferMethod || raw.transfer_method || 'HTTPS REST API').trim(),
    classification,
    consentRequired,
    relationshipSource: String(raw.relationshipSource || raw.relationship_source || 'Manually configured').trim(),
    verificationStatus: String(raw.verificationStatus || raw.verification_status || 'Unverified').trim(),
    riskLevel: String(raw.riskLevel || raw.risk_level || (classification === 'External' ? 'high' : 'medium')).trim(),
    recordCount: Math.max(0, Number(raw.recordCount || raw.record_count) || 0),
    isSimulated: true,
    notes: String(raw.notes || 'Imported custom lineage relationship').trim(),
  };
}

function normalizeImportedCustomer(raw) {
  const name = String(raw.name || raw.full_name || '').trim();
  if (!name) throw new Error('Customer row missing "name"');
  return {
    id: String(raw.id || raw.customerId || raw.customer_id || uid('CUST')).trim(),
    name,
    email: String(raw.email || '').trim(),
    phone: String(raw.phone || '').trim(),
    applicationId: String(raw.applicationId || raw.application_id || '').trim(),
    loanType: String(raw.loanType || raw.loan_type || 'Personal Loan').trim(),
    kycRef: raw.kycRef || null,
    creditRef: raw.creditRef || null,
  };
}

function applyCollectionImport(draft, target, items, mode) {
  let created = 0;
  let updated = 0;

  if (mode === 'replace') {
    if (target === 'discoveryCatalog') {
      draft.discoveryCatalog = { lastSyncAt: null, items: [] };
    } else {
      draft[target] = [];
    }
  }

  if (target === 'assets') {
    items.forEach((raw) => {
      const norm = normalizeImportedAsset(raw);
      const res = upsertByIdOrName(draft.assets, norm, true);
      if (res === 'created') created++;
      else updated++;
    });
  } else if (target === 'processingActivities') {
    items.forEach((raw) => {
      const norm = normalizeImportedActivity(draft, raw);
      const res = upsertByIdOrName(draft.processingActivities, norm, true);
      if (res === 'created') created++;
      else updated++;
    });
  } else if (target === 'dataFlows') {
    items.forEach((raw, idx) => {
      const norm = normalizeImportedFlow(draft, raw, idx);
      const res = upsertByIdOrName(draft.dataFlows, norm, false);
      if (res === 'created') created++;
      else updated++;
    });
  } else if (target === 'vendors') {
    items.forEach((raw) => {
      const name = String(raw.name || '').trim();
      if (!name) throw new Error('Vendor row missing "name"');
      let assetId = raw.assetId ? resolveAssetId(draft, raw.assetId) : resolveAssetId(draft, name);
      const vid = raw.id || uid('ven');
      if (!assetId) {
        assetId = uid('asset');
        draft.assets.push({
          id: assetId,
          name,
          type: 'External Vendor',
          lineageColumn: 'recipient',
          tier: 0,
          classification: 'External',
          owner: `${name} (3rd Party)`,
          environment: 'External',
          datasets: [],
          dataCategories: normalizeList(raw.dataShared || raw.data_shared),
          fields: normalizeList(raw.dataShared || raw.data_shared),
          discoveredFields: [],
          recordCount: 0,
          discoveryStatus: 'Imported',
          purposeId: null,
          vendorId: vid,
          lastDiscoveredAt: nowIso(),
          notes: 'Auto-created from imported vendor',
        });
      }
      const vendor = {
        id: vid,
        name,
        assetId,
        purposeIds: normalizeList(raw.purposeIds || raw.purpose_ids).map((p) => resolveActivityId(draft, p) || p),
        dataShared: normalizeList(raw.dataShared || raw.data_shared),
        connected: raw.connected === true || String(raw.connected).toLowerCase() === 'true',
        assessment: raw.assessment || {
          score: Number(raw.score) || 70,
          expiresAt: raw.expiresAt || new Date(Date.now() + 180 * 864e5).toISOString(),
        },
      };
      const res = upsertByIdOrName(draft.vendors, vendor, true);
      if (res === 'created') created++;
      else updated++;
    });
  } else if (target === 'customers') {
    items.forEach((raw) => {
      const norm = normalizeImportedCustomer(raw);
      const res = upsertByIdOrName(draft.customers, norm, false);
      if (res === 'created') created++;
      else updated++;
    });
  } else if (target === 'consents') {
    items.forEach((raw) => {
      const cid = String(raw.customerId || raw.customer_id || '').trim();
      const pidRaw = String(raw.purposeId || raw.purpose_id || raw.purpose || '').trim();
      const pid = resolveActivityId(draft, pidRaw) || pidRaw;
      if (!cid || !pid) throw new Error('Consent row requires customerId and purposeId');
      const rec = {
        id: raw.id || uid('cns'),
        customerId: cid,
        purposeId: pid,
        purposeName: String(raw.purposeName || raw.purpose_name || pid).trim(),
        status: String(raw.status || 'granted').toLowerCase(),
        version: Number(raw.version) || 1,
        channel: String(raw.channel || 'import').trim(),
        at: raw.at || nowIso(),
      };
      const res = upsertByIdOrName(draft.consents, rec, false);
      if (res === 'created') created++;
      else updated++;
    });
  } else if (target === 'retentionPolicies') {
    items.forEach((raw) => {
      const name = String(raw.name || '').trim();
      if (!name) throw new Error('Retention policy missing "name"');
      const pol = {
        id: raw.id || uid('pol'),
        name,
        dataCategory: String(raw.dataCategory || raw.data_category || 'General').trim(),
        processingActivityId: resolveActivityId(draft, raw.processingActivityId || raw.processing_activity) || null,
        assetIds: normalizeList(raw.assetIds || raw.assets).map((r) => resolveAssetId(draft, r) || r),
        durationValue: Math.max(1, Number(raw.durationValue || raw.duration_value) || 180),
        durationUnit: String(raw.durationUnit || raw.duration_unit || 'days').trim(),
        startEvent: String(raw.startEvent || raw.start_event || 'Record created').trim(),
        expiryAction: String(raw.expiryAction || raw.expiry_action || 'Evaluate deletion eligibility').trim(),
        active: raw.active !== false && String(raw.active).toLowerCase() !== 'false',
        notes: String(raw.notes || '').trim(),
      };
      const res = upsertByIdOrName(draft.retentionPolicies, pol, true);
      if (res === 'created') created++;
      else updated++;
    });
  } else if (target === 'workflows') {
    items.forEach((raw) => {
      if (!raw.name || !raw.trigger) throw new Error('Workflow missing "name" or "trigger"');
      const wf = {
        id: raw.id || uid('wf'),
        name: String(raw.name).trim(),
        description: String(raw.description || '').trim(),
        trigger: String(raw.trigger).trim(),
        enabled: raw.enabled !== false,
        steps: Array.isArray(raw.steps) ? raw.steps : [],
        createdAt: raw.createdAt || nowIso(),
      };
      const res = upsertByIdOrName(draft.workflows, wf, true);
      if (res === 'created') created++;
      else updated++;
    });
  } else if (target === 'discoveryCatalog') {
    const arr = Array.isArray(items) ? items : items.items || [];
    arr.forEach((raw) => {
      const item = {
        id: raw.id || uid('dsc'),
        discoveryKey: raw.discoveryKey || uid('dkey'),
        assetId: raw.assetId || uid('asset'),
        assetName: String(raw.assetName || raw.name || 'Discovered Asset').trim(),
        assetType: String(raw.assetType || 'Database').trim(),
        lineageColumn: raw.lineageColumn || 'storage',
        tier: Number(raw.tier ?? 2),
        classification: raw.classification || 'Internal',
        owner: raw.owner || 'Discovered Owner',
        discoveredFields: normalizeList(raw.discoveredFields || raw.fields),
        dataCategories: normalizeList(raw.dataCategories),
        recordCount: Number(raw.recordCount) || 0,
        scanner: raw.scanner || 'Imported Discovery Scanner',
        suggestedActivityName: raw.suggestedActivityName || `${raw.assetName || 'Asset'} Processing (Discovered)`,
        suggestedPurpose: raw.suggestedPurpose || 'Discovered data processing',
        suggestedLegalBasis: raw.suggestedLegalBasis || 'none',
        sourceSystemId: raw.sourceSystemId || null,
        notes: raw.notes || '',
      };
      const res = upsertByIdOrName(draft.discoveryCatalog.items, item, false);
      if (res === 'created') created++;
      else updated++;
    });
  } else if (target === 'transferEvents') {
    if (!Array.isArray(draft.transferEvents)) draft.transferEvents = [];
    items.forEach((raw) => {
      const evt = {
        id: raw.id || uid('evt_tx'),
        customerId: String(raw.customerId || raw.customer_id || 'CUST-1').trim(),
        applicationId: String(raw.applicationId || raw.application_id || '').trim(),
        sourceSystemId: resolveAssetId(draft, raw.sourceSystemId || raw.source_system) || String(raw.sourceSystemId || ''),
        destinationSystemId: resolveAssetId(draft, raw.destinationSystemId || raw.destination_system) || String(raw.destinationSystemId || ''),
        dataCategory: String(raw.dataCategory || raw.data_category || 'Identity').trim(),
        dataFields: normalizeList(raw.dataFields || raw.data_fields),
        processingActivityId: resolveActivityId(draft, raw.processingActivityId || raw.processing_activity) || raw.processingActivityId || '',
        purpose: String(raw.purpose || 'Data Transfer').trim(),
        legalBasis: String(raw.legalBasis || raw.legal_basis || 'contract').trim(),
        transferMethod: String(raw.transferMethod || raw.transfer_method || 'REST API').trim(),
        timestamp: raw.timestamp || nowIso(),
        decision: String(raw.decision || 'PERMITTED').toUpperCase(),
        status: String(raw.status || 'Completed').trim(),
        referenceId: String(raw.referenceId || raw.reference_id || uid('REF')).trim(),
        reason: String(raw.reason || 'Imported transfer event').trim(),
      };
      const res = upsertByIdOrName(draft.transferEvents, evt, false);
      if (res === 'created') created++;
      else updated++;
    });
  }

  return { created, updated };
}

/**
 * Imports JSON or CSV data into the centralized workspace.
 */
export async function importDataset({ target = 'full_workspace', format = 'json', mode = 'merge', rawText }) {
  const text = String(rawText || '').trim();
  if (!text) throw new Error('Import payload is empty');

  let parsed;
  if (format === 'csv') {
    if (target === 'full_workspace' || target === 'workflows') {
      throw new Error(`Target "${target}" requires JSON format`);
    }
    parsed = parseCsv(text);
  } else {
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      throw new Error(`Invalid JSON: ${err.message}`);
    }
  }

  return updateState((draft) => {
    const summary = {};

    if (target === 'full_workspace') {
      if (typeof parsed !== 'object' || Array.isArray(parsed) || parsed === null) {
        throw new Error('Full Workspace JSON must be an object with entity keys (e.g. { "assets": [...], "dataFlows": [...] })');
      }
      const order = [
        'assets',
        'processingActivities',
        'vendors',
        'dataFlows',
        'customers',
        'consents',
        'retentionPolicies',
        'workflows',
        'discoveryCatalog',
        'transferEvents',
      ];
      for (const key of order) {
        if (parsed[key] !== undefined) {
          summary[key] = applyCollectionImport(draft, key, parsed[key], mode);
        }
      }
      if (Array.isArray(parsed.holds)) {
        if (mode === 'replace') draft.holds = [];
        parsed.holds.forEach((h) => upsertByIdOrName(draft.holds, h, false));
      }
      if (Array.isArray(parsed.retentionRecords)) {
        if (mode === 'replace') draft.retentionRecords = [];
        parsed.retentionRecords.forEach((r) => upsertByIdOrName(draft.retentionRecords, r, false));
      }
      if (Array.isArray(parsed.requests)) {
        if (mode === 'replace') draft.requests = [];
        parsed.requests.forEach((r) => upsertByIdOrName(draft.requests, r, false));
      }
      if (Array.isArray(parsed.integrations)) {
        if (mode === 'replace') draft.integrations = [];
        parsed.integrations.forEach((i) => upsertByIdOrName(draft.integrations, i, true));
      }
    } else {
      const items = Array.isArray(parsed) ? parsed : parsed.items || [parsed];
      summary[target] = applyCollectionImport(draft, target, items, mode);
    }

    appendAudit(draft, 'data.imported', `Imported ${target} (${format.toUpperCase()}, mode=${mode})`);
    return cloneValue({ target, format, mode, summary });
  });
}

export async function exportWorkspaceJson() {
  const s = await getState();
  return JSON.stringify(s, null, 2);
}

export function getSampleTemplate(target, format = 'json') {
  if (format === 'csv') {
    if (target === 'assets') {
      return [
        'name,type,lineageColumn,classification,owner,dataCategories,fields,recordCount',
        '"Customer Portal","Web Application","collection","Internal","Digital Team","Identity; Contact","customer_id; full_name; email; phone; PAN",15000',
        '"Core Database","PostgreSQL","storage","Internal","Platform Ops","Identity; Financial","customer_id; PAN; account_no",15000',
        '"KYC Vendor","External Vendor","recipient","External","Compliance","Identity; KYC","customer_id; PAN; Aadhaar",12000',
      ].join('\n');
    }
    if (target === 'dataFlows') {
      return [
        'source_system,destination_system,processing_activity,purpose,legal_basis,data_categories,data_fields,transfer_method,classification,consent_required,relationship_source,verification_status',
        '"Customer Portal","Core Database","Customer Onboarding","Store onboarding details","contract","Identity; Contact","customer_id; full_name; email","HTTPS REST API","Internal","no","Manually configured","Verified"',
        '"Core Database","KYC Vendor","KYC Verification","Verify customer PAN","legal_obligation","Identity; KYC","customer_id; PAN; Aadhaar","Mutual TLS API","External","no","Manually configured","Pending review"',
      ].join('\n');
    }
    if (target === 'customers') {
      return [
        'id,name,email,phone,applicationId,loanType',
        '"CUST-2001","Neha Verma","neha@example.com","9811122233","LOAN-7001","Personal Loan"',
      ].join('\n');
    }
    if (target === 'processingActivities') {
      return [
        'name,purpose,legalBasis,status,dataCategories,retentionDays,owner',
        '"Customer Onboarding","Create and manage customer profiles","contract","Approved","Identity; Contact",1825,"Digital Ops"',
        '"KYC Verification","Statutory identity verification","legal_obligation","Approved","Identity; KYC",180,"Compliance"',
      ].join('\n');
    }
    if (target === 'consents') {
      return [
        'customerId,purposeId,purposeName,status,channel,version',
        '"CUST-2001","pa_marketing","Marketing","withdrawn","Mobile App",1',
      ].join('\n');
    }
    if (target === 'retentionPolicies') {
      return [
        'name,dataCategory,durationValue,durationUnit,startEvent,expiryAction',
        '"KYC Document Retention","Identity verification documents",180,"days","KYC verification completed","Evaluate deletion eligibility"',
      ].join('\n');
    }
    return 'name,notes\n"Sample Item","CSV template for selected target"';
  }

  if (target === 'full_workspace') {
    return JSON.stringify(
      {
        assets: [
          {
            id: 'asset_portal',
            name: 'Customer Portal',
            type: 'Web Application',
            lineageColumn: 'collection',
            classification: 'Internal',
            owner: 'Digital Team',
            dataCategories: ['Identity', 'Contact'],
            fields: ['customer_id', 'full_name', 'email', 'phone', 'PAN'],
            recordCount: 5000,
          },
          {
            id: 'asset_db',
            name: 'Loan Database',
            type: 'PostgreSQL',
            lineageColumn: 'storage',
            tier: 0,
            classification: 'Internal',
            owner: 'Core Ops',
            dataCategories: ['Identity', 'Financial'],
            fields: ['customer_id', 'full_name', 'PAN', 'loan_amount'],
            recordCount: 5000,
          },
          {
            id: 'asset_bureau',
            name: 'External Credit Bureau',
            type: 'External Vendor',
            lineageColumn: 'recipient',
            classification: 'External',
            owner: 'Risk Team',
            dataCategories: ['Identity', 'Financial'],
            fields: ['full_name', 'PAN'],
            recordCount: 3200,
          },
        ],
        processingActivities: [
          {
            id: 'pa_credit_check',
            name: 'Credit Check',
            purpose: 'Evaluate creditworthiness',
            legalBasis: 'consent',
            status: 'Approved',
            dataCategories: ['Identity', 'Financial'],
            assetIds: ['asset_portal', 'asset_db', 'asset_bureau'],
            retentionDays: 365,
          },
        ],
        dataFlows: [
          {
            id: 'flow_portal_db',
            sourceSystemId: 'asset_portal',
            destinationSystemId: 'asset_db',
            processingActivityId: 'pa_credit_check',
            purpose: 'Evaluate creditworthiness',
            legalBasis: 'consent',
            dataCategories: ['Identity', 'Financial'],
            dataFields: ['customer_id', 'full_name', 'PAN'],
            transferMethod: 'HTTPS REST API',
            classification: 'Internal',
            consentRequired: true,
            relationshipSource: 'Manually configured',
            verificationStatus: 'Verified',
          },
          {
            id: 'flow_db_bureau',
            sourceSystemId: 'asset_db',
            destinationSystemId: 'asset_bureau',
            processingActivityId: 'pa_credit_check',
            purpose: 'Evaluate creditworthiness',
            legalBasis: 'consent',
            dataCategories: ['Identity', 'Financial'],
            dataFields: ['full_name', 'PAN'],
            transferMethod: 'Mutual TLS API',
            classification: 'External',
            consentRequired: true,
            relationshipSource: 'Manually configured',
            verificationStatus: 'Verified',
          },
        ],
        customers: [
          { id: 'CUST-2001', name: 'Neha Verma', email: 'neha@example.com', phone: '9811122233', applicationId: 'LOAN-7001' },
        ],
        consents: [
          { id: 'cns_2001', customerId: 'CUST-2001', purposeId: 'pa_credit_check', purposeName: 'Credit Check', status: 'granted', channel: 'Web', version: 1 },
        ],
      },
      null,
      2
    );
  }

  return getSampleTemplate('full_workspace', 'json');
}
