/**
 * ImportDataPage (#import): Workspace Data Mode (Mock Data Enable/Disable),
 * Clean Slate reset, JSON/CSV Data Importer, Sample Templates & Workspace Exporter.
 */

import { esc, pill, showToast } from '../components/ui.js';
import { setMockDataEnabled, clearWorkspaceData } from '../services/store.js';
import {
  IMPORT_TARGETS,
  getWorkspaceStatus,
  importDataset,
  exportWorkspaceJson,
  getSampleTemplate,
} from '../services/importExportService.js';
import { exportFlowsCsv } from '../services/lineageService.js';

let selectedTarget = 'full_workspace';
let selectedFormat = 'json';
let selectedMode = 'merge';
let editorText = '';
let lastImportResult = null;

export async function renderImportDataPage() {
  const status = await getWorkspaceStatus();
  const c = status.counts;

  return `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap">
      <div>
        <h2>Import Data & Mock Mode <span class="pill ${status.mockDataEnabled ? 'warn' : 'ok'}">${status.mockDataEnabled ? 'Mock Data: ON' : 'Clean Mode: Mock Data OFF'}</span></h2>
        <p class="sub">Start with an empty workspace, import your own JSON or CSV datasets for testing, or toggle the FinTrust mock dataset on/off anytime.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="${status.mockDataEnabled ? '' : 'pri'}" id="imp-toggle-mock">
          ${status.mockDataEnabled ? 'Disable Mock Data (Clear to Empty)' : 'Enable FinTrust Mock Data'}
        </button>
        <button id="imp-clear-all">Clear All Data</button>
      </div>
    </div>

    <div class="kpis" style="margin-bottom:12px">
      <div><span>Assets</span><b>${c.assets}</b><span>systems & vendors</span></div>
      <div><span>Lineage Flows</span><b>${c.dataFlows}</b><span>relationships</span></div>
      <div><span>RoPA Activities</span><b>${c.processingActivities}</b><span>purposes</span></div>
      <div><span>Customers</span><b>${c.customers}</b><span>${c.consents} consents</span></div>
      <div><span>Retention</span><b>${c.retentionPolicies}</b><span>policies</span></div>
      <div><span>Workflows</span><b>${c.workflows}</b><span>${c.transferEvents} transfer events</span></div>
    </div>

    ${
      lastImportResult
        ? `<div class="card" style="margin-bottom:12px;border-color:var(--ok);background:var(--ok-bg)">
            <b>Import Completed</b> (${esc(lastImportResult.target)} · ${esc(lastImportResult.format.toUpperCase())} · ${esc(lastImportResult.mode)})
            <div style="margin-top:6px;display:flex;gap:8px;flex-wrap:wrap">
              ${Object.entries(lastImportResult.summary)
                .map(
                  ([k, v]) =>
                    `<span class="pill" style="background:var(--panel)">${esc(k)}: +${v.created} created, ${v.updated} updated</span>`
                )
                .join('')}
            </div>
          </div>`
        : ''
    }

    <div class="grid g2">
      <div class="card">
        <h3>Import JSON or CSV Dataset</h3>
        <div class="form">
          <select id="imp-target" aria-label="Import target">
            ${IMPORT_TARGETS.map(
              (t) => `<option value="${esc(t.id)}"${t.id === selectedTarget ? ' selected' : ''}>${esc(t.label)}</option>`
            ).join('')}
          </select>
          <select id="imp-format" aria-label="Format">
            <option value="json"${selectedFormat === 'json' ? ' selected' : ''}>JSON</option>
            <option value="csv"${selectedFormat === 'csv' ? ' selected' : ''}>CSV</option>
          </select>
          <select id="imp-mode" aria-label="Import mode">
            <option value="merge"${selectedMode === 'merge' ? ' selected' : ''}>Merge / Upsert</option>
            <option value="replace"${selectedMode === 'replace' ? ' selected' : ''}>Replace Target</option>
          </select>
        </div>

        <div class="form">
          <input type="file" id="imp-file" accept=".json,.csv,.txt" aria-label="Upload JSON or CSV file">
          <button class="sm" id="imp-load-tpl">Load Sample Template</button>
          <button class="sm acc" id="imp-load-moderate">Load Moderate Demo JSON</button>
        </div>

        <textarea id="imp-text" rows="13" style="width:100%;font:12px/1.45 ui-monospace,monospace;padding:10px;border:1px solid var(--line);border-radius:8px;background:var(--chip);color:var(--ink)" placeholder="Paste JSON or CSV here, or choose a file above...">${esc(editorText)}</textarea>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
          <button class="pri" id="imp-run-btn">Import Data into Workspace</button>
          <button onclick="location.hash='lineage'">Open Data Lineage</button>
          <button onclick="location.hash='inventory'">Open Data Inventory</button>
        </div>
      </div>

      <div class="card">
        <h3>Recommended Import Order & Export</h3>
        <p class="mute" style="margin:0 0 8px">When importing separate CSV files from scratch, import in dependency order so relationships resolve cleanly:</p>
        <div class="rw"><span>1. <b>Data Assets / Systems</b></span><span class="mute">Define collection, storage & vendor systems</span></div>
        <div class="rw"><span>2. <b>RoPA Processing Activities</b></span><span class="mute">Define purposes & legal bases</span></div>
        <div class="rw"><span>3. <b>Data Lineage Flows</b></span><span class="mute">Links source & destination by ID or Asset Name</span></div>
        <div class="rw"><span>4. <b>Customers & Consents</b></span><span class="mute">Enables Customer 360° & Consent Policy Gates</span></div>
        <div class="rw"><span>5. <b>Retention & Workflows</b></span><span class="mute">Configures expiry rules & automation triggers</span></div>

        <p class="sec" style="font-size:14px;margin:16px 0 6px">Export Current Workspace</p>
        <p class="mute" style="margin:0 0 8px">Download your current imported dataset as a reusable JSON bundle or CSV.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button id="imp-exp-json">Export Workspace JSON</button>
          <button id="imp-exp-csv">Export Lineage CSV</button>
        </div>
      </div>
    </div>
  `;
}

