/**
 * ConsentPage (Phase 6): Consent Records, Purposes, Consent Check API, and Withdrawals with Lineage & Workflow impact.
 */

import { esc, pill, ago, formatBasis, selectBox, showToast } from '../components/ui.js';
import {
  listCustomers,
  listConsents,
  listWithdrawals,
  checkConsent,
  grantConsent,
  withdrawConsent,
  retryWithdrawalTask,
  getConsentPurposeSummary,
  getConsentArtifact,
} from '../services/consentService.js';
import { listProcessingActivities, createProcessingActivity } from '../services/ropaService.js';
import { listAssets } from '../services/inventoryService.js';
import { getLineageDashboardData } from '../services/lineageService.js';

let lastCheckJson = '{\n  "customerId": "C100",\n  "purposeId": "pa_marketing"\n}';
let selectedArtifact = null;

export async function renderConsentRecordsPage() {
  const [consents, customers, activities, summary] = await Promise.all([
    listConsents(),
    listCustomers(),
    listProcessingActivities(),
    getConsentPurposeSummary(),
  ]);
  const custName = (id) => customers.find((c) => c.id === id)?.name || id;
  const actName = (id) => activities.find((a) => a.id === id)?.name || id;

  return `
    <h2>Consent Records</h2>
    <p class="sub">Customer consents mapped to RoPA processing activities and downstream lineage flows.</p>

    <div class="grid g2" style="margin-bottom:12px">
      ${summary
        .map(
          (s) => `
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <h3 style="margin:0">${esc(s.name)}</h3>
              ${pill('acc', `${s.pct}% active`)}
            </div>
            <p class="mute" style="margin:4px 0 8px">${s.granted} granted · ${s.withdrawn} withdrawn · ${s.flowCount} consent-gated lineage flows</p>
            ${s.flows.map((f) => `<div class="rw" style="font-size:12px"><span style="flex:1">${esc(f.label)}</span>${pill(f.classification === 'External' ? 'bad' : '', f.classification)}</div>`).join('')}
          </div>
        `
        )
        .join('')}
    </div>

    <div class="card" style="overflow-x:auto">
      <table>
        <tr><th>Customer</th><th>Processing Activity / Purpose</th><th>Notice &amp; Language</th><th>Channel</th><th>When</th><th>Status</th><th>Artifact</th></tr>
        ${
          consents.length
            ? consents
                .slice()
                .reverse()
                .map(
                  (c) => `
            <tr>
              <td>${esc(custName(c.customerId))} <span class="mute">(${esc(c.customerId)})</span></td>
              <td>${esc(actName(c.purposeId))}</td>
              <td>v${c.version} · ${pill('', c.language || 'en')}</td>
              <td>${esc(c.channel)}</td>
              <td class="mute">${ago(c.at)}</td>
              <td>${pill(c.status === 'granted' ? 'ok' : 'bad', c.status)}</td>
              <td><button class="sm" data-cns-art="${esc(c.id)}">View Artifact</button></td>
            </tr>
          `
                )
                .join('')
            : '<tr><td colspan="7" class="empty">No consent records yet.</td></tr>'
        }
      </table>
    </div>
    ${
      selectedArtifact
        ? `<div class="card" style="margin-top:12px;border-color:#6d28d9">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <h3 style="margin:0">Verifiable DPDP Consent Artifact · ${esc(selectedArtifact.artifactId)}</h3>
              <div style="display:flex;gap:8px">
                <button class="sm pri" id="cns-dl-art">Download JSON</button>
                <button class="sm" id="cns-close-art">Close</button>
              </div>
            </div>
            <pre>${esc(JSON.stringify(selectedArtifact, null, 2))}</pre>
          </div>`
        : ''
    }
  `;
}

