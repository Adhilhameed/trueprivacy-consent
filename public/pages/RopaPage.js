/**
 * RoPA (Record of Processing Activities) Page (Phase 4).
 * Connects manually configured purposes with simulated discovery drafts.
 */

import { esc, pill, formatBasis, chipList, showToast } from '../components/ui.js';
import {
  listProcessingActivities,
  createProcessingActivity,
  updateProcessingActivity,
  exportRopaCsv,
  exportRopaJson,
  LEGAL_BASES,
} from '../services/ropaService.js';
import { listAssets, syncFromDiscovery } from '../services/inventoryService.js';

let editingActivityId = null;

export async function renderRopaPage() {
  const [activities, assets] = await Promise.all([listProcessingActivities(), listAssets()]);
  const assetName = (id) => assets.find((a) => a.id === id)?.name || id;
  const editing = editingActivityId ? activities.find((a) => a.id === editingActivityId) : null;

  return `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap">
      <div>
        <h2>RoPA · Processing Activities</h2>
        <p class="sub">Record of Processing Activities synchronized with Data Inventory and Data Lineage. Manual purposes and legal bases are preserved during discovery sync.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button id="ropa-sync-btn">Sync from discovery</button>
        <button id="ropa-exp-csv">Export RoPA CSV</button>
        <button id="ropa-exp-json">Export RoPA JSON</button>
        <button onclick="location.hash='lineage'">View in Lineage</button>
      </div>
    </div>

    <div class="card" style="overflow-x:auto">
      <table>
        <tr>
          <th>Activity</th>
          <th>Purpose</th>
          <th>Legal Basis</th>
          <th>Status</th>
          <th>Data Categories</th>
          <th>Assets</th>
          <th>Source</th>
          <th></th>
        </tr>
        ${
          activities.length
            ? activities
                .map(
                  (pa) => `
            <tr>
              <td><b>${esc(pa.name)}</b><br><span class="mute">${esc(pa.owner)} · ${pa.retentionDays}d</span></td>
              <td style="max-width:220px">${esc(pa.purpose)}</td>
              <td>${pill(pa.legalBasis === 'none' ? 'bad' : pa.legalBasis === 'consent' ? 'acc' : '', formatBasis(pa.legalBasis))}</td>
              <td>${pill(pa.status === 'Approved' ? 'ok' : 'warn', pa.status)}</td>
              <td>${chipList(pa.dataCategories)}</td>
              <td class="mute">${esc((pa.assetIds || []).map(assetName).join(', '))}</td>
              <td>${pill(pa.manuallyConfigured ? 'ok' : 'acc', pa.source)}</td>
              <td style="text-align:right;white-space:nowrap">
                ${pa.status === 'Draft' ? `<button class="sm pri" data-ropa-approve="${esc(pa.id)}">Approve</button> ` : ''}
                <button class="sm" data-ropa-edit="${esc(pa.id)}">Edit</button>
              </td>
            </tr>
          `
                )
                .join('')
            : '<tr><td colspan="8" class="empty">No RoPA processing activities yet. Create one below or import JSON/CSV in <a href="#import">Import &amp; Mock Mode</a>.</td></tr>'
        }
      </table>
    </div>

    <div class="card" style="margin-top:12px">
      <h3>${editing ? `Edit Processing Activity: ${esc(editing.name)}` : 'Create Processing Activity'}</h3>
      <div class="form">
        <input id="rp-name" placeholder="Activity name" value="${esc(editing?.name || '')}" style="min-width:200px">
        <input id="rp-purpose" placeholder="Purpose description" value="${esc(editing?.purpose || '')}" style="flex:1;min-width:240px">
        <select id="rp-basis" aria-label="Legal basis">
          ${LEGAL_BASES.map(
            (b) => `<option value="${esc(b.id)}"${editing?.legalBasis === b.id ? ' selected' : ''}>${esc(b.name)}</option>`
          ).join('')}
        </select>
        <select id="rp-status" aria-label="Status">
          <option value="Approved"${editing?.status === 'Approved' ? ' selected' : ''}>Approved</option>
          <option value="Draft"${editing?.status === 'Draft' ? ' selected' : ''}>Draft</option>
        </select>
        <input id="rp-cats" placeholder="Categories: Identity, Financial" value="${esc((editing?.dataCategories || []).join(', '))}" style="min-width:200px">
        <input id="rp-ret" type="number" placeholder="Retention days" value="${esc(editing?.retentionDays ?? 365)}" style="width:110px">
        <button class="pri" id="rp-save-btn">${editing ? 'Save Activity' : 'Create Activity'}</button>
        ${editing ? '<button id="rp-cancel-btn">Cancel</button>' : ''}
      </div>
    </div>
  `;
}

export function bindRopaHandlers(rerender) {
  const downloadFile = (name, content, type) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  document.getElementById('ropa-exp-csv')?.addEventListener('click', async () => {
    const csv = await exportRopaCsv();
    downloadFile('trueprivacy-ropa-report.csv', csv, 'text/csv;charset=utf-8;');
    showToast('Exported Article 30 / DPDP RoPA CSV');
  });

  document.getElementById('ropa-exp-json')?.addEventListener('click', async () => {
    const json = await exportRopaJson();
    downloadFile('trueprivacy-ropa-report.json', json, 'application/json');
    showToast('Exported Article 30 / DPDP RoPA JSON');
  });

  document.getElementById('ropa-sync-btn')?.addEventListener('click', async () => {
    try {
      const res = await syncFromDiscovery();
      showToast(`Sync complete: ${res.summary.ropaCreated} drafts created, ${res.summary.manualPreserved} manual preserved`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('rp-save-btn')?.addEventListener('click', async () => {
    try {
      const payload = {
        name: document.getElementById('rp-name').value,
        purpose: document.getElementById('rp-purpose').value,
        legalBasis: document.getElementById('rp-basis').value,
        status: document.getElementById('rp-status').value,
        dataCategories: document.getElementById('rp-cats').value,
        retentionDays: document.getElementById('rp-ret').value,
      };
      if (editingActivityId) {
        await updateProcessingActivity(editingActivityId, payload);
        editingActivityId = null;
        showToast('Processing activity updated');
      } else {
        await createProcessingActivity(payload);
        showToast('Processing activity created');
      }
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('rp-cancel-btn')?.addEventListener('click', () => {
    editingActivityId = null;
    rerender();
  });

  document.getElementById('view').onclick = async (e) => {
    const approveBtn = e.target.closest('[data-ropa-approve]');
    if (approveBtn) {
      try {
        await updateProcessingActivity(approveBtn.dataset.ropaApprove, { status: 'Approved' });
        showToast('RoPA activity approved');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
      return;
    }
    const editBtn = e.target.closest('[data-ropa-edit]');
    if (editBtn) {
      editingActivityId = editBtn.dataset.ropaEdit;
      rerender();
    }
  };
}