function downloadText(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function bindImportDataHandlers(rerender) {
  document.getElementById('imp-toggle-mock')?.addEventListener('click', async () => {
    const status = await getWorkspaceStatus();
    const next = !status.mockDataEnabled;
    await setMockDataEnabled(next);
    lastImportResult = null;
    showToast(next ? 'FinTrust Mock Data enabled' : 'Mock Data disabled — workspace is empty');
    rerender();
  });

  document.getElementById('imp-clear-all')?.addEventListener('click', async () => {
    await clearWorkspaceData();
    lastImportResult = null;
    showToast('Workspace cleared — 0 records');
    rerender();
  });

  document.getElementById('imp-target')?.addEventListener('change', (e) => {
    selectedTarget = e.target.value;
    if ((selectedTarget === 'full_workspace' || selectedTarget === 'workflows') && selectedFormat === 'csv') {
      selectedFormat = 'json';
      document.getElementById('imp-format').value = 'json';
    }
  });
  document.getElementById('imp-format')?.addEventListener('change', (e) => {
    selectedFormat = e.target.value;
  });
  document.getElementById('imp-mode')?.addEventListener('change', (e) => {
    selectedMode = e.target.value;
  });
  document.getElementById('imp-text')?.addEventListener('input', (e) => {
    editorText = e.target.value;
  });

  document.getElementById('imp-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    editorText = text;
    document.getElementById('imp-text').value = text;
    if (file.name.toLowerCase().endsWith('.csv')) {
      selectedFormat = 'csv';
      document.getElementById('imp-format').value = 'csv';
      if (selectedTarget === 'full_workspace') {
        selectedTarget = 'assets';
        document.getElementById('imp-target').value = 'assets';
      }
    } else if (file.name.toLowerCase().endsWith('.json')) {
      selectedFormat = 'json';
      document.getElementById('imp-format').value = 'json';
    }
    showToast(`Loaded "${file.name}" (${text.length} chars)`);
  });

  document.getElementById('imp-load-tpl')?.addEventListener('click', () => {
    editorText = getSampleTemplate(selectedTarget, selectedFormat);
    document.getElementById('imp-text').value = editorText;
    showToast(`Loaded ${selectedFormat.toUpperCase()} sample template for ${selectedTarget}`);
  });

  document.getElementById('imp-load-moderate')?.addEventListener('click', async () => {
    try {
      const res = await fetch('./data/moderate-demo-dataset.json');
      if (!res.ok) throw new Error('Failed to fetch moderate dataset');
      editorText = await res.text();
      selectedTarget = 'full_workspace';
      selectedFormat = 'json';
      document.getElementById('imp-target').value = 'full_workspace';
      document.getElementById('imp-format').value = 'json';
      document.getElementById('imp-text').value = editorText;
      showToast('Loaded moderate demo JSON into editor — click Import Data to apply');
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('imp-run-btn')?.addEventListener('click', async () => {
    try {
      const rawText = document.getElementById('imp-text').value;
      editorText = rawText;
      lastImportResult = await importDataset({
        target: selectedTarget,
        format: selectedFormat,
        mode: selectedMode,
        rawText,
      });
      showToast('Data imported successfully');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('imp-exp-json')?.addEventListener('click', async () => {
    const json = await exportWorkspaceJson();
    downloadText('trueprivacy-workspace.json', json, 'application/json');
    showToast('Exported workspace JSON');
  });

  document.getElementById('imp-exp-csv')?.addEventListener('click', async () => {
    const csv = await exportFlowsCsv();
    downloadText('trueprivacy-data-lineage.csv', csv, 'text/csv;charset=utf-8;');
    showToast('Exported lineage CSV');
  });
}