export function bindConsentRecordsHandlers(rerender) {
  document.getElementById('cns-close-art')?.addEventListener('click', () => {
    selectedArtifact = null;
    rerender();
  });
  document.getElementById('cns-dl-art')?.addEventListener('click', () => {
    if (!selectedArtifact) return;
    const blob = new Blob([JSON.stringify(selectedArtifact, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedArtifact.artifactId}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Downloaded DPDP Consent Artifact');
  });
  document.getElementById('view').onclick = async (e) => {
    const btn = e.target.closest('[data-cns-art]');
    if (btn) {
      try {
        selectedArtifact = await getConsentArtifact(btn.dataset.cnsArt);
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    }
  };
}

export async function renderPurposesPage() {
  const [activities, consents, assets] = await Promise.all([
    listProcessingActivities(),
    listConsents(),
    listAssets(),
  ]);
  const assetName = (id) => assets.find((a) => a.id === id)?.name || id;

  return `
    <h2>Purposes</h2>
    <p class="sub">Each purpose maps to RoPA processing activities, legal bases, systems, and retention durations.</p>
    <div class="card" style="overflow-x:auto">
      <table>
        <tr><th>Purpose / Activity</th><th>Legal basis</th><th>Data categories</th><th>Systems</th><th>Retention</th><th>Active Consents</th><th>Notice</th></tr>
        ${activities
          .map(
            (p) => `
            <tr>
              <td><b>${esc(p.name)}</b></td>
              <td>${pill(p.legalBasis === 'consent' ? 'acc' : p.legalBasis === 'none' ? 'bad' : '', formatBasis(p.legalBasis))}</td>
              <td class="mute">${esc((p.dataCategories || []).join(', '))}</td>
              <td>${(p.assetIds || []).map((s) => pill('', assetName(s))).join(' ')}</td>
              <td>${Math.round((p.retentionDays || 365) / 36.5) / 10} yrs</td>
              <td>${consents.filter((c) => c.purposeId === p.id && c.status === 'granted').length}</td>
              <td>v${p.version}</td>
            </tr>
          `
          )
          .join('')}
      </table>
    </div>
    <div class="card" style="margin-top:12px">
      <h3>Add purpose</h3>
      <div class="form">
        <input id="pn" placeholder="Insurance underwriting" aria-label="Purpose name">
        <select id="pb" aria-label="Legal basis">
          <option value="consent">Consent</option>
          <option value="contract">Contract</option>
          <option value="legal_obligation">Legal obligation</option>
          <option value="legitimate_interest">Legitimate interest</option>
        </select>
        <input id="pr" type="number" value="365" style="width:90px" aria-label="Retention days">
        <button class="pri" id="padd">Create purpose</button>
      </div>
    </div>
  `;
}

export function bindPurposesHandlers(rerender) {
  document.getElementById('padd')?.addEventListener('click', async () => {
    try {
      await createProcessingActivity({
        name: document.getElementById('pn').value,
        legalBasis: document.getElementById('pb').value,
        retentionDays: document.getElementById('pr').value,
      });
      showToast('Purpose created in RoPA');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });
}

export async function renderConsentCheckPage() {
  const [customers, activities] = await Promise.all([listCustomers(), listProcessingActivities()]);
  const custOpts = customers.map((c) => ({ id: c.id, name: `${c.name} (${c.id})` }));

  return `
    <h2>Consent Check API <span class="pill acc">Frontend Service Simulation</span></h2>
    <p class="sub">Applications call <code>consentService.checkConsent(customerId, purposeId)</code> before processing or sharing personal data.</p>
    <div class="card">
      <div class="form">
        ${selectBox('cc', custOpts)}
        ${selectBox('cp', activities)}
        <button class="pri" id="ccheck">Check consent</button>
        <button id="cgrant">Grant consent</button>
      </div>
      <pre id="cout">${esc(lastCheckJson)}</pre>
    </div>
  `;
}

export function bindConsentCheckHandlers() {
  document.getElementById('ccheck')?.addEventListener('click', async () => {
    try {
      const r = await checkConsent(document.getElementById('cc').value, document.getElementById('cp').value);
      lastCheckJson = JSON.stringify(r, null, 2);
      document.getElementById('cout').textContent = lastCheckJson;
    } catch (err) {
      showToast(err.message);
    }
  });
  document.getElementById('cgrant')?.addEventListener('click', async () => {
    try {
      await grantConsent(document.getElementById('cc').value, document.getElementById('cp').value, 'dashboard');
      showToast('Consent granted');
    } catch (err) {
      showToast(err.message);
    }
  });
}

export async function renderWithdrawalsPage() {
  const [customers, activities, withdrawals, lineage] = await Promise.all([
    listCustomers(),
    listProcessingActivities(),
    listWithdrawals(),
    getLineageDashboardData({ consentOnly: true }),
  ]);

  const consentPurposes = activities.filter((p) => p.legalBasis === 'consent');
  const custOpts = customers.map((c) => ({ id: c.id, name: `${c.name} (${c.id})` }));

  return `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap">
      <div>
        <h2>Withdrawals & Consent Impact</h2>
        <p class="sub">Simulating consent withdrawal identifies affected RoPA activities, downstream CRM/external vendors, and triggers governance workflows without automatically deleting records.</p>
      </div>
      <button class="pri" id="w-demo-mkt">Simulate Marketing Withdrawal (Asha Menon)</button>
    </div>

    <div class="card" style="margin-bottom:12px">
      <h3>Trigger Consent Withdrawal Simulation</h3>
      <div class="form">
        ${selectBox('wc', custOpts)}
        ${selectBox('wp', consentPurposes)}
        <button class="pri" id="wgo">Withdraw consent</button>
      </div>
      <p class="mute" style="margin:0">Note: Records are <b>not</b> automatically deleted on consent withdrawal; downstream stop-processing workflows are triggered and audited.</p>
    </div>

    <div class="card" style="margin-bottom:12px">
      <h3>Consent-Required Lineage Flows (${lineage.rawFlows.length})</h3>
      <table>
        <tr><th>Flow</th><th>Processing Activity</th><th>External / Internal</th><th>Consent Covered</th></tr>
        ${lineage.rawFlows
          .map((f) => {
            const src = lineage.nodes.find((n) => n.id === f.sourceSystemId)?.label || f.sourceSystemId;
            const dst = lineage.nodes.find((n) => n.id === f.destinationSystemId)?.label || f.destinationSystemId;
            const act = activities.find((a) => a.id === f.processingActivityId)?.name || '-';
            const edge = lineage.edges.find((e) => e.flowId === f.id);
            const cov = edge?.flow?.consentCovered ?? true;
            return `<tr><td>${esc(src)} → ${esc(dst)}</td><td>${esc(act)}</td><td>${pill(f.classification === 'External' ? 'bad' : 'acc', f.classification)}</td><td>${pill(cov ? 'ok' : 'warn', cov ? 'Active consents exist' : 'Missing active consent')}</td></tr>`;
          })
          .join('')}
      </table>
    </div>

    ${
      withdrawals.length
        ? withdrawals
            .map(
              (w) => `
          <div class="card" style="margin-top:12px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <h3 style="margin:0">${esc(w.customerName)} (${esc(w.customerId)}) · ${esc(w.purposeName)}</h3>
              <div>${pill('warn', 'No Auto-Delete')} <span class="mute">${ago(w.createdAt)}</span></div>
            </div>
            <p class="mute" style="margin:6px 0">${esc(w.note)}</p>

            <div class="grid g2" style="margin:8px 0">
              <div style="background:var(--chip);padding:10px;border-radius:8px">
                <b style="font-size:12.5px">Affected Flows (${w.impactedFlows.length})</b>
                ${w.impactedFlows.map((f) => `<div style="font-size:12.5px;margin-top:4px">${esc(f.sourceName)} → ${esc(f.destinationName)} ${pill(f.classification === 'External' ? 'bad' : '', f.classification)}</div>`).join('')}
              </div>
              <div style="background:var(--chip);padding:10px;border-radius:8px">
                <b style="font-size:12.5px">Impacted Vendors (${w.impactedVendors.length})</b>
                ${w.impactedVendors.length ? w.impactedVendors.map((v) => `<div style="font-size:12.5px;margin-top:4px">${esc(v.name)} ${pill(v.connected ? 'ok' : 'warn', v.connected ? 'API Triggered' : 'Manual Notice')}</div>`).join('') : '<div class="mute" style="margin-top:4px">None</div>'}
              </div>
            </div>

            ${
              w.workflowExecutions?.length
                ? `<div style="margin:8px 0;padding:8px 10px;border:1px solid var(--line);border-radius:8px">
                    <b style="font-size:12.5px">Triggered Workflow Execution</b>
                    ${w.workflowExecutions
                      .map(
                        (ex) => `
                      <div class="rw">
                        <span style="flex:1"><b>${esc(ex.workflowName)}</b></span>
                        ${pill(ex.result.includes('Completed') ? 'ok' : 'warn', ex.result)}
                      </div>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">
                        ${(ex.steps || []).map((st) => pill(st.status === 'completed' ? 'ok' : st.status === 'skipped' ? '' : 'warn', `${st.action}: ${st.status}`)).join('')}
                      </div>`
                      )
                      .join('')}
                  </div>`
                : ''
            }

            <table>
              <tr><th>Downstream Asset</th><th>Status</th><th>Detail</th><th></th></tr>
              ${(w.tasks || [])
                .map(
                  (t) => `
                  <tr>
                    <td>${esc(t.systemName)}</td>
                    <td>${pill(t.status === 'acknowledged' ? 'ok' : t.status === 'retained' ? 'acc' : 'bad', t.status)}</td>
                    <td class="mute">${esc(t.reason)}</td>
                    <td style="text-align:right">${t.status === 'failed' ? `<button class="sm" data-wdretry="${esc(w.id)}|${esc(t.id)}">Confirm Manual Notice</button>` : ''}</td>
                  </tr>
                `
                )
                .join('')}
            </table>
          </div>
        `
            )
            .join('')
        : '<div class="card"><div class="empty">No withdrawal simulations yet. Click <b>Simulate Marketing Withdrawal (Asha Menon)</b> or select a customer above.</div></div>'
    }
  `;
}

export function bindWithdrawalsHandlers(rerender) {
  document.getElementById('wgo')?.addEventListener('click', async () => {
    try {
      await withdrawConsent(document.getElementById('wc').value, document.getElementById('wp').value);
      showToast('Consent withdrawal simulated — downstream impact & workflow logged');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('w-demo-mkt')?.addEventListener('click', async () => {
    try {
      await withdrawConsent('C100', 'pa_marketing');
      showToast('Simulated Marketing consent withdrawal for Asha Menon (C100)');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('view').onclick = async (e) => {
    const btn = e.target.closest('[data-wdretry]');
    if (btn) {
      const [wid, tid] = btn.dataset.wdretry.split('|');
      try {
        await retryWithdrawalTask(wid, tid);
        showToast('Downstream task verified');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    }
  };
}
