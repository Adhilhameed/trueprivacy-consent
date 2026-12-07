/**
 * DataInventory Page (Phase 4).
 * Connects Asset Inventory with Simulated Discovery Synchronization and RoPA Draft generation.
 */

import { esc, pill, ago, chipList, showToast } from '../components/ui.js';
import {
  listAssets,
  getDiscoveryStatus,
  syncFromDiscovery,
  createAsset,
  updateAsset,
} from '../services/inventoryService.js';
import { listProcessingActivities } from '../services/ropaService.js';

let editingAssetId = null;

export async function renderDataInventoryPage() {
  const [assets, discoveryStatus, activities] = await Promise.all([
    listAssets(),
    getDiscoveryStatus(),
    listProcessingActivities(),
  ]);

  const actName = (id) => activities.find((a) => a.id === id)?.name || '';
  const summary = discoveryStatus.lastSyncSummary;
  const editing = editingAssetId ? assets.find((a) => a.id === editingAssetId) : null;

  return `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap">
      <div>
        <h2>Data Inventory <span class="pill acc">Discovery Connected</span></h2>
        <p class="sub">Centralized asset catalog linked to Data Lineage and RoPA. Last simulated sync: <b>${esc(ago(discoveryStatus.lastSyncAt))}</b></p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="pri" id="inv-sync-btn">Sync from discovery</button>
        <button onclick="location.hash='ropa'">View RoPA Activities</button>
        <button onclick="location.hash='lineage'">View Data Lineage</button>
      </div>
    </div>

    ${
      summary
        ? `<div class="card" style="margin-bottom:12px;border-color:var(--ok);background:var(--ok-bg)">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <b>${esc(summary.mode)} Summary</b>
              <span class="mute">${esc(new Date(summary.syncedAt).toLocaleString())}</span>
            </div>
            <p style="margin:6px 0">
              Scanned <b>${summary.assetsScanned}</b> discovery sources ·
              <b>${summary.newAssets}</b> new asset(s) ·
              <b>${summary.updatedAssets}</b> updated asset(s) ·
              <b>${summary.ropaCreated}</b> RoPA draft(s) created ·
              <b>${summary.ropaUpdated}</b> RoPA updated ·
              <b>${summary.manualPreserved}</b> manual purpose/legal basis preserved.
            </p>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${(summary.highlights || [])
                .map(
                  (h) =>
                    `<div class="pill" style="background:var(--panel)">${esc(h.assetName)}: ${esc(h.fields.join(', '))} → RoPA (${esc(h.ropaStatus)})</div>`
                )
                .join('')}
            </div>
          </div>`
        : `<div class="card" style="margin-bottom:12px;border-color:var(--warn)">
            <b>Simulated Discovery Ready:</b> Click <b>Sync from discovery</b> to scan simulated connectors (including AWS S3 PII discovery for <code>customer_id, full_name, PAN, Aadhaar, date_of_birth</code>) and generate RoPA draft activities.
          </div>`
    }

    <div class="card" style="overflow-x:auto">
      <table>
        <tr>
          <th>Asset / System</th>
          <th>Classification</th>
          <th>Fields</th>
          <th>Categories</th>
          <th>Records</th>
          <th>RoPA Activity</th>
          <th>Discovery Status</th>
          <th></th>
        </tr>
        ${
          assets.length
            ? assets
                .map(
                  (a) => `
            <tr>
              <td>
                <b>${esc(a.name)}</b><br>
                <span class="mute">${esc(a.type)} · ${esc(a.owner)}</span>
              </td>
              <td>${pill(a.classification === 'External' ? 'bad' : 'acc', a.classification)}</td>
              <td style="max-width:250px">${chipList(a.fields)}</td>
              <td class="mute">${esc((a.dataCategories || []).join(', '))}</td>
              <td>${(a.recordCount || 0).toLocaleString()}</td>
              <td>
                <select data-inv-purpose="${esc(a.id)}" aria-label="Assign RoPA activity for ${esc(a.name)}">
                  <option value="">-- Unassigned --</option>
                  ${activities
                    .map(
                      (pa) =>
                        `<option value="${esc(pa.id)}"${pa.id === a.purposeId ? ' selected' : ''}>${esc(pa.name)} (${esc(pa.status)})</option>`
                    )
                    .join('')}
                </select>
              </td>
              <td>${pill(a.discoveryStatus.includes('Verified') || a.discoveryStatus.includes('Synced') ? 'ok' : 'warn', a.discoveryStatus)}</td>
              <td style="text-align:right"><button class="sm" data-inv-edit="${esc(a.id)}">Edit</button></td>
            </tr>
          `
                )
                .join('')
            : '<tr><td colspan="8" class="empty">No assets in workspace. Create an asset below or import JSON/CSV in <a href="#import">Import &amp; Mock Mode</a>.</td></tr>'
        }
      </table>
    </div>

    <div class="card" style="margin-top:12px">
      <h3>${editing ? `Edit Asset: ${esc(editing.name)}` : 'Add New Asset'}</h3>
      <div class="form">
        <input id="inv-name" placeholder="Asset name" value="${esc(editing?.name || '')}" style="min-width:180px">
        <input id="inv-type" placeholder="Type (Database, API, SaaS)" value="${esc(editing?.type || 'Database')}" style="min-width:150px">
        <select id="inv-col" aria-label="Lineage column">
          <option value="collection"${editing?.lineageColumn === 'collection' ? ' selected' : ''}>1. Collection Point</option>
          <option value="storage"${!editing || editing?.lineageColumn === 'storage' ? ' selected' : ''}>3. Internal System</option>
          <option value="recipient"${editing?.lineageColumn === 'recipient' ? ' selected' : ''}>4. External Vendor</option>
        </select>
        <select id="inv-class" aria-label="Classification">
          <option value="Internal"${editing?.classification !== 'External' ? ' selected' : ''}>Internal</option>
          <option value="External"${editing?.classification === 'External' ? ' selected' : ''}>External</option>
        </select>
        <input id="inv-owner" placeholder="Owner" value="${esc(editing?.owner || '')}" style="min-width:140px">
        <input id="inv-cats" placeholder="Categories: Identity, Financial" value="${esc((editing?.dataCategories || []).join(', '))}" style="min-width:200px">
        <input id="inv-fields" placeholder="Fields: customer_id, PAN" value="${esc((editing?.fields || []).join(', '))}" style="min-width:200px">
        <input id="inv-count" type="number" placeholder="Records" value="${esc(editing?.recordCount ?? 1000)}" style="width:100px">
        <button class="pri" id="inv-save-btn">${editing ? 'Save Asset' : 'Create Asset'}</button>
        ${editing ? '<button id="inv-cancel-edit">Cancel</button>' : ''}
      </div>
    </div>
  `;
}

