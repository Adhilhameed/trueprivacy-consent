/**
 * RetentionPage (Phase 7): Retention Policy Configuration, Real Date Expiry Calculator,
 * Legal Holds, Downstream Deletion Eligibility & Simulated Deletion Job Execution.
 */

import { esc, pill, ago, selectBox, showToast } from '../components/ui.js';
import {
  getRetentionOverview,
  calculateExpiryDate,
  createRetentionPolicy,
  updateRetentionPolicy,
  createHold,
  releaseHold,
  runSimulatedDeletionJob,
  advanceDeletionTaskStatus,
  createRetentionTaskWithStatus,
  DELETION_STATUSES,
} from '../services/retentionService.js';
import { listProcessingActivities } from '../services/ropaService.js';
import { listAssets } from '../services/inventoryService.js';
import { listCustomers } from '../services/consentService.js';

let asOfDate = '2026-12-04';
let editingPolicyId = null;
let calcStart = '2026-01-01';
let calcDuration = 180;
let calcUnit = 'days';

export async function renderRetentionPage() {
  const [overview, activities, assets, customers] = await Promise.all([
    getRetentionOverview(asOfDate),
    listProcessingActivities(),
    listAssets(),
    listCustomers(),
  ]);

  let calcResult = '';
  try {
    calcResult = calculateExpiryDate(calcStart, calcDuration, calcUnit);
  } catch (e) {
    calcResult = e.message;
  }

  const editingPol = editingPolicyId ? overview.policies.find((p) => p.id === editingPolicyId) : null;
  const custOpts = customers.map((c) => ({ id: c.id, name: `${c.name} (${c.id})` }));
  const actName = (id) => activities.find((a) => a.id === id)?.name || '-';
  const assetName = (id) => assets.find((a) => a.id === id)?.name || id;

  const statusPill = (st) => {
    if (st === 'Completed') return pill('ok', st);
    if (st === 'Blocked by legal hold' || st === 'Failed') return pill('bad', st);
    if (st === 'Pending' || st === 'Under review') return pill('warn', st);
    return pill('acc', st);
  };

  return `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap">
      <div>
        <h2>Retention & Simulated Deletion</h2>
        <p class="sub">Configure retention schedules, calculate calendar expiry dates, evaluate legal holds & downstream rules, and simulate deletion workflows.</p>
      </div>
      <div class="form" style="margin:0">
        <label class="mute" for="ret-asof">Evaluate as of</label>
        <input id="ret-asof" type="date" value="${esc(asOfDate)}">
        <button class="pri" id="ret-run-all">Run Simulated Deletion (${overview.summary.expiredCount} expired)</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:12px;border-color:var(--warn);background:var(--warn-bg)">
      <b>Simulated Deletion Notice:</b> All deletion evaluations, task transitions, and execution logs operate exclusively on local demo state. No real backend database or external banking system is modified.
    </div>

    <div class="kpis" style="margin-bottom:12px">
      <div><span>Active Policies</span><b>${overview.policies.length}</b><span>configured schedules</span></div>
      <div><span>Expired Records</span><b>${overview.summary.expiredCount}</b><span>as of ${esc(asOfDate)}</span></div>
      <div><span>Eligible to Delete</span><b>${overview.summary.eligibleCount}</b><span>no holds or rules</span></div>
      <div><span>Blocked by Hold</span><b>${overview.summary.blockedByHoldCount}</b><span>active legal holds</span></div>
      <div><span>Deleted (Simulated)</span><b>${overview.summary.deletedCount}</b><span>simulated completions</span></div>
    </div>

    <div class="grid g2" style="margin-bottom:12px">
      <div class="card">
        <h3>Expiry Date Calculator</h3>
        <p class="mute" style="margin:0 0 8px">Example: Verification date <code>2026-01-01</code> + <code>180 days</code> = <code>2026-06-30</code></p>
        <div class="form">
          <input id="calc-start" type="date" value="${esc(calcStart)}">
          <input id="calc-dur" type="number" min="1" value="${esc(calcDuration)}" style="width:85px">
          <select id="calc-unit" aria-label="Duration unit">
            <option value="days"${calcUnit === 'days' ? ' selected' : ''}>days</option>
            <option value="months"${calcUnit === 'months' ? ' selected' : ''}>months</option>
            <option value="years"${calcUnit === 'years' ? ' selected' : ''}>years</option>
          </select>
          <button id="calc-btn">Calculate</button>
        </div>
        <div style="font-size:14px">Calculated Expiry Date: <b id="calc-out">${esc(calcResult)}</b></div>
      </div>

      <div class="card">
        <h3>Legal Holds (${overview.holds.length})</h3>
        <table style="margin-bottom:8px">
          ${
            overview.holds.length
              ? overview.holds
                  .map(
                    (h) => `
                  <tr>
                    <td><b>${esc(customers.find((c) => c.id === h.customerId)?.name || h.customerId)}</b></td>
                    <td>${pill('warn', h.type)}</td>
                    <td class="mute">${esc(h.reason)}</td>
                    <td style="text-align:right"><button class="sm" data-rel-hold="${esc(h.id)}">Release</button></td>
                  </tr>
                `
                  )
                  .join('')
              : '<tr><td class="empty">No active legal holds.</td></tr>'
          }
        </table>
        <div class="form" style="margin-bottom:0">
          ${selectBox('hc', custOpts)}
          <select id="ht" aria-label="Hold type"><option value="fraud">Fraud</option><option value="legal">Legal</option><option value="regulatory">Regulatory</option></select>
          <input id="hr" placeholder="Reason for hold" style="flex:1;min-width:150px">
          <button id="hadd">Place Hold</button>
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom:12px;overflow-x:auto">
      <h3>Retention Policies</h3>
      <table>
        <tr><th>Policy Name</th><th>Data Category</th><th>Processing Activity</th><th>Assets</th><th>Duration</th><th>Start Event</th><th>Expiry Action</th><th></th></tr>
        ${overview.policies
          .map(
            (p) => `
            <tr>
              <td><b>${esc(p.name)}</b></td>
              <td>${esc(p.dataCategory)}</td>
              <td class="mute">${esc(actName(p.processingActivityId))}</td>
              <td class="mute">${esc((p.assetIds || []).map(assetName).join(', '))}</td>
              <td>${pill('acc', `${p.durationValue} ${p.durationUnit}`)}</td>
              <td class="mute">${esc(p.startEvent)}</td>
              <td>${esc(p.expiryAction)}</td>
              <td style="text-align:right"><button class="sm" data-pol-edit="${esc(p.id)}">Edit</button></td>
            </tr>
          `
          )
          .join('')}
      </table>

      <h3 style="margin-top:14px">${editingPol ? `Edit Policy: ${esc(editingPol.name)}` : 'Create Retention Policy'}</h3>
      <div class="form" style="margin-bottom:0">
        <input id="pol-name" placeholder="Policy name" value="${esc(editingPol?.name || '')}" style="min-width:180px">
        <input id="pol-cat" placeholder="Data category" value="${esc(editingPol?.dataCategory || '')}" style="min-width:180px">
        <select id="pol-act" aria-label="Processing activity">
          <option value="">-- Processing Activity --</option>
          ${activities.map((a) => `<option value="${esc(a.id)}"${editingPol?.processingActivityId === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}
        </select>
        <input id="pol-dur" type="number" min="1" value="${esc(editingPol?.durationValue ?? 180)}" style="width:85px">
        <select id="pol-unit" aria-label="Duration unit">
          <option value="days"${editingPol?.durationUnit === 'days' ? ' selected' : ''}>days</option>
          <option value="months"${editingPol?.durationUnit === 'months' ? ' selected' : ''}>months</option>
          <option value="years"${editingPol?.durationUnit === 'years' ? ' selected' : ''}>years</option>
        </select>
        <input id="pol-event" placeholder="Start event" value="${esc(editingPol?.startEvent || 'KYC verification completed')}" style="min-width:200px">
        <input id="pol-action" placeholder="Expiry action" value="${esc(editingPol?.expiryAction || 'Evaluate deletion eligibility')}" style="min-width:200px">
        <input id="pol-assets" placeholder="Asset IDs (e.g. asset_kyc_db)" value="${esc((editingPol?.assetIds || ['asset_kyc_db']).join(', '))}" style="min-width:180px">
        <button class="pri" id="pol-save">${editingPol ? 'Save Policy' : 'Create Policy'}</button>
        ${editingPol ? '<button id="pol-cancel">Cancel</button>' : ''}
      </div>
    </div>

    <div class="card" style="margin-bottom:12px;overflow-x:auto">
      <h3>Record Retention Evaluation & Downstream Impact</h3>
      <table>
        <tr><th>Customer</th><th>Policy</th><th>Primary Asset</th><th>Downstream Traced</th><th>Start Date</th><th>Calculated Expiry</th><th>Eligibility</th><th></th></tr>
        ${overview.evaluations
          .map(
            (ev) => `
            <tr>
              <td><b>${esc(ev.customerName)}</b> <span class="mute">(${esc(ev.customerId)})</span></td>
              <td>${esc(ev.policyName)}<br><span class="mute">${esc(ev.durationLabel)}</span></td>
              <td>${esc(ev.assetName)}</td>
              <td class="mute" style="max-width:220px">${esc(ev.downstreamAssets.map((a) => a.name).join(' → ') || 'None')}</td>
              <td>${esc(ev.startDate)}</td>
              <td><b>${esc(ev.expiryDate)}</b> ${ev.isExpired ? pill('warn', 'Expired') : pill('ok', 'Active')}</td>
              <td>
                ${pill(ev.deleted ? 'ok' : ev.eligibleForDeletion ? 'ok' : ev.matchingHold ? 'bad' : 'acc', ev.eligibility)}
                ${ev.blockReason ? `<div class="mute">${esc(ev.blockReason)}</div>` : ''}
              </td>
              <td style="text-align:right;white-space:nowrap">
                ${
                  !ev.deleted && ev.isExpired
                    ? `<button class="sm pri" data-ret-sim="${esc(ev.id)}">Simulate</button> <button class="sm" data-ret-queue="${esc(ev.id)}">Queue Pending</button>`
                    : ''
                }
              </td>
            </tr>
          `
          )
          .join('')}
      </table>
    </div>

    <div class="grid g2">
      <div class="card">
        <h3>Simulated Deletion Jobs (${overview.deletionJobs.length})</h3>
        ${
          overview.deletionJobs.length
            ? overview.deletionJobs
                .map(
                  (j) => `
                  <div style="border-top:1px solid var(--line);padding:8px 0">
                    <div style="display:flex;justify-content:space-between;align-items:center">
                      <b>Job ${esc(j.id)}</b>
                      <span class="mute">${ago(j.createdAt)}</span>
                    </div>
                    ${j.tasks
                      .map(
                        (t) => `
                        <div class="rw" style="flex-wrap:wrap">
                          <span style="flex:1"><b>${esc(t.customerName)}</b> · ${esc(t.assetName)}</span>
                          ${statusPill(t.status)}
                          <select data-task-status="${esc(j.id)}|${esc(t.id)}" aria-label="Change task status">
                            ${DELETION_STATUSES.map((st) => `<option value="${esc(st)}"${st === t.status ? ' selected' : ''}>${esc(st)}</option>`).join('')}
                          </select>
                        </div>
                        <div class="mute" style="font-size:12px">${esc(t.reason)}</div>
                      `
                      )
                      .join('')}
                  </div>
                `
                )
                .join('')
            : '<div class="empty">No deletion jobs simulated yet.</div>'
        }
      </div>

      <div class="card">
        <h3>Retention Execution History (${overview.executionLogs.length})</h3>
        ${
          overview.executionLogs.length
            ? overview.executionLogs
                .slice(0, 15)
                .map(
                  (l) => `
                  <div class="rw" style="display:block">
                    <div style="display:flex;justify-content:space-between">
                      ${pill(l.level, l.level.toUpperCase())}
                      <span class="mute">${ago(l.at)}</span>
                    </div>
                    <div style="margin-top:4px;font-size:12.5px">${esc(l.message)}</div>
                  </div>
                `
                )
                .join('')
            : '<div class="empty">No execution logs yet.</div>'
        }
      </div>
    </div>
  `;
}

export function bindRetentionHandlers(rerender) {
  document.getElementById('ret-asof')?.addEventListener('change', (e) => {
    asOfDate = e.target.value || asOfDate;
    rerender();
  });

  document.getElementById('calc-btn')?.addEventListener('click', () => {
    calcStart = document.getElementById('calc-start').value;
    calcDuration = document.getElementById('calc-dur').value;
    calcUnit = document.getElementById('calc-unit').value;
    try {
      document.getElementById('calc-out').textContent = calculateExpiryDate(calcStart, calcDuration, calcUnit);
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('ret-run-all')?.addEventListener('click', async () => {
    try {
      const job = await runSimulatedDeletionJob(null, asOfDate);
      showToast(`Simulated deletion job complete: ${job.completedCount} deleted, ${job.blockedCount} held`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('hadd')?.addEventListener('click', async () => {
    try {
      await createHold({
        customerId: document.getElementById('hc').value,
        type: document.getElementById('ht').value,
        reason: document.getElementById('hr').value,
      });
      showToast('Legal hold placed');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('pol-save')?.addEventListener('click', async () => {
    try {
      const payload = {
        name: document.getElementById('pol-name').value,
        dataCategory: document.getElementById('pol-cat').value,
        processingActivityId: document.getElementById('pol-act').value || null,
        durationValue: document.getElementById('pol-dur').value,
        durationUnit: document.getElementById('pol-unit').value,
        startEvent: document.getElementById('pol-event').value,
        expiryAction: document.getElementById('pol-action').value,
        assetIds: document.getElementById('pol-assets').value,
      };
      if (editingPolicyId) {
        await updateRetentionPolicy(editingPolicyId, payload);
        editingPolicyId = null;
        showToast('Retention policy updated');
      } else {
        await createRetentionPolicy(payload);
        showToast('Retention policy created');
      }
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('pol-cancel')?.addEventListener('click', () => {
    editingPolicyId = null;
    rerender();
  });

  const view = document.getElementById('view');
  view.onclick = async (e) => {
    const relBtn = e.target.closest('[data-rel-hold]');
    if (relBtn) {
      try {
        await releaseHold(relBtn.dataset.relHold);
        showToast('Legal hold released');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
      return;
    }
    const editBtn = e.target.closest('[data-pol-edit]');
    if (editBtn) {
      editingPolicyId = editBtn.dataset.polEdit;
      rerender();
      return;
    }
    const simBtn = e.target.closest('[data-ret-sim]');
    if (simBtn) {
      try {
        await runSimulatedDeletionJob(simBtn.dataset.retSim, asOfDate);
        showToast('Simulated deletion evaluated for record');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
      return;
    }
    const queueBtn = e.target.closest('[data-ret-queue]');
    if (queueBtn) {
      try {
        await createRetentionTaskWithStatus(queueBtn.dataset.retQueue, 'Pending', asOfDate);
        showToast('Deletion task queued with Pending status');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    }
  };

  view.onchange = async (e) => {
    const sel = e.target.closest('[data-task-status]');
    if (sel) {
      const [jobId, taskId] = sel.dataset.taskStatus.split('|');
      try {
        await advanceDeletionTaskStatus(jobId, taskId, sel.value);
        showToast(`Task updated to "${sel.value}"`);
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    }
  };
}
