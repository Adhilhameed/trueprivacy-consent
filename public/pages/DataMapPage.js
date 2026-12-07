/**
 * DataMapPage (#datamap): Unified 4-Tab Data Governance Hub matching TruePrivacy UI:
 *   Tab 1: Overview
 *   Tab 2: Systems (Data Inventory)
 *   Tab 3: Classification (Categories, Data Types, Fields, Data Stores)
 *   Tab 4: Data flows (Automated Data Map & Lineage + Suggested Flows)
 */

import { esc, pill, ago, chipList, formatBasis, showToast } from '../components/ui.js';
import { renderLineageGraph } from '../components/lineage/LineageGraph.js';
import { renderAssetDetails } from '../components/lineage/AssetDetails.js';
import { renderFlowDetails } from '../components/lineage/FlowDetails.js';
import { renderFindingsPanel } from '../components/lineage/FindingsPanel.js';
import { renderRetentionDetails } from '../components/lineage/RetentionDetails.js';
import { renderWorkflowDetails } from '../components/lineage/WorkflowDetails.js';
import {
  getLineageDashboardData,
  createDataFlow,
  updateDataFlow,
  deleteDataFlow,
  exportFlowsCsv,
  RELATIONSHIP_SOURCES,
  VERIFICATION_STATUSES,
} from '../services/lineageService.js';
import {
  listAssets,
  createAsset,
  updateAsset,
  syncFromDiscovery,
} from '../services/inventoryService.js';
import { listProcessingActivities, createProcessingActivity, LEGAL_BASES } from '../services/ropaService.js';
import { getRetentionOverview } from '../services/retentionService.js';
import { listWorkflows, listWorkflowExecutions } from '../services/workflowService.js';
import { listTransferEvents } from '../services/transferService.js';
import { createDpiaAssessment } from '../services/governanceService.js';
import { getState } from '../services/store.js';
import {
  getClassificationOverview,
  computeSystemGovernance,
  createDataCategory,
  createDataType,
  runAutomatedGovernancePipeline,
  acceptSuggestedFlow,
  acceptAllSuggestedFlows,
} from '../services/classificationService.js';

export const dataMapUiState = {
  activeTab: 'overview', // 'overview' | 'systems' | 'classification' | 'flows'
  sysSubMode: 'systems', // 'systems' | 'connections'
  sysLayout: 'cards', // 'cards' | 'list'
  sysSearch: '',
  sysSensitivity: '',
  sysRisk: '',
  clsSubTab: 'categories', // 'categories' | 'summary' | 'types' | 'fields' | 'stores'
  clsSearch: '',
  flowView: 'graph', // 'graph' | 'list'
  lineageViewMode: 'four_col', // 'four_col' | 'system_only'
  granularity: 'system', // 'system' | 'dataset' | 'field'
  includeSuggested: true,
  overlay: 'none', // 'none' | 'consent' | 'retention' | 'sensitivity'
  traceDirection: 'both',
  selection: null,
  sideTab: 'details',
  modalForm: null, // null | 'add_system' | 'add_category' | 'add_type' | 'add_activity' | 'add_flow' | 'add_assessment'
  lastPipelineResult: null,
  filters: {
    query: '',
    legalBasis: '',
    verificationStatus: '',
    classification: '',
    consentOnly: false,
    customerId: '',
  },
};

function sensitivityPill(s) {
  if (s === 'Sensitive') return pill('bad', 'Sensitive');
  if (s === 'Personal') return pill('acc', 'Personal');
  return pill('', s || 'Not defined');
}

function riskPill(r) {
  if (r === 'Critical risk' || r === 'High') return pill('bad', r);
  if (r === 'Medium') return pill('warn', r);
  if (r === 'Low') return pill('ok', r);
  return pill('', r || 'Unassessed');
}

function completionRing(pct) {
  const dash = Math.round((pct / 100) * 100.5);
  const col = pct >= 75 ? '#15803d' : pct >= 40 ? '#d97706' : '#dc2626';
  return `
    <svg width="42" height="42" viewBox="0 0 42 42" aria-label="${pct}% complete">
      <circle cx="21" cy="21" r="16" fill="none" stroke="#e5e7eb" stroke-width="3.5"/>
      <circle cx="21" cy="21" r="16" fill="none" stroke="${col}" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="${dash} 105" transform="rotate(-90 21 21)"/>
      <text x="21" y="21" text-anchor="middle" dominant-baseline="central" font-size="10.5" font-weight="600" fill="#111827">${pct}%</text>
    </svg>
  `;
}