export function bindInventoryHandlers(rerender) {
  document.getElementById('inv-sync-btn')?.addEventListener('click', async () => {
    try {
      const res = await syncFromDiscovery();
      showToast(`Simulated discovery sync complete (${res.summary.ropaCreated} new RoPA drafts, ${res.summary.updatedAssets} assets updated)`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('inv-save-btn')?.addEventListener('click', async () => {
    try {
      const payload = {
        name: document.getElementById('inv-name').value,
        type: document.getElementById('inv-type').value,
        lineageColumn: document.getElementById('inv-col').value,
        classification: document.getElementById('inv-class').value,
        owner: document.getElementById('inv-owner').value,
        dataCategories: document.getElementById('inv-cats').value,
        fields: document.getElementById('inv-fields').value,
        recordCount: document.getElementById('inv-count').value,
      };
      if (editingAssetId) {
        await updateAsset(editingAssetId, payload);
        editingAssetId = null;
        showToast('Asset updated');
      } else {
        await createAsset(payload);
        showToast('Asset created');
      }
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('inv-cancel-edit')?.addEventListener('click', () => {
    editingAssetId = null;
    rerender();
  });

  const view = document.getElementById('view');
  view.onchange = async (e) => {
    const sel = e.target.closest('[data-inv-purpose]');
    if (sel) {
      try {
        await updateAsset(sel.dataset.invPurpose, { purposeId: sel.value || null });
        showToast('Asset RoPA assignment updated');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    }
  };

  view.onclick = (e) => {
    const editBtn = e.target.closest('[data-inv-edit]');
    if (editBtn) {
      editingAssetId = editBtn.dataset.invEdit;
      rerender();
    }
  };
}
