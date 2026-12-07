/**
 * DataLineage Page (Phase 3 & Phase 5).
 * Interactive 4-column banking data lineage dashboard with dynamic KPIs,
 * search/filtering, asset & relationship CRUD, upstream/downstream tracing, and CSV export.
 */

import { esc, pill, showToast } from '../components/ui.js';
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
import { listProcessingActivities, LEGAL_BASES } from '../services/ropaService.js';
import { getRetentionOverview } from '../services/retentionService.js';
import { listWorkflows, listWorkflowExecutions } from '../services/workflowService.js';
import { listTransferEvents } from '../services/transferService.js';

export const lineageUiState = {
  filters: {
    query: '',
    legalBasis: '',
    verificationStatus: '',
    classification: '',
    consentOnly: false,
    customerId: '',
  },
  viewMode: 'four_col', // 'four_col' | 'system_only'
  granularity: 'system', // 'system' | 'dataset' | 'field'
  traceDirection: 'both', // 'both' | 'upstream' | 'downstream'
  selection: null, // { type: 'node', id } | { type: 'flow', flowId } | { type: 'finding', findingId }
  sideTab: 'details', // 'details' | 'transfers' | 'retention' | 'workflows'
  showForm: null, // null | 'add_flow' | 'add_asset' | { type: 'edit_asset', id }
  graphData: null,
};