function renderModalForm({ assets, activities, categories }) {
  const m = dataMapUiState.modalForm;
  if (!m) return '';

  if (m === 'add_system') {
    return `
      <div class="card" style="margin-bottom:14px;border-color:#6d28d9">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <h3 style="margin:0">Add System to Data Inventory</h3>
          <button class="sm" data-dm-closeform="1">Close</button>
        </div>
        <div class="form">
          <input id="dm-sys-name" placeholder="System name (e.g. AWS S3, HubSpot)" style="min-width:210px">
          <input id="dm-sys-type" placeholder="Type (Vendor, Database, SaaS)" value="Vendor" style="min-width:160px">
          <select id="dm-sys-col">
            <option value="collection">Collection Source</option>
            <option value="storage" selected>Internal Storage / System</option>
            <option value="recipient">External Vendor / Recipient</option>
          </select>
          <select id="dm-sys-class">
            <option value="Internal">Internal</option>
            <option value="External">External</option>
          </select>
          <input id="dm-sys-owner" placeholder="Owner team (leave blank to flag unowned)" style="min-width:210px">
          <input id="dm-sys-fields" placeholder="Fields: customer_id, full_name, PAN, email" style="min-width:260px">
          <button class="pri" id="dm-create-system">Create System</button>
        </div>
      </div>
    `;
  }

  if (m === 'add_category') {
    return `
      <div class="card" style="margin-bottom:14px;border-color:#6d28d9">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <h3 style="margin:0">Create Data Category</h3>
          <button class="sm" data-dm-closeform="1">Close</button>
        </div>
        <div class="form">
          <input id="dm-cat-name" placeholder="Category name (e.g. Biometric Data)" style="min-width:210px">
          <input id="dm-cat-desc" placeholder="Description" style="flex:1;min-width:230px">
          <select id="dm-cat-sens">
            <option value="Personal">Personal</option>
            <option value="Sensitive">Sensitive</option>
          </select>
          <input id="dm-cat-counts" value="Sensitive personal data" style="min-width:170px">
          <button class="pri" id="dm-create-cat">Save Category</button>
        </div>
      </div>
    `;
  }

  if (m === 'add_type') {
    return `
      <div class="card" style="margin-bottom:14px;border-color:#6d28d9">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <h3 style="margin:0">Create Custom Data Type</h3>
          <button class="sm" data-dm-closeform="1">Close</button>
        </div>
        <div class="form">
          <input id="dm-dt-name" placeholder="Data type name (e.g. GSTIN, Passport No)" style="min-width:210px">
          <select id="dm-dt-cat">
            ${categories.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
          </select>
          <select id="dm-dt-sens">
            <option value="Personal">Personal</option>
            <option value="Sensitive">Sensitive</option>
          </select>
          <input id="dm-dt-patterns" placeholder="Matching field patterns (e.g. gstin, tax_id)" style="min-width:230px">
          <button class="pri" id="dm-create-dt">Save Data Type</button>
        </div>
      </div>
    `;
  }

  if (m === 'add_activity') {
    return `
      <div class="card" style="margin-bottom:14px;border-color:#6d28d9">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <h3 style="margin:0">Create RoPA Processing Activity</h3>
          <button class="sm" data-dm-closeform="1">Close</button>
        </div>
        <div class="form">
          <input id="dm-pa-name" placeholder="Activity name" style="min-width:200px">
          <input id="dm-pa-purpose" placeholder="Purpose" style="flex:1;min-width:220px">
          <select id="dm-pa-basis">
            ${LEGAL_BASES.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}
          </select>
          <input id="dm-pa-cats" placeholder="Categories (comma separated)" style="min-width:190px">
          <button class="pri" id="dm-create-pa">Save Activity</button>
        </div>
      </div>
    `;
  }

  if (m === 'add_flow') {
    return `
      <div class="card" style="margin-bottom:14px;border-color:#6d28d9">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <h3 style="margin:0">Add Data Flow Relationship</h3>
          <button class="sm" data-dm-closeform="1">Close</button>
        </div>
        <div class="form">
          <select id="dm-fl-src">${assets.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select>
          <span>→</span>
          <select id="dm-fl-dst">${assets.map((a, i) => `<option value="${esc(a.id)}"${i === 1 ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
          <select id="dm-fl-pa">
            <option value="">-- Processing Activity --</option>
            ${activities.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}
          </select>
          <select id="dm-fl-basis">${LEGAL_BASES.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}</select>
          <input id="dm-fl-method" value="HTTPS REST API" placeholder="Transfer method" style="min-width:170px">
          <input id="dm-fl-fields" placeholder="Fields: customer_id, PAN" style="min-width:190px">
          <button class="pri" id="dm-create-flow">Add Flow</button>
        </div>
      </div>
    `;
  }

  if (m === 'add_assessment') {
    return `
      <div class="card" style="margin-bottom:14px;border-color:#6d28d9">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <h3 style="margin:0">Structured DPIA / Privacy Assessment Questionnaire</h3>
          <button class="sm" data-dm-closeform="1">Close</button>
        </div>
        <div class="form">
          <input id="dm-as-name" placeholder="Assessment title (e.g. Credit Bureau DPIA)" style="min-width:240px">
          <select id="dm-as-asset">
            ${assets.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}
          </select>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px;margin-bottom:10px;font-size:12.5px">
          <label><input type="checkbox" id="dm-as-sens" checked> Processes Sensitive PII (PAN, Aadhaar, Financial)?</label>
          <label><input type="checkbox" id="dm-as-ext" checked> Shares data with External 3rd-Party Vendors?</label>
          <label><input type="checkbox" id="dm-as-xb"> Cross-border / Multi-region transfer?</label>
          <label><input type="checkbox" id="dm-as-auto"> Automated scoring / profiling decision?</label>
          <label><input type="checkbox" id="dm-as-ctrl" checked> Encryption &amp; access controls verified?</label>
        </div>
        <button class="pri" id="dm-create-assess">Calculate Risk &amp; Save Assessment</button>
      </div>
    `;
  }

  return '';
}

export async function renderDataMapPage() {
  const [state, assets, activities, clsOverview, graphData, retentionOverview, workflows, executions, transferEvents] =
    await Promise.all([
      getState(),
      listAssets(),
      listProcessingActivities(),
      getClassificationOverview(),
      getLineageDashboardData({
        ...dataMapUiState.filters,
        includeSuggested: dataMapUiState.includeSuggested,
      }),
      getRetentionOverview(),
      listWorkflows(),
      listWorkflowExecutions(),
      listTransferEvents({ customerId: dataMapUiState.filters.customerId || undefined }),
    ]);

  const rawFlows = state.dataFlows || [];
  const suggestedFlows = state.suggestedFlows || [];
  const assessments = state.assessments || [];
  const categories = clsOverview.categories;
  const types = clsOverview.types;

  const sysProfiles = assets.map((a) => ({
    asset: a,
    gov: computeSystemGovernance(a, rawFlows, types, categories),
  }));

  const tab = dataMapUiState.activeTab;

  const headerHtml = `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap">
      <div>
        <h2>Data Map</h2>
        <p class="sub">${
          tab === 'overview'
            ? 'What personal data you hold, where it lives and where it goes: your systems, classifications, assessments, processing activities and data flows.'
            : tab === 'systems'
              ? 'Every system that holds or receives personal data: who owns it, what it holds, where, and how requests and consent reach it.'
              : tab === 'classification'
                ? 'What kinds of personal data you hold: data categories and types with their sensitivity, and every field, data class and store the scans found.'
                : 'Where personal data goes: from the systems that collect it, through the ones that process it, to the ones and the third parties that receive it.'
        }</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="acc" id="dm-run-pipeline">Run Automated Lineage Pipeline</button>
        <button id="dm-export-csv">Export CSV</button>
      </div>
    </div>

    <div class="tp-tabs">
      ${[
        ['overview', 'Overview'],
        ['systems', 'Systems'],
        ['classification', 'Classification'],
        ['flows', 'Data flows'],
      ]
        .map(
          ([id, label]) =>
            `<button class="tp-tab ${tab === id ? 'on' : ''}" data-dm-tab="${id}">${label}</button>`
        )
        .join('')}
    </div>

    ${
      dataMapUiState.lastPipelineResult
        ? `<div class="card" style="margin-bottom:14px;border-color:#6d28d9;background:#f5f3ff">
            <b>Automated Pipeline Executed (Inventory → Classification → RoPA → Data Lineage):</b>
            ${dataMapUiState.lastPipelineResult.fieldsClassified} fields classified ·
            ${dataMapUiState.lastPipelineResult.ropaCreated} RoPA drafts created ·
            ${dataMapUiState.lastPipelineResult.ropaUpdated} RoPA updated ·
            ${dataMapUiState.lastPipelineResult.suggestedCreated} suggested lineage flows generated.
          </div>`
        : ''
    }

    ${renderModalForm({ assets, activities, categories })}
  `;

  // ---------------- TAB 1: OVERVIEW ----------------
  if (tab === 'overview') {
    return `
      ${headerHtml}
      <div class="grid g5" style="margin-bottom:16px">
        <div>
          <div class="stat-card" data-dm-tab="systems">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <div class="stat-num">${assets.length}</div><span class="mute">&rsaquo;</span>
            </div>
            <div>Systems</div>
          </div>
          <div style="margin-top:8px">
            <button class="link-btn" data-dm-openform="add_system">+ Add System</button>
            <button class="link-btn" onclick="location.hash='integrations'">Connect System (10 Integrations)</button>
          </div>
        </div>

        <div>
          <div class="stat-card" data-dm-tab="classification">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <div class="stat-num">${clsOverview.summary.totalClassifications}</div><span class="mute">&rsaquo;</span>
            </div>
            <div>Classifications</div>
          </div>
          <div style="margin-top:8px">
            <button class="link-btn" data-dm-openform="add_category">Create Data Category</button>
            <button class="link-btn" data-dm-openform="add_type">Create Data Type</button>
          </div>
        </div>

        <div>
          <div class="stat-card" data-dm-openform="add_assessment">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <div class="stat-num">${assessments.length}</div><span class="mute">&rsaquo;</span>
            </div>
            <div>Assessments</div>
          </div>
          <div style="margin-top:8px">
            <button class="link-btn" data-dm-openform="add_assessment">Create Assessment</button>
          </div>
        </div>

        <div>
          <div class="stat-card" onclick="location.hash='ropa'">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <div class="stat-num">${activities.length}</div><span class="mute">&rsaquo;</span>
            </div>
            <div>Processing Activities</div>
          </div>
          <div style="margin-top:8px">
            <button class="link-btn" data-dm-openform="add_activity">Create Processing Activity</button>
          </div>
        </div>

        <div>
          <div class="stat-card" data-dm-tab="flows">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <div class="stat-num">${rawFlows.length}</div><span class="mute">&rsaquo;</span>
            </div>
            <div>Data Flows</div>
          </div>
          <div style="margin-top:8px">
            <button class="link-btn" data-dm-openform="add_flow">Add Data Flow</button>
          </div>
        </div>
      </div>

      <div class="card" style="margin-bottom:14px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
          <div>
            <h3 style="margin:0">Automated Data Lineage Pipeline</h3>
            <div class="mute">Last run: ${esc(ago(state.pipelineLastRunAt))} · Automates discovery-to-lineage mapping across your workspace</div>
          </div>
          <button class="pri" id="dm-run-pipeline-2">Run Pipeline Now</button>
        </div>
        <div class="pipeline-bar">
          <div class="pipe-step" data-dm-tab="systems" style="cursor:pointer">
            <small>Stage 1 · Data Inventory</small>
            <b>${assets.length} Systems · ${(state.integrations || []).length} Integrations</b>
            <span class="mute">${clsOverview.fieldRows.length + clsOverview.unclassifiedFields.length} fields discovered</span>
          </div>
          <div class="pipe-step" data-dm-tab="classification" style="cursor:pointer">
            <small>Stage 2 · Data Classification</small>
            <b>${clsOverview.summary.classifiedFieldCount} Classified Fields</b>
            <span class="mute">${clsOverview.summary.unclassifiedCount} need data type</span>
          </div>
          <div class="pipe-step" onclick="location.hash='ropa'" style="cursor:pointer">
            <small>Stage 3 · RoPA Activities</small>
            <b>${activities.length} Activities (${activities.filter((a) => a.status === 'Draft').length} Draft)</b>
            <span class="mute">Preserves manual legal bases</span>
          </div>
          <div class="pipe-step" data-dm-tab="flows" style="cursor:pointer">
            <small>Stage 4 · Automated Lineage</small>
            <b>${rawFlows.length} Active · ${suggestedFlows.length} Suggested</b>
            <span class="mute">Auto-inferred system &amp; vendor flows</span>
          </div>
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <div>
            <h3 style="margin:0">RoPA &amp; Live Data Map</h3>
            <span class="mute">Explore your live data map across 4 governance columns or switch to Systems, Classification, and Data flows above.</span>
          </div>
          <button class="sm" data-dm-tab="flows">Explore Data flows &rsaquo;</button>
        </div>
        ${
          assets.length
            ? `<div style="overflow-x:auto">${renderLineageGraph({
                graphData,
                selection: null,
                viewMode: 'four_col',
                granularity: 'system',
              })}</div>`
            : '<div class="empty">No systems loaded yet. Import JSON/CSV in <a href="#import">Import &amp; Mock Mode</a> or enable Mock Data.</div>'
        }
      </div>
    `;
  }

  // ---------------- TAB 2: SYSTEMS ----------------
  if (tab === 'systems') {
    const q = dataMapUiState.sysSearch.trim().toLowerCase();
    const filtered = sysProfiles.filter(({ asset, gov }) => {
      if (dataMapUiState.sysSensitivity && gov.sensitivity !== dataMapUiState.sysSensitivity) return false;
      if (dataMapUiState.sysRisk && gov.risk !== dataMapUiState.sysRisk) return false;
      if (q) {
        const hay = [asset.name, asset.type, asset.owner, ...(asset.fields || []), ...(asset.dataCategories || [])]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const totalIssues = sysProfiles.reduce((acc, s) => acc + s.gov.issues.length, 0);
    const newFound = sysProfiles.filter((s) => s.asset.discoveryStatus.includes('Discovered') || s.asset.discoveryStatus.includes('Pending')).length;

    return `
      ${headerHtml}
      <div class="grid g4" style="margin-bottom:14px">
        <div class="stat-card">
          <div class="mute">Systems</div>
          <div class="stat-num">${assets.length}</div>
          <div class="mute">On the data map</div>
        </div>
        <div class="stat-card warn-tint">
          <div class="mute">Issues</div>
          <div class="stat-num">${totalIssues}</div>
          <div class="mute">${sysProfiles.filter((s) => !s.gov.hasOwner).length} without an owner</div>
        </div>
        <div class="stat-card acc-tint">
          <div class="mute">New systems / pending</div>
          <div class="stat-num">${newFound}</div>
          <div class="mute">${newFound ? 'Ready for review' : 'Nothing to review'}</div>
        </div>
        <button class="cta-card" data-dm-openform="add_system">
          <small>Add a system</small>
          <b>+ Add System</b>
        </button>
      </div>

      <div class="card" style="margin-bottom:14px;padding:10px 14px">
        <div class="form" style="margin:0">
          <button class="sm ${dataMapUiState.sysSubMode === 'systems' ? 'pri' : ''}" data-dm-syssub="systems">Systems</button>
          <button class="sm ${dataMapUiState.sysSubMode === 'connections' ? 'pri' : ''}" data-dm-syssub="connections">Connections (${rawFlows.length})</button>
          <input id="dm-sys-search" type="search" placeholder="Search systems, fields, owners..." value="${esc(dataMapUiState.sysSearch)}" style="flex:1;min-width:200px">
          <select id="dm-sys-sens">
            <option value="">Sensitivity: All</option>
            <option value="Sensitive"${dataMapUiState.sysSensitivity === 'Sensitive' ? ' selected' : ''}>Sensitive</option>
            <option value="Personal"${dataMapUiState.sysSensitivity === 'Personal' ? ' selected' : ''}>Personal</option>
            <option value="Not defined"${dataMapUiState.sysSensitivity === 'Not defined' ? ' selected' : ''}>Not defined</option>
          </select>
          <select id="dm-sys-risk">
            <option value="">Risk: All</option>
            <option value="Critical risk"${dataMapUiState.sysRisk === 'Critical risk' ? ' selected' : ''}>Critical risk</option>
            <option value="High"${dataMapUiState.sysRisk === 'High' ? ' selected' : ''}>High</option>
            <option value="Medium"${dataMapUiState.sysRisk === 'Medium' ? ' selected' : ''}>Medium</option>
            <option value="Low"${dataMapUiState.sysRisk === 'Low' ? ' selected' : ''}>Low</option>
          </select>
          <button class="sm ${dataMapUiState.sysLayout === 'cards' ? 'pri' : ''}" data-dm-syslay="cards">Cards</button>
          <button class="sm ${dataMapUiState.sysLayout === 'list' ? 'pri' : ''}" data-dm-syslay="list">List</button>
        </div>
      </div>

      ${
        dataMapUiState.sysSubMode === 'connections'
          ? `<div class="card" style="overflow-x:auto">
              <table>
                <tr><th>Source</th><th>Destination</th><th>Activity</th><th>Legal Basis</th><th>Verification</th><th>Source</th></tr>
                ${
                  rawFlows.length
                    ? rawFlows
                        .map((f) => {
                          const sN = assets.find((a) => a.id === f.sourceSystemId)?.name || f.sourceSystemId;
                          const dN = assets.find((a) => a.id === f.destinationSystemId)?.name || f.destinationSystemId;
                          const aN = activities.find((p) => p.id === f.processingActivityId)?.name || '-';
                          return `<tr><td><b>${esc(sN)}</b></td><td><b>${esc(dN)}</b></td><td>${esc(aN)}</td><td>${esc(formatBasis(f.legalBasis))}</td><td>${pill(f.verificationStatus === 'Verified' ? 'ok' : 'warn', f.verificationStatus)}</td><td class="mute">${esc(f.relationshipSource)}</td></tr>`;
                        })
                        .join('')
                    : '<tr><td colspan="6" class="empty">No connections yet.</td></tr>'
                }
              </table>
            </div>`
          : filtered.length === 0
            ? '<div class="card"><div class="empty">No systems match your filter. Add a system or import data.</div></div>'
            : dataMapUiState.sysLayout === 'list'
              ? `<div class="card" style="overflow-x:auto">
                  <table>
                    <tr><th>System</th><th>Type</th><th>Owner</th><th>Sensitivity</th><th>Inherent Risk</th><th>Connections</th><th>Completion</th></tr>
                    ${filtered
                      .map(
                        ({ asset, gov }) => `
                        <tr>
                          <td><b>${esc(asset.name)}</b></td>
                          <td>${esc(asset.type)}</td>
                          <td>${gov.hasOwner ? esc(asset.owner) : pill('warn', 'No owner')}</td>
                          <td>${sensitivityPill(gov.sensitivity)}</td>
                          <td>${riskPill(gov.risk)}</td>
                          <td>${gov.connectionCount} connection(s)</td>
                          <td>${gov.completionPct}%</td>
                        </tr>
                      `
                      )
                      .join('')}
                  </table>
                </div>`
              : `<div class="sys-grid">
                  ${filtered
                    .map(
                      ({ asset, gov }) => `
                      <div class="card">
                        <div style="display:flex;justify-content:space-between;align-items:start;gap:10px;margin-bottom:8px">
                          <div>
                            <b style="font-size:14.5px">${esc(asset.name)}</b>
                            <div class="mute">${esc(asset.classification === 'External' ? 'Vendor' : asset.type)} · ${(asset.fields || []).length} fields</div>
                          </div>
                          ${completionRing(gov.completionPct)}
                        </div>

                        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
                          ${pill('', `${gov.connectionCount} connection${gov.connectionCount === 1 ? '' : 's'}`)}
                          ${gov.connected ? pill('ok', 'Connected') : pill('', 'Not connected')}
                        </div>

                        ${
                          !gov.hasOwner && (asset.fields || []).length > 0
                            ? `<div style="margin-bottom:8px">${pill('warn', 'No owner, holds personal data')}</div>`
                            : ''
                        }

                        <div class="rw"><span class="mute" style="flex:1">Owner</span><span>${gov.hasOwner ? esc(asset.owner) : 'No owner'}</span></div>
                        <div class="rw"><span class="mute" style="flex:1">Residency</span><span>${asset.residency ? pill('blue', asset.residency) : pill('warn', 'No residency')}</span></div>
                        <div class="rw"><span class="mute" style="flex:1">Data sensitivity</span>${sensitivityPill(gov.sensitivity)}</div>
                        <div class="rw"><span class="mute" style="flex:1">Inherent risk</span>${riskPill(asset.assessmentRisk || gov.risk)}</div>

                        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
                          <span class="cap-chip">Rights orchestration</span>
                          <span class="cap-chip">Data discovery</span>
                          <button class="sm" style="margin-left:auto" data-dm-inspectnode="${esc(asset.id)}">Inspect Flow &rsaquo;</button>
                        </div>
                      </div>
                    `
                    )
                    .join('')}
                </div>`
      }
    `;
  }

  // ---------------- TAB 3: CLASSIFICATION ----------------
  if (tab === 'classification') {
    const cs = clsOverview.summary;
    const sub = dataMapUiState.clsSubTab;
    const cq = dataMapUiState.clsSearch.trim().toLowerCase();

    return `
      ${headerHtml}
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px">
        <div class="form" style="margin:0">
          ${[
            ['categories', 'Categories & types'],
            ['summary', 'Summary'],
            ['types', 'Data classes'],
            ['fields', 'Fields'],
            ['stores', 'Data stores'],
          ]
            .map(
              ([id, lbl]) =>
                `<button class="sm ${sub === id ? 'acc' : ''}" data-dm-clssub="${id}">${lbl}</button>`
            )
            .join('')}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button id="dm-auto-classify">Auto-Classify Inventory</button>
          <button data-dm-openform="add_category">Create data category</button>
          <button class="pri" data-dm-openform="add_type">+ Create data type</button>
        </div>
      </div>

      <div class="grid g4" style="margin-bottom:14px">
        <div class="stat-card">
          <div class="mute">Classifications</div>
          <div class="stat-num" style="color:#6d28d9">${cs.totalClassifications}</div>
          <div class="mute">${cs.categoryCount} categories · ${cs.typeCount} types</div>
        </div>
        <div class="stat-card">
          <div class="mute">Your own</div>
          <div class="stat-num">${cs.customTotal}</div>
          <div class="mute">${cs.customCategoryCount} categories · ${cs.customTypeCount} types</div>
        </div>
        <div class="stat-card">
          <div class="mute">Fields classified</div>
          <div class="stat-num">${cs.classifiedFieldCount}</div>
          <div class="mute">Resolved to a data type</div>
        </div>
        <div class="stat-card warn-tint">
          <div class="mute">Without a data type</div>
          <div class="stat-num">${cs.unclassifiedCount}</div>
          <div class="mute">${cs.unclassifiedCount ? 'Create a data type that matches them' : 'All inventory fields classified'}</div>
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">
          <div class="mute">Your own types are matched first before built-in taxonomy rules.</div>
          <input id="dm-cls-search" type="search" placeholder="Search categories, types or fields..." value="${esc(dataMapUiState.clsSearch)}" style="min-width:240px">
        </div>

        ${
          sub === 'categories' || sub === 'summary'
            ? `<table>
                <tr><th>Data category</th><th>Sensitivity</th><th>Counts as</th><th>Types</th><th>Fields</th><th>Systems</th></tr>
                ${categories
                  .filter((c) => !cq || (c.name + ' ' + c.description).toLowerCase().includes(cq))
                  .map(
                    (c) => `
                    <tr>
                      <td><b>${esc(c.name)}</b> ${c.builtIn ? '' : pill('acc', 'Custom')}<br><span class="mute">${esc(c.description)}</span></td>
                      <td>${sensitivityPill(c.sensitivity)}</td>
                      <td class="mute">${esc(c.countsAs)}</td>
                      <td>${c.typeCount}</td>
                      <td>${c.fieldCount}</td>
                      <td>${c.systemCount}</td>
                    </tr>
                  `
                  )
                  .join('')}
              </table>`
            : sub === 'types'
              ? `<table>
                  <tr><th>Data type</th><th>Category</th><th>Sensitivity</th><th>Matching Patterns</th><th>Fields Found</th><th>Systems</th></tr>
                  ${types
                    .filter((t) => !cq || (t.name + ' ' + t.categoryName + ' ' + (t.patterns || []).join(' ')).toLowerCase().includes(cq))
                    .map(
                      (t) => `
                      <tr>
                        <td><b>${esc(t.name)}</b> ${t.builtIn ? '' : pill('acc', 'Custom')}</td>
                        <td class="mute">${esc(t.categoryName)}</td>
                        <td>${sensitivityPill(t.sensitivity)}</td>
                        <td>${chipList(t.patterns)}</td>
                        <td>${t.fieldCount}</td>
                        <td>${t.systemCount}</td>
                      </tr>
                    `
                    )
                    .join('')}
                </table>`
              : sub === 'fields'
                ? `<table>
                    <tr><th>Field</th><th>System</th><th>Matched Data Type</th><th>Category</th><th>Sensitivity</th></tr>
                    ${
                      clsOverview.fieldRows.length || clsOverview.unclassifiedFields.length
                        ? [
                            ...clsOverview.fieldRows
                              .filter((r) => !cq || (r.field + ' ' + r.assetName + ' ' + r.typeName).toLowerCase().includes(cq))
                              .map(
                                (r) => `
                                <tr>
                                  <td><code>${esc(r.field)}</code></td>
                                  <td>${esc(r.assetName)}</td>
                                  <td><b>${esc(r.typeName)}</b></td>
                                  <td class="mute">${esc(r.categoryName)}</td>
                                  <td>${sensitivityPill(r.sensitivity)}</td>
                                </tr>
                              `
                              ),
                            ...clsOverview.unclassifiedFields
                              .filter((u) => !cq || (u.field + ' ' + u.assetName).toLowerCase().includes(cq))
                              .map(
                                (u) => `
                                <tr>
                                  <td><code>${esc(u.field)}</code></td>
                                  <td>${esc(u.assetName)}</td>
                                  <td>${pill('warn', 'Without a data type')}</td>
                                  <td class="mute">-</td>
                                  <td>${pill('', 'Unclassified')}</td>
                                </tr>
                              `
                              ),
                          ].join('')
                        : '<tr><td colspan="5" class="empty">No fields in inventory yet. Import systems or enable Mock Data.</td></tr>'
                    }
                  </table>`
                : `<table>
                    <tr><th>Data Store / System</th><th>Fields</th><th>Classified</th><th>Unclassified</th><th>Sensitivity</th></tr>
                    ${
                      sysProfiles.length
                        ? sysProfiles
                            .map(
                              ({ asset, gov }) => `
                              <tr>
                                <td><b>${esc(asset.name)}</b></td>
                                <td>${(asset.fields || []).length}</td>
                                <td>${gov.classifiedCount}</td>
                                <td>${gov.unclassifiedCount ? pill('warn', gov.unclassifiedCount) : '0'}</td>
                                <td>${sensitivityPill(gov.sensitivity)}</td>
                              </tr>
                            `
                            )
                            .join('')
                        : '<tr><td colspan="5" class="empty">No data stores in workspace yet.</td></tr>'
                    }
                  </table>`
        }
      </div>
    `;
  }

  // ---------------- TAB 4: DATA FLOWS (AUTOMATED LINEAGE) ----------------
  const m = graphData.metrics;
  const needReviewCount = rawFlows.filter((f) => f.verificationStatus !== 'Verified' || !f.purpose || f.legalBasis === 'none').length;

  let sideContent = '';
  if (dataMapUiState.sideTab === 'retention') {
    sideContent = renderRetentionDetails({ retentionOverview });
  } else if (dataMapUiState.sideTab === 'workflows') {
    sideContent = renderWorkflowDetails({ workflows, executions });
  } else if (dataMapUiState.sideTab === 'transfers') {
    const assetName = (id) => assets.find((a) => a.id === id)?.name || id;
    sideContent = `
      <h3 style="margin:0 0 6px">Data Transfer Events (${transferEvents.length})</h3>
      <p class="mute" style="margin:0 0 8px">Runtime transfers evaluated by the Privacy Gate.</p>
      ${
        transferEvents.length
          ? transferEvents
              .slice(0, 10)
              .map(
                (ev) => `
                <div class="rw" style="display:block;font-size:12px">
                  <div style="display:flex;justify-content:space-between"><b>${esc(assetName(ev.sourceSystemId))} → ${esc(assetName(ev.destinationSystemId))}</b>${pill(ev.decision === 'PERMITTED' ? 'ok' : 'bad', ev.decision)}</div>
                  <div class="mute">${esc(ev.customerId)} · ${esc(ev.purpose)} · <code>${esc(ev.referenceId)}</code></div>
                </div>
              `
              )
              .join('')
          : '<div class="empty">No transfer events logged yet.</div>'
      }
    `;
  } else if (dataMapUiState.selection?.type === 'node') {
    const node = graphData.nodes.find((n) => n.id === dataMapUiState.selection.id);
    sideContent = node
      ? renderAssetDetails({ node, graphData, traceDirection: dataMapUiState.traceDirection })
      : renderFindingsPanel({ graphData });
  } else if (dataMapUiState.selection?.type === 'flow') {
    const edge = graphData.edges.find((e) => e.flowId === dataMapUiState.selection.flowId);
    const raw = graphData.rawFlows.find((f) => f.id === dataMapUiState.selection.flowId);
    const flowObj = edge?.flow || raw;
    sideContent = flowObj
      ? `
        ${
          flowObj.isSuggested
            ? `<div class="card" style="margin-bottom:10px;border-color:#6d28d9;background:#f5f3ff">
                 <b>Suggested Automated Flow</b>
                 <p class="mute" style="margin:4px 0 8px">Inferred from Inventory → Classification → RoPA pipeline.</p>
                 <button class="sm acc" data-dm-acceptflow="${esc(flowObj.id)}">Accept Suggested Flow</button>
               </div>`
            : ''
        }
        ${renderFlowDetails({ flow: flowObj, activities })}
      `
      : renderFindingsPanel({ graphData });
  } else {
    sideContent = renderFindingsPanel({ graphData });
  }

  return `
    ${headerHtml}
    <div class="grid g4" style="margin-bottom:14px">
      <div class="stat-card">
        <div class="mute">Data flows</div>
        <div class="stat-num">${m.totalFlows}</div>
        <div class="mute">Between ${m.totalAssets} systems &amp; ${m.externalVendors} external recipients</div>
      </div>
      <div class="stat-card warn-tint">
        <div class="mute">Need review</div>
        <div class="stat-num">${needReviewCount}</div>
        <div class="mute">${m.flowsWithoutApprovedPurpose} unapproved · ${m.unverifiedRelationships} unverified</div>
      </div>
      <div class="stat-card acc-tint">
        <div class="mute">Suggested flows</div>
        <div class="stat-num">${suggestedFlows.length}</div>
        <div class="mute">${
          suggestedFlows.length
            ? `<button class="sm acc" id="dm-accept-all-sugg" style="margin-top:4px">Accept All (${suggestedFlows.length})</button>`
            : 'Run pipeline to infer flows'
        }</div>
      </div>
      <button class="cta-card" data-dm-openform="add_flow">
        <small>Record where data goes</small>
        <b>+ Add flow</b>
      </button>
    </div>

    <div class="card" style="margin-bottom:14px;padding:10px 14px">
      <div class="form" style="margin:0">
        <button class="sm ${dataMapUiState.flowView === 'graph' ? 'pri' : ''}" data-dm-fview="graph">Graph</button>
        <button class="sm ${dataMapUiState.flowView === 'geography' ? 'pri' : ''}" data-dm-fview="geography">Geography</button>
        <button class="sm ${dataMapUiState.flowView === 'list' ? 'pri' : ''}" data-dm-fview="list">Table</button>
        <button class="sm ${dataMapUiState.lineageViewMode === 'four_col' ? 'pri' : ''}" data-dm-lmode="four_col">4-Column</button>
        <button class="sm ${dataMapUiState.lineageViewMode === 'system_only' ? 'pri' : ''}" data-dm-lmode="system_only">Systems Pipeline</button>
        <select id="dm-gran">
          <option value="system"${dataMapUiState.granularity === 'system' ? ' selected' : ''}>Level: Systems</option>
          <option value="dataset"${dataMapUiState.granularity === 'dataset' ? ' selected' : ''}>Level: Datasets</option>
          <option value="field"${dataMapUiState.granularity === 'field' ? ' selected' : ''}>Level: Fields</option>
        </select>
        <input id="dm-fl-search" type="search" placeholder="Find a system, field (PAN, Aadhaar)..." value="${esc(dataMapUiState.filters.query)}" style="flex:1;min-width:190px">
        <select id="dm-fl-basis">
          <option value="">All legal bases</option>
          ${LEGAL_BASES.map((b) => `<option value="${esc(b.id)}"${dataMapUiState.filters.legalBasis === b.id ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}
        </select>
        <select id="dm-fl-cust">
          <option value="">All customers</option>
          ${graphData.customers.map((c) => `<option value="${esc(c.id)}"${dataMapUiState.filters.customerId === c.id ? ' selected' : ''}>${esc(c.name)} (${esc(c.id)})</option>`).join('')}
        </select>
        <label style="display:flex;align-items:center;gap:5px;font-size:12.5px;cursor:pointer">
          <input type="checkbox" id="dm-fl-sugg"${dataMapUiState.includeSuggested ? ' checked' : ''}> Suggested (${suggestedFlows.length})
        </label>
      </div>
    </div>

    <div class="lgwrap">
      <div class="card" style="overflow-x:auto">
        ${
          dataMapUiState.flowView === 'geography'
            ? (() => {
                const groups = new Map();
                assets.forEach((a) => {
                  const reg = a.residency || 'No residency assigned';
                  if (!groups.has(reg)) groups.set(reg, []);
                  groups.get(reg).push(a);
                });
                const crossBorder = graphData.rawFlows.filter((f) => {
                  const sR = assets.find((a) => a.id === f.sourceSystemId)?.residency || 'No residency';
                  const dR = assets.find((a) => a.id === f.destinationSystemId)?.residency || 'No residency';
                  return sR !== dR;
                });
                return `
                  <h3 style="margin:0 0 6px">Geography &amp; Cross-Border Data Residency</h3>
                  <p class="mute" style="margin:0 0 10px">${crossBorder.length} cross-border or cross-region flow(s) detected across ${groups.size} residency zone(s).</p>
                  <div class="sys-grid" style="margin-bottom:14px">
                    ${[...groups.entries()]
                      .map(
                        ([reg, list]) => `
                        <div class="card" style="background:var(--bg)">
                          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
                            <b>${esc(reg)}</b>
                            ${reg.includes('No residency') ? pill('warn', list.length + ' system(s)') : pill('blue', list.length + ' system(s)')}
                          </div>
                          ${list.map((a) => `<div class="rw" style="font-size:12.5px"><span style="flex:1">${esc(a.name)}</span>${pill(a.classification === 'External' ? 'bad' : '', a.classification)}</div>`).join('')}
                        </div>
                      `
                      )
                      .join('')}
                  </div>
                  <h3 style="margin:0 0 6px">Cross-Border / Cross-Region Flows (${crossBorder.length})</h3>
                  <table>
                    <tr><th>Flow</th><th>Source Region</th><th>Destination Region</th><th>Transfer Method</th><th>Safeguard / Legal Basis</th></tr>
                    ${
                      crossBorder.length
                        ? crossBorder
                            .map((f) => {
                              const srcA = assets.find((a) => a.id === f.sourceSystemId);
                              const dstA = assets.find((a) => a.id === f.destinationSystemId);
                              return `<tr data-lgedge="${esc(f.id)}" style="cursor:pointer"><td><b>${esc(srcA?.name || f.sourceSystemId)} → ${esc(dstA?.name || f.destinationSystemId)}</b></td><td>${pill('blue', srcA?.residency || 'No residency')}</td><td>${pill(dstA?.residency ? 'warn' : 'bad', dstA?.residency || 'No residency')}</td><td class="mute">${esc(f.transferMethod)}</td><td>${esc(formatBasis(f.legalBasis))}</td></tr>`;
                            })
                            .join('')
                        : '<tr><td colspan="5" class="empty">No cross-border flows detected.</td></tr>'
                    }
                  </table>
                `;
              })()
            : dataMapUiState.flowView === 'list'
            ? `<table>
                <tr><th>Source</th><th>Destination</th><th>Activity</th><th>Legal Basis</th><th>Fields</th><th>Status</th></tr>
                ${
                  graphData.rawFlows.length
                    ? graphData.rawFlows
                        .map((f) => {
                          const sN = assets.find((a) => a.id === f.sourceSystemId)?.name || f.sourceSystemId;
                          const dN = assets.find((a) => a.id === f.destinationSystemId)?.name || f.destinationSystemId;
                          const aN = activities.find((p) => p.id === f.processingActivityId)?.name || '-';
                          return `<tr data-lgedge="${esc(f.id)}" style="cursor:pointer"><td><b>${esc(sN)}</b></td><td><b>${esc(dN)}</b></td><td>${esc(aN)}</td><td>${esc(formatBasis(f.legalBasis))}</td><td>${chipList((f.dataFields || []).slice(0, 3))}</td><td>${f.isSuggested ? pill('acc', 'Suggested') : pill(f.verificationStatus === 'Verified' ? 'ok' : 'warn', f.verificationStatus)}</td></tr>`;
                        })
                        .join('')
                    : '<tr><td colspan="6" class="empty">No flows in workspace. Add a flow, run Automated Pipeline, or import data.</td></tr>'
                }
              </table>`
            : renderLineageGraph({
                graphData,
                selection: dataMapUiState.selection,
                viewMode: dataMapUiState.lineageViewMode,
                traceDirection: dataMapUiState.traceDirection,
                granularity: dataMapUiState.granularity,
              })
        }
      </div>

      <div class="card" id="lgpanel" aria-live="polite">
        <div class="form" style="margin-bottom:10px;border-bottom:1px solid var(--line);padding-bottom:8px">
          <button class="sm ${dataMapUiState.sideTab === 'details' ? 'pri' : ''}" data-lgtab="details">Details</button>
          <button class="sm ${dataMapUiState.sideTab === 'transfers' ? 'pri' : ''}" data-lgtab="transfers">Transfers (${transferEvents.length})</button>
          <button class="sm ${dataMapUiState.sideTab === 'retention' ? 'pri' : ''}" data-lgtab="retention">Retention</button>
          <button class="sm ${dataMapUiState.sideTab === 'workflows' ? 'pri' : ''}" data-lgtab="workflows">Workflows</button>
        </div>
        ${sideContent}
      </div>
    </div>
  `;
}

export function bindDataMapHandlers(rerender) {
  const runPipeline = async () => {
    try {
      const res = await runAutomatedGovernancePipeline({ autoAcceptSuggested: false });
      dataMapUiState.lastPipelineResult = res;
      showToast(`Pipeline complete: ${res.fieldsClassified} classified, ${res.suggestedCreated} suggested flows`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  };

  document.getElementById('dm-run-pipeline')?.addEventListener('click', runPipeline);
  document.getElementById('dm-run-pipeline-2')?.addEventListener('click', runPipeline);

  document.getElementById('dm-auto-classify')?.addEventListener('click', async () => {
    await runPipeline();
  });

  document.getElementById('dm-accept-all-sugg')?.addEventListener('click', async () => {
    const res = await acceptAllSuggestedFlows();
    showToast(`Accepted ${res.accepted} suggested data flow(s)`);
    rerender();
  });

  document.getElementById('dm-export-csv')?.addEventListener('click', async () => {
    const csv = await exportFlowsCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'trueprivacy-data-map.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Exported Data Map CSV');
  });

  // Search & filters
  let timer;
  document.getElementById('dm-sys-search')?.addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { dataMapUiState.sysSearch = e.target.value; rerender(); }, 180);
  });
  document.getElementById('dm-sys-sens')?.addEventListener('change', (e) => {
    dataMapUiState.sysSensitivity = e.target.value;
    rerender();
  });
  document.getElementById('dm-sys-risk')?.addEventListener('change', (e) => {
    dataMapUiState.sysRisk = e.target.value;
    rerender();
  });
  document.getElementById('dm-cls-search')?.addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { dataMapUiState.clsSearch = e.target.value; rerender(); }, 180);
  });
  document.getElementById('dm-fl-search')?.addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { dataMapUiState.filters.query = e.target.value; rerender(); }, 180);
  });
  document.getElementById('dm-fl-basis')?.addEventListener('change', (e) => {
    dataMapUiState.filters.legalBasis = e.target.value;
    rerender();
  });
  document.getElementById('dm-fl-cust')?.addEventListener('change', (e) => {
    dataMapUiState.filters.customerId = e.target.value;
    rerender();
  });
  document.getElementById('dm-fl-sugg')?.addEventListener('change', (e) => {
    dataMapUiState.includeSuggested = e.target.checked;
    rerender();
  });
  document.getElementById('dm-gran')?.addEventListener('change', (e) => {
    dataMapUiState.granularity = e.target.value;
    rerender();
  });

  // Modal creations
  document.getElementById('dm-create-system')?.addEventListener('click', async () => {
    try {
      await createAsset({
        name: document.getElementById('dm-sys-name').value,
        type: document.getElementById('dm-sys-type').value,
        lineageColumn: document.getElementById('dm-sys-col').value,
        classification: document.getElementById('dm-sys-class').value,
        owner: document.getElementById('dm-sys-owner').value || 'No owner',
        fields: document.getElementById('dm-sys-fields').value,
      });
      dataMapUiState.modalForm = null;
      showToast('System added to inventory');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('dm-create-cat')?.addEventListener('click', async () => {
    try {
      await createDataCategory({
        name: document.getElementById('dm-cat-name').value,
        description: document.getElementById('dm-cat-desc').value,
        sensitivity: document.getElementById('dm-cat-sens').value,
        countsAs: document.getElementById('dm-cat-counts').value,
      });
      dataMapUiState.modalForm = null;
      showToast('Data category created');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('dm-create-dt')?.addEventListener('click', async () => {
    try {
      await createDataType({
        name: document.getElementById('dm-dt-name').value,
        categoryId: document.getElementById('dm-dt-cat').value,
        sensitivity: document.getElementById('dm-dt-sens').value,
        patterns: document.getElementById('dm-dt-patterns').value,
      });
      dataMapUiState.modalForm = null;
      showToast('Custom data type created');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('dm-create-pa')?.addEventListener('click', async () => {
    try {
      await createProcessingActivity({
        name: document.getElementById('dm-pa-name').value,
        purpose: document.getElementById('dm-pa-purpose').value,
        legalBasis: document.getElementById('dm-pa-basis').value,
        dataCategories: document.getElementById('dm-pa-cats').value,
      });
      dataMapUiState.modalForm = null;
      showToast('Processing activity created');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('dm-create-flow')?.addEventListener('click', async () => {
    try {
      await createDataFlow({
        sourceSystemId: document.getElementById('dm-fl-src').value,
        destinationSystemId: document.getElementById('dm-fl-dst').value,
        processingActivityId: document.getElementById('dm-fl-pa').value || null,
        legalBasis: document.getElementById('dm-fl-basis').value,
        transferMethod: document.getElementById('dm-fl-method').value,
        dataFields: document.getElementById('dm-fl-fields').value,
      });
      dataMapUiState.modalForm = null;
      showToast('Data flow added');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('dm-create-assess')?.addEventListener('click', async () => {
    try {
      const assess = await createDpiaAssessment({
        title: document.getElementById('dm-as-name').value,
        assetId: document.getElementById('dm-as-asset').value,
        processesSensitive: document.getElementById('dm-as-sens').checked,
        externalVendor: document.getElementById('dm-as-ext').checked,
        crossBorder: document.getElementById('dm-as-xb').checked,
        automatedDecision: document.getElementById('dm-as-auto').checked,
        controlsVerified: document.getElementById('dm-as-ctrl').checked,
      });
      dataMapUiState.modalForm = null;
      showToast(`DPIA saved: ${assess.risk} (${assess.score}/100)`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  const view = document.getElementById('view');
  view.onclick = async (e) => {
    const t = e.target;
    const tabEl = t.closest('[data-dm-tab]');
    if (tabEl) {
      dataMapUiState.activeTab = tabEl.dataset.dmTab;
      rerender();
      return;
    }
    const openF = t.closest('[data-dm-openform]');
    if (openF) {
      dataMapUiState.modalForm = openF.dataset.dmOpenform;
      rerender();
      return;
    }
    if (t.closest('[data-dm-closeform]')) {
      dataMapUiState.modalForm = null;
      rerender();
      return;
    }
    const sysSub = t.closest('[data-dm-syssub]');
    if (sysSub) {
      dataMapUiState.sysSubMode = sysSub.dataset.dmSyssub;
      rerender();
      return;
    }
    const sysLay = t.closest('[data-dm-syslay]');
    if (sysLay) {
      dataMapUiState.sysLayout = sysLay.dataset.dmSyslay;
      rerender();
      return;
    }
    const clsSub = t.closest('[data-dm-clssub]');
    if (clsSub) {
      dataMapUiState.clsSubTab = clsSub.dataset.dmClssub;
      rerender();
      return;
    }
    const fview = t.closest('[data-dm-fview]');
    if (fview) {
      dataMapUiState.flowView = fview.dataset.dmFview;
      rerender();
      return;
    }
    const lmode = t.closest('[data-dm-lmode]');
    if (lmode) {
      dataMapUiState.lineageViewMode = lmode.dataset.dmLmode;
      rerender();
      return;
    }
    const inspectBtn = t.closest('[data-dm-inspectnode]');
    if (inspectBtn) {
      dataMapUiState.activeTab = 'flows';
      dataMapUiState.selection = { type: 'node', id: inspectBtn.dataset.dmInspectnode };
      rerender();
      return;
    }
    const acceptFlowBtn = t.closest('[data-dm-acceptflow]');
    if (acceptFlowBtn) {
      await acceptSuggestedFlow(acceptFlowBtn.dataset.dmAcceptflow);
      showToast('Suggested flow accepted into active Data Map');
      rerender();
      return;
    }

    // Graph node/edge/finding handlers
    const nodeEl = t.closest('[data-lgnode]');
    if (nodeEl) {
      dataMapUiState.selection = { type: 'node', id: nodeEl.dataset.lgnode };
      dataMapUiState.sideTab = 'details';
      dataMapUiState.traceDirection = 'both';
      rerender();
      return;
    }
    const edgeEl = t.closest('[data-lgedge]');
    if (edgeEl) {
      dataMapUiState.selection = { type: 'flow', flowId: edgeEl.dataset.lgedge };
      dataMapUiState.sideTab = 'details';
      rerender();
      return;
    }
    const fndEl = t.closest('[data-lgfinding]');
    if (fndEl) {
      dataMapUiState.selection = { type: 'finding', findingId: fndEl.dataset.lgfinding };
      dataMapUiState.sideTab = 'details';
      rerender();
      return;
    }
    const tabBtn = t.closest('[data-lgtab]');
    if (tabBtn) {
      dataMapUiState.sideTab = tabBtn.dataset.lgtab;
      rerender();
      return;
    }
    const traceBtn = t.closest('[data-lgtrace]');
    if (traceBtn) {
      dataMapUiState.traceDirection = traceBtn.dataset.lgtrace;
      rerender();
      return;
    }
    if (t.closest('[data-lgclear]')) {
      dataMapUiState.selection = null;
      rerender();
      return;
    }
    const saveFlowBtn = t.closest('[data-lgsaveflow]');
    if (saveFlowBtn) {
      try {
        await updateDataFlow(saveFlowBtn.dataset.lgsaveflow, {
          processingActivityId: document.getElementById('flow-edit-activity').value || null,
          legalBasis: document.getElementById('flow-edit-basis').value,
          verificationStatus: document.getElementById('flow-edit-verify').value,
          relationshipSource: document.getElementById('flow-edit-source').value,
        });
        showToast('Flow updated');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
      return;
    }
    const delFlowBtn = t.closest('[data-lgdeleteflow]');
    if (delFlowBtn) {
      await deleteDataFlow(delFlowBtn.dataset.lgdeleteflow);
      dataMapUiState.selection = null;
      showToast('Flow removed');
      rerender();
    }
  };
}
