/**
 * Centralized frontend state & persistence store.
 * Supports Clean (Empty) Workspace mode for custom data imports and toggleable FinTrust Mock Data mode.
 */

const STORAGE_KEY = 'trueprivacy_workspace_v4';
const SCHEMA_VERSION = 4;

let state = null;
let initPromise = null;
const listeners = new Set();

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function assertRequired(value, fieldName) {
  if (value === undefined || value === null || String(value).trim() === '') {
    throw new Error(`${fieldName} is required`);
  }
}

export function normalizeList(val) {
  if (Array.isArray(val)) return val.map((x) => String(x).trim()).filter(Boolean);
  return String(val || '')
    .split(/[;,]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function createEmptyState(classificationCatalog = { categories: [], types: [] }) {
  return {
    schemaVersion: SCHEMA_VERSION,
    mockDataEnabled: false,
    classificationCategories: classificationCatalog.categories || [],
    classificationTypes: classificationCatalog.types || [],
    assessments: [],
    assets: [],
    processingActivities: [],
    dataFlows: [],
    suggestedFlows: [],
    vendors: [],
    customers: [],
    consents: [],
    withdrawals: [],
    retentionPolicies: [],
    holds: [],
    retentionRecords: [],
    deletionJobs: [],
    retentionLogs: [],
    workflows: [],
    workflowExecutions: [],
    discoveryCatalog: { lastSyncAt: null, items: [] },
    requests: [],
    incidents: [],
    integrations: [],
    audit: [],
    transferEvents: [],
    pipelineLastRunAt: null,
    stats: { checks: 0, denied: 0 },
    lastSyncSummary: null,
  };
}

async function fetchJson(path) {
  const res = await fetch(path);
  if (!res.ok) {
    throw new Error(`Failed to load seed data from ${path} (${res.status})`);
  }
  return res.json();
}

async function loadSeedState() {
  const [
    assets,
    processingActivities,
    dataFlows,
    vendors,
    consentBundle,
    retentionBundle,
    workflowBundle,
    discoveryCatalog,
    governanceBundle,
    transferEvents,
    classificationCatalog,
  ] = await Promise.all([
    fetchJson('./data/assets.json'),
    fetchJson('./data/processingActivities.json'),
    fetchJson('./data/dataFlows.json'),
    fetchJson('./data/vendors.json'),
    fetchJson('./data/consentRecords.json'),
    fetchJson('./data/retentionPolicies.json'),
    fetchJson('./data/workflows.json'),
    fetchJson('./data/discoveryCatalog.json'),
    fetchJson('./data/governance.json'),
    fetchJson('./data/transferEvents.json'),
    fetchJson('./data/classificationCatalog.json'),
  ]);

  return {
    schemaVersion: SCHEMA_VERSION,
    mockDataEnabled: true,
    classificationCategories: classificationCatalog.categories || [],
    classificationTypes: classificationCatalog.types || [],
    assessments: [],
    assets,
    processingActivities,
    dataFlows,
    suggestedFlows: [],
    vendors,
    customers: consentBundle.customers || [],
    consents: consentBundle.consents || [],
    withdrawals: consentBundle.withdrawals || [],
    retentionPolicies: retentionBundle.policies || [],
    holds: retentionBundle.holds || [],
    retentionRecords: retentionBundle.records || [],
    deletionJobs: retentionBundle.deletionJobs || [],
    retentionLogs: retentionBundle.executionLogs || [],
    workflows: workflowBundle.workflows || [],
    workflowExecutions: workflowBundle.executions || [],
    discoveryCatalog,
    requests: governanceBundle.requests || [],
    incidents: governanceBundle.incidents || [],
    integrations: governanceBundle.integrations || [],
    audit: governanceBundle.audit || [],
    transferEvents: transferEvents || [],
    pipelineLastRunAt: null,
    stats: { checks: 4, denied: 1 },
    lastSyncSummary: null,
  };
}

function readFromStorage() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION) return null;
    return parsed;
  } catch (err) {
    console.warn('Unable to read localStorage state:', err);
    return null;
  }
}

function persistState() {
  if (!state) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.error('Failed to persist state to localStorage:', err);
  }
}

function notify() {
  listeners.forEach((fn) => {
    try {
      fn(state);
    } catch (err) {
      console.error('Store listener error:', err);
    }
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY && e.newValue) {
      try {
        const parsed = JSON.parse(e.newValue);
        if (parsed && parsed.schemaVersion === SCHEMA_VERSION) {
          state = parsed;
          notify();
        }
      } catch (_) {
        // Ignore malformed external updates
      }
    }
  });
}

export async function initStore() {
  if (state) return state;
  if (!initPromise) {
    initPromise = (async () => {
      const saved = readFromStorage();
      if (saved) {
        state = saved;
      } else {
        // Start with a clean empty workspace by default (Mock Data OFF) + built-in classification taxonomy
        const cat = await fetchJson('./data/classificationCatalog.json').catch(() => ({ categories: [], types: [] }));
        state = createEmptyState(cat);
        persistState();
      }
      return state;
    })();
  }
  return initPromise;
}

export async function getState() {
  await initStore();
  return state;
}

export async function updateState(mutator) {
  await initStore();
  const draft = deepClone(state);
  const result = await mutator(draft);
  state = draft;
  persistState();
  notify();
  return result;
}

export async function setMockDataEnabled(enabled) {
  if (enabled) {
    state = await loadSeedState();
  } else {
    const cat = await fetchJson('./data/classificationCatalog.json').catch(() => ({ categories: [], types: [] }));
    state = createEmptyState(cat);
  }
  initPromise = Promise.resolve(state);
  persistState();
  notify();
  return deepClone(state);
}

export async function clearWorkspaceData() {
  const cat = await fetchJson('./data/classificationCatalog.json').catch(() => ({ categories: [], types: [] }));
  state = createEmptyState(cat);
  initPromise = Promise.resolve(state);
  persistState();
  notify();
  return deepClone(state);
}

export async function resetDemoData() {
  await initStore();
  if (state.mockDataEnabled) {
    state = await loadSeedState();
  } else {
    const cat = await fetchJson('./data/classificationCatalog.json').catch(() => ({ categories: [], types: [] }));
    state = createEmptyState(cat);
  }
  initPromise = Promise.resolve(state);
  persistState();
  notify();
  return deepClone(state);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function appendAudit(draft, type, detail) {
  draft.audit.unshift({
    id: uid('evt'),
    type,
    detail,
    at: nowIso(),
  });
  if (draft.audit.length > 250) {
    draft.audit.length = 250;
  }
}

export function cloneValue(value) {
  return deepClone(value);
}