export async function renderDataLineagePage() {
  const [graphData, assets, activities, retentionOverview, workflows, executions, transferEvents] = await Promise.all([
    getLineageDashboardData(lineageUiState.filters),
    listAssets(),
    listProcessingActivities(),
    getRetentionOverview(),
    listWorkflows(),
    listWorkflowExecutions(),
    listTransferEvents({ customerId: lineageUiState.filters.customerId || undefined }),
  ]);

  lineageUiState.graphData = graphData;
  const m = graphData.metrics;

  // Build side panel HTML
  let sideContent = '';
  if (lineageUiState.sideTab === 'retention') {
    sideContent = renderRetentionDetails({ retentionOverview });
  } else if (lineageUiState.sideTab === 'workflows') {
    sideContent = renderWorkflowDetails({ workflows, executions });
  } else if (lineageUiState.sideTab === 'transfers') {
    const assetName = (id) => assets.find((a) => a.id === id)?.name || id;
    sideContent = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        <h3 style="margin:0">Data Transfer Events (${transferEvents.length})</h3>
        ${pill('acc', 'Runtime Log')}
      </div>
      <p class="mute" style="margin:0 0 8px">Configured <code>data_lineage_edges</code> show possible flows; <code>data_transfer_events</code> record actual transfers permitted or blocked by the Privacy Gate.</p>
      ${
        transferEvents.length
          ? transferEvents
              .slice(0, 12)
              .map(
                (ev) => `
                <div class="rw" style="display:block;font-size:12px">
                  <div style="display:flex;justify-content:space-between;gap:6px">
                    <b>${esc(assetName(ev.sourceSystemId))} → ${esc(assetName(ev.destinationSystemId))}</b>
                    ${pill(ev.decision === 'PERMITTED' ? 'ok' : 'bad', ev.decision)}
                  </div>
                  <div class="mute">${esc(ev.customerId)} · ${esc(ev.purpose)} · Ref: <code>${esc(ev.referenceId)}</code></div>
                  <div class="mute">${esc(ev.reason)}</div>
                </div>
              `
              )
              .join('')
          : '<div class="empty">No transfer events recorded for this filter.</div>'
      }
      <div style="margin-top:10px"><button class="sm pri" onclick="location.hash='simulator'">Run FinTrust Workflow Demo</button></div>
    `;
  } else if (lineageUiState.selection?.type === 'node') {
    const node = graphData.nodes.find((n) => n.id === lineageUiState.selection.id);
    sideContent = node
      ? renderAssetDetails({ node, graphData, traceDirection: lineageUiState.traceDirection })
      : renderFindingsPanel({ graphData });
  } else if (lineageUiState.selection?.type === 'flow') {
    const edge = graphData.edges.find((e) => e.flowId === lineageUiState.selection.flowId);
    const raw = graphData.rawFlows.find((f) => f.id === lineageUiState.selection.flowId);
    const flowObj =
      edge?.flow ||
      (raw
        ? {
            ...raw,
            sourceName: assets.find((a) => a.id === raw.sourceSystemId)?.name || raw.sourceSystemId,
            destinationName: assets.find((a) => a.id === raw.destinationSystemId)?.name || raw.destinationSystemId,
            activityName: activities.find((p) => p.id === raw.processingActivityId)?.name || 'Unassigned',
            approvedPurpose: Boolean(raw.purpose && raw.legalBasis !== 'none'),
            consentCovered: !raw.consentRequired,
          }
        : null);
    sideContent = flowObj
      ? renderFlowDetails({ flow: flowObj, activities })
      : renderFindingsPanel({ graphData });
  } else {
    sideContent = renderFindingsPanel({ graphData });
  }

  // Optional inline creation/edit form
  let modalFormHtml = '';
  if (lineageUiState.showForm === 'add_flow') {
    modalFormHtml = `
      <div class="card" style="margin-bottom:12px;border-color:var(--accent)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <h3 style="margin:0">Add Simulated Data Flow Relationship</h3>
          <button class="sm" data-lgform="close">Close</button>
        </div>
        <div class="form">
          <select id="nf-src" aria-label="Source system">${assets.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select>
          <span>→</span>
          <select id="nf-dst" aria-label="Destination system">${assets.map((a, idx) => `<option value="${esc(a.id)}"${idx === 1 ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
          <select id="nf-act" aria-label="Processing activity">
            <option value="">-- Processing Activity --</option>
            ${activities.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}
          </select>
          <select id="nf-basis" aria-label="Legal basis">
            ${LEGAL_BASES.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}
          </select>
          <select id="nf-source" aria-label="Relationship source">
            ${RELATIONSHIP_SOURCES.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}
          </select>
          <select id="nf-ver" aria-label="Verification status">
            ${VERIFICATION_STATUSES.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('')}
          </select>
          <input id="nf-method" placeholder="Transfer method (e.g. HTTPS REST API)" value="HTTPS REST API" style="min-width:210px">
          <input id="nf-cats" placeholder="Categories: Identity, Financial" style="min-width:200px">
          <input id="nf-fields" placeholder="Fields: customer_id, PAN" style="min-width:200px">
          <button class="pri" id="lg-create-flow">Create Flow</button>
        </div>
      </div>
    `;
  } else if (lineageUiState.showForm === 'add_asset' || lineageUiState.showForm?.type === 'edit_asset') {
    const editing =
      lineageUiState.showForm?.type === 'edit_asset'
        ? assets.find((a) => a.id === lineageUiState.showForm.id)
        : null;
    modalFormHtml = `
      <div class="card" style="margin-bottom:12px;border-color:var(--accent)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <h3 style="margin:0">${editing ? `Edit Asset: ${esc(editing.name)}` : 'Add Data Asset / System'}</h3>
          <button class="sm" data-lgform="close">Close</button>
        </div>
        <div class="form">
          <input id="na-name" placeholder="Asset name" value="${esc(editing?.name || '')}" style="min-width:190px">
          <input id="na-type" placeholder="Type (Database, Application, Vendor)" value="${esc(editing?.type || 'Application')}" style="min-width:170px">
          <select id="na-col" aria-label="Lineage column">
            <option value="collection"${editing?.lineageColumn === 'collection' ? ' selected' : ''}>1. Collection Point</option>
            <option value="storage"${!editing || editing?.lineageColumn === 'storage' ? ' selected' : ''}>3. Internal System / Store</option>
            <option value="recipient"${editing?.lineageColumn === 'recipient' ? ' selected' : ''}>4. External Vendor / Recipient</option>
          </select>
          <select id="na-class" aria-label="Classification">
            <option value="Internal"${editing?.classification !== 'External' ? ' selected' : ''}>Internal</option>
            <option value="External"${editing?.classification === 'External' ? ' selected' : ''}>External</option>
          </select>
          <input id="na-owner" placeholder="Owner team" value="${esc(editing?.owner || '')}" style="min-width:160px">
          <input id="na-cats" placeholder="Data categories (comma separated)" value="${esc((editing?.dataCategories || []).join(', '))}" style="min-width:220px">
          <input id="na-fields" placeholder="Data fields (comma separated)" value="${esc((editing?.fields || []).join(', '))}" style="min-width:220px">
          <button class="pri" id="${editing ? 'lg-save-asset' : 'lg-create-asset'}" ${editing ? `data-assetid="${esc(editing.id)}"` : ''}>
            ${editing ? 'Save Asset' : 'Add Asset'}
          </button>
        </div>
      </div>
    `;
  }

  return `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap">
      <div>
        <h2>Data Lineage <span class="pill warn" style="vertical-align:middle">Frontend Banking Demo</span></h2>
        <p class="sub">End-to-end 4-column lineage from collection through processing purpose, internal banking systems, and external vendors. All flows shown are simulated frontend configurations.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button id="lg-sync-btn">Sync from discovery</button>
        <button id="lg-add-asset-btn">+ Add Asset</button>
        <button class="pri" id="lg-add-flow-btn">+ Add Relationship</button>
        <button id="lg-export-csv">Export CSV</button>
      </div>
    </div>

    <div class="kpis" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr));margin-bottom:12px">
      <div><span>Total data flows</span><b>${m.totalFlows}</b><span>${m.connectedSystems} connected systems</span></div>
      <div><span>Connected systems</span><b>${m.connectedSystems}</b><span>of ${m.totalAssets} total assets</span></div>
      <div><span>External vendors</span><b>${m.externalVendors}</b><span>3rd-party recipients</span></div>
      <div><span>No approved purpose</span><b>${m.flowsWithoutApprovedPurpose}</b><span>flows needing RoPA link</span></div>
      <div><span>Unverified flows</span><b>${m.unverifiedRelationships}</b><span>discovered / inferred</span></div>
      <div><span>High-risk flows</span><b>${m.highRiskFlows}</b><span>external or sensitive</span></div>
      <div><span>Retention coverage</span><b>${m.retentionCoveragePct}%</b><span>${m.coveredAssetsCount}/${m.totalGovernedAssets} assets covered</span></div>
    </div>

    ${modalFormHtml}

    <div class="card" style="margin-bottom:12px;padding:10px 14px">
      <div class="form" style="margin-bottom:0">
        <input id="lg-search" type="search" placeholder="Search asset, field (PAN, Aadhaar), purpose..." value="${esc(lineageUiState.filters.query)}" style="flex:1;min-width:210px" aria-label="Search lineage">
        <select id="lg-f-basis" aria-label="Filter by legal basis">
          <option value="">All legal bases</option>
          ${LEGAL_BASES.map((b) => `<option value="${esc(b.id)}"${lineageUiState.filters.legalBasis === b.id ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}
        </select>
        <select id="lg-f-ver" aria-label="Filter by verification">
          <option value="">All verification</option>
          ${VERIFICATION_STATUSES.map((v) => `<option value="${esc(v)}"${lineageUiState.filters.verificationStatus === v ? ' selected' : ''}>${esc(v)}</option>`).join('')}
        </select>
        <select id="lg-f-class" aria-label="Filter by classification">
          <option value="">Internal & External</option>
          <option value="Internal"${lineageUiState.filters.classification === 'Internal' ? ' selected' : ''}>Internal only</option>
          <option value="External"${lineageUiState.filters.classification === 'External' ? ' selected' : ''}>External only</option>
        </select>
        <select id="lg-f-cust" aria-label="Trace customer">
          <option value="">All customers</option>
          ${graphData.customers.map((c) => `<option value="${esc(c.id)}"${lineageUiState.filters.customerId === c.id ? ' selected' : ''}>${esc(c.name)} (${esc(c.id)})</option>`).join('')}
        </select>
        <label style="display:flex;align-items:center;gap:5px;font-size:12.5px;cursor:pointer">
          <input type="checkbox" id="lg-f-consent"${lineageUiState.filters.consentOnly ? ' checked' : ''}> Consent-only
        </label>
        <button class="sm ${lineageUiState.viewMode === 'four_col' ? 'pri' : ''}" data-lgview="four_col">4-Column View</button>
        <button class="sm ${lineageUiState.viewMode === 'system_only' ? 'pri' : ''}" data-lgview="system_only">System-to-System</button>
        <select id="lg-granularity" aria-label="Lineage granularity">
          <option value="system"${lineageUiState.granularity === 'system' ? ' selected' : ''}>Level: System</option>
          <option value="dataset"${lineageUiState.granularity === 'dataset' ? ' selected' : ''}>Level: Dataset</option>
          <option value="field"${lineageUiState.granularity === 'field' ? ' selected' : ''}>Level: Field</option>
        </select>
      </div>
    </div>

    <div class="lgwrap">
      <div class="card" style="overflow-x:auto">
        ${renderLineageGraph({
          graphData,
          selection: lineageUiState.selection,
          viewMode: lineageUiState.viewMode,
          traceDirection: lineageUiState.traceDirection,
          granularity: lineageUiState.granularity,
        })}
        <div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:8px;font-size:12px" class="mute">
          <span>Purple: Consent</span>
          <span>Gray: Contract / Legal / Legitimate</span>
          <span>Amber: Unverified / Discovered</span>
          <span>Red: No approved purpose</span>
          <span>Dashed: Missing active consent or governance link</span>
          <span>Showing ${graphData.rawFlows.length} of ${graphData.allFlowsCount} simulated flows</span>
        </div>
      </div>

      <div class="card" id="lgpanel" aria-live="polite">
        <div class="form" style="margin-bottom:10px;border-bottom:1px solid var(--line);padding-bottom:8px">
          <button class="sm ${lineageUiState.sideTab === 'details' ? 'pri' : ''}" data-lgtab="details">Details</button>
          <button class="sm ${lineageUiState.sideTab === 'transfers' ? 'pri' : ''}" data-lgtab="transfers">Transfers (${transferEvents.length})</button>
          <button class="sm ${lineageUiState.sideTab === 'retention' ? 'pri' : ''}" data-lgtab="retention">Retention</button>
          <button class="sm ${lineageUiState.sideTab === 'workflows' ? 'pri' : ''}" data-lgtab="workflows">Workflows</button>
        </div>
        ${sideContent}
      </div>
    </div>
  `;
}

export function bindLineageHandlers(rerender) {
  const root = document.getElementById('view');
  if (!root) return;

  // Search & filters
  const applyFilters = () => {
    lineageUiState.filters.query = document.getElementById('lg-search')?.value || '';
    lineageUiState.filters.legalBasis = document.getElementById('lg-f-basis')?.value || '';
    lineageUiState.filters.verificationStatus = document.getElementById('lg-f-ver')?.value || '';
    lineageUiState.filters.classification = document.getElementById('lg-f-class')?.value || '';
    lineageUiState.filters.customerId = document.getElementById('lg-f-cust')?.value || '';
    lineageUiState.filters.consentOnly = Boolean(document.getElementById('lg-f-consent')?.checked);
    rerender();
  };

  let searchTimer;
  document.getElementById('lg-search')?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyFilters, 180);
  });
  ['lg-f-basis', 'lg-f-ver', 'lg-f-class', 'lg-f-cust', 'lg-f-consent'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', applyFilters);
  });
  document.getElementById('lg-granularity')?.addEventListener('change', (e) => {
    lineageUiState.granularity = e.target.value;
    rerender();
  });

  // Top action buttons
  document.getElementById('lg-add-flow-btn')?.addEventListener('click', () => {
    lineageUiState.showForm = lineageUiState.showForm === 'add_flow' ? null : 'add_flow';
    rerender();
  });
  document.getElementById('lg-add-asset-btn')?.addEventListener('click', () => {
    lineageUiState.showForm = lineageUiState.showForm === 'add_asset' ? null : 'add_asset';
    rerender();
  });
  document.getElementById('lg-sync-btn')?.addEventListener('click', async () => {
    try {
      const res = await syncFromDiscovery();
      showToast(`Simulated sync complete: ${res.summary.updatedAssets} updated, ${res.summary.newAssets} new, ${res.summary.ropaCreated} RoPA drafts`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });
  document.getElementById('lg-export-csv')?.addEventListener('click', async () => {
    try {
      const csv = await exportFlowsCsv();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'trueprivacy-banking-data-lineage.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('Exported lineage flows CSV');
    } catch (err) {
      showToast(err.message);
    }
  });

  // Form submissions
  document.getElementById('lg-create-flow')?.addEventListener('click', async () => {
    try {
      await createDataFlow({
        sourceSystemId: document.getElementById('nf-src').value,
        destinationSystemId: document.getElementById('nf-dst').value,
        processingActivityId: document.getElementById('nf-act').value || null,
        legalBasis: document.getElementById('nf-basis').value,
        relationshipSource: document.getElementById('nf-source').value,
        verificationStatus: document.getElementById('nf-ver').value,
        transferMethod: document.getElementById('nf-method').value,
        dataCategories: document.getElementById('nf-cats').value,
        dataFields: document.getElementById('nf-fields').value,
      });
      lineageUiState.showForm = null;
      showToast('Simulated data flow created');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('lg-create-asset')?.addEventListener('click', async () => {
    try {
      await createAsset({
        name: document.getElementById('na-name').value,
        type: document.getElementById('na-type').value,
        lineageColumn: document.getElementById('na-col').value,
        classification: document.getElementById('na-class').value,
        owner: document.getElementById('na-owner').value,
        dataCategories: document.getElementById('na-cats').value,
        fields: document.getElementById('na-fields').value,
      });
      lineageUiState.showForm = null;
      showToast('Asset added to inventory & lineage');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('lg-save-asset')?.addEventListener('click', async (e) => {
    try {
      const id = e.currentTarget.dataset.assetid;
      await updateAsset(id, {
        name: document.getElementById('na-name').value,
        type: document.getElementById('na-type').value,
        lineageColumn: document.getElementById('na-col').value,
        classification: document.getElementById('na-class').value,
        owner: document.getElementById('na-owner').value,
        dataCategories: document.getElementById('na-cats').value,
        fields: document.getElementById('na-fields').value,
      });
      lineageUiState.showForm = null;
      showToast('Asset updated');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  // Delegated clicks inside Lineage view
  root.onclick = async (e) => {
    const t = e.target;
    const nodeEl = t.closest('[data-lgnode]');
    if (nodeEl) {
      lineageUiState.selection = { type: 'node', id: nodeEl.dataset.lgnode };
      lineageUiState.sideTab = 'details';
      lineageUiState.traceDirection = 'both';
      rerender();
      return;
    }
    const edgeEl = t.closest('[data-lgedge]');
    if (edgeEl) {
      lineageUiState.selection = { type: 'flow', flowId: edgeEl.dataset.lgedge };
      lineageUiState.sideTab = 'details';
      rerender();
      return;
    }
    const fndEl = t.closest('[data-lgfinding]');
    if (fndEl) {
      lineageUiState.selection = { type: 'finding', findingId: fndEl.dataset.lgfinding };
      lineageUiState.sideTab = 'details';
      rerender();
      return;
    }
    const viewBtn = t.closest('[data-lgview]');
    if (viewBtn) {
      lineageUiState.viewMode = viewBtn.dataset.lgview;
      rerender();
      return;
    }
    const tabBtn = t.closest('[data-lgtab]');
    if (tabBtn) {
      lineageUiState.sideTab = tabBtn.dataset.lgtab;
      rerender();
      return;
    }
    const traceBtn = t.closest('[data-lgtrace]');
    if (traceBtn) {
      lineageUiState.traceDirection = traceBtn.dataset.lgtrace;
      rerender();
      return;
    }
    if (t.closest('[data-lgclear]')) {
      lineageUiState.selection = null;
      rerender();
      return;
    }
    if (t.closest('[data-lgform="close"]')) {
      lineageUiState.showForm = null;
      rerender();
      return;
    }
    const editNodeBtn = t.closest('[data-lgeditnode]');
    if (editNodeBtn) {
      lineageUiState.showForm = { type: 'edit_asset', id: editNodeBtn.dataset.lgeditnode };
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
        showToast('Relationship updated');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
      return;
    }
    const delFlowBtn = t.closest('[data-lgdeleteflow]');
    if (delFlowBtn) {
      try {
        await deleteDataFlow(delFlowBtn.dataset.lgdeleteflow);
        lineageUiState.selection = null;
        showToast('Flow removed');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    }
  };
}
