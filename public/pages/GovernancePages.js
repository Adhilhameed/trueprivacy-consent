/**
 * GovernancePages: Home Dashboard, Requests (DSAR), Vendor Inventory, Assessments, Breach Management & Audit Log.
 * Reuses existing TruePrivacy UI & styles backed by centralized localStorage services.
 */

import { esc, pill, ago, deadlinePill, riskBadge, selectBox, showToast } from '../components/ui.js';
import {
  getHomeSummary,
  listRequests,
  createRequest,
  advanceRequest,
  listVendors,
  createVendor,
  assessVendor,
  listIncidents,
  createIncident,
  advanceIncident,
  listAuditLog,
  listDpiaAssessments,
  createDpiaAssessment,
  exportCustomerDataBundle,
} from '../services/governanceService.js';
import { listCustomers } from '../services/consentService.js';
import { listAssets } from '../services/inventoryService.js';
import { executeFinTrustDsrOrchestration } from '../services/transferService.js';

import { getState, setMockDataEnabled } from '../services/store.js';

export async function renderHomePage() {
  const [s, customers, assets, rawState] = await Promise.all([
    getHomeSummary(),
    listCustomers(),
    listAssets(),
    getState(),
  ]);
  const custName = (id) => customers.find((c) => c.id === id)?.name || id;
  const assetName = (id) => assets.find((a) => a.id === id)?.name || id;
  const lv = {
    danger: ['var(--bad-bg)', 'var(--bad)'],
    warn: ['var(--warn-bg)', 'var(--warn)'],
    info: ['var(--accent-bg)', 'var(--accent)'],
  };
  const col = s.posture >= 80 ? '#17b26a' : s.posture >= 60 ? '#e8a317' : '#d92d20';
  const w = s.latestWithdrawal;
  const inc = s.incident;
  const isEmpty = s.dataStores === 0 && s.totalFlows === 0 && customers.length === 0;

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">
      <div class="mute">
        ${rawState.mockDataEnabled ? pill('warn', 'Mock Data: ON') : pill('ok', 'Clean Mode: Mock Data OFF')}
        Frontend Workspace persisted in <code>localStorage</code>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="pri" onclick="location.hash='import'">Import JSON / CSV</button>
        <button id="home-toggle-mock">${rawState.mockDataEnabled ? 'Disable Mock Data' : 'Enable Mock Data'}</button>
        <button onclick="location.hash='simulator'">FinTrust Data Workflow</button>
        <button onclick="location.hash='lineage'">Data Lineage</button>
      </div>
    </div>

    ${
      isEmpty
        ? `<div class="card" style="margin-bottom:12px;border-color:var(--accent);background:var(--accent-bg)">
            <h3 style="margin:0 0 4px;color:var(--accent)">Empty Workspace Ready for Your Data</h3>
            <p style="margin:0 0 10px">Mock data is currently <b>disabled</b>. Import your own Assets, RoPA Activities, Data Lineage Flows, Customers, and Consents (JSON or CSV) to test your scenarios, or enable the FinTrust mock dataset with one click.</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="pri" onclick="location.hash='import'">Go to Import Data</button>
              <button id="home-enable-mock-banner">Enable FinTrust Mock Data</button>
            </div>
          </div>`
        : ''
    }

    <div class="kpis">
      <div><span>Data stores & assets</span><b>${s.dataStores}</b><span>${s.totalFlows} lineage flows</span></div>
      <div><span>Active consents</span><b>${s.activeConsents}</b><span>${s.checks} checks, ${s.denied} denied</span></div>
      <div><span>Unverified / Unmapped</span><b>${s.unverifiedCount}</b><span>${s.unmappedCount} lack approved purpose</span></div>
      <div><span>Workflow runs</span><b>${s.workflowExecutions}</b><span>${s.openIncidents} open incident(s)</span></div>
      <div class="ring">
        <svg width="52" height="52" viewBox="0 0 52 52" role="img" aria-label="Compliance posture ${s.posture}">
          <circle cx="26" cy="26" r="21" fill="none" stroke="var(--chip)" stroke-width="6"/>
          <circle cx="26" cy="26" r="21" fill="none" stroke="${col}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${Math.round(s.posture * 1.32)} 140" transform="rotate(-90 26 26)"/>
          <text x="26" y="27" text-anchor="middle" dominant-baseline="central" font-size="14" fill="var(--ink)">${s.posture}</text>
        </svg>
        <div><b style="font-size:14px">Compliance posture</b><span>DPDP, GDPR, RBI</span></div>
      </div>
    </div>

    <p class="sec">What should we do next?</p>
    <p class="sub" style="margin:-4px 0 8px">${s.actions.length} governance items calculated from live demo state.</p>
    <div class="card" style="padding:0">
      ${
        s.actions.length
          ? s.actions
              .map(
                (a) =>
                  `<div class="act">
                    <span class="ct" style="background:${lv[a.level][0]};color:${lv[a.level][1]}">${a.n}</span>
                    <div style="flex:1"><b>${esc(a.title)}</b><span class="mute">${esc(a.detail)}</span></div>
                    <button onclick="location.hash='${a.route}'">${esc(a.cta)}</button>
                  </div>`
              )
              .join('')
          : '<div class="empty">Nothing needs attention right now.</div>'
      }
    </div>

    <p class="sec">Consent & Withdrawal Impact</p>
    <div class="grid g2">
      <div class="card">
        <h3>Consent by Purpose</h3>
        ${s.perPurpose
          .map(
            (p) =>
              `<div class="rw"><span style="width:180px">${esc(p.name)}</span><div class="bar"><i style="width:${p.pct}%"></i></div><span style="width:36px;text-align:right">${p.pct}%</span></div>`
          )
          .join('')}
      </div>
      <div class="card">
        <h3>Latest Withdrawal Simulation ${w ? pill('acc', `${w.customerName}, ${w.purposeName}`) : ''}</h3>
        ${
          w
            ? (w.tasks || [])
                .map(
                  (t) =>
                    `<div class="rw"><span style="flex:1">${esc(t.systemName)}</span>${pill(
                      t.status === 'acknowledged' ? 'ok' : t.status === 'retained' ? 'acc' : 'bad',
                      t.status
                    )}</div>`
                )
                .join('')
            : '<div class="empty">No withdrawal simulations yet. Try one in Withdrawals.</div>'
        }
      </div>
    </div>

    <p class="sec">Third-Party Risk, DSARs & Retention</p>
    <div class="grid g2">
      <div class="card">
        <h3>Vendor Risk</h3>
        ${s.vendors
          .map(
            (v) =>
              `<div class="rw"><span style="flex:1">${esc(v.name)}</span><span class="mute">${esc(v.dataShared.join(', '))}</span>${riskBadge(v.risk)}</div>`
          )
          .join('')}
      </div>
      <div class="card">
        <h3>Privacy Centre Requests & Retention</h3>
        ${
          s.requests.length
            ? s.requests
                .map(
                  (r) =>
                    `<div class="rw"><span style="flex:1">${esc(r.type)} · ${esc(custName(r.customerId))}</span>${deadlinePill(r.dueAt)}</div>`
                )
                .join('')
            : '<div class="empty">No open requests.</div>'
        }
        <div class="rw" style="margin-top:6px">
          <span style="flex:1">Retention policies / Active holds / Jobs</span>
          ${pill('acc', `${s.retention.policies} policies`)} ${pill('warn', `${s.retention.holds} holds`)}
        </div>
      </div>
    </div>

    <p class="sec">Breach Management</p>
    <div class="card">
      ${
        inc
          ? `<div class="rw" style="border:none"><b style="font-weight:500;flex:1">${esc(inc.title)}</b>${deadlinePill(inc.regulatorDeadline)}</div>
             <p class="mute" style="margin:0">${inc.affected.toLocaleString()} affected · ${esc(inc.categories.join(', '))} · ${esc(inc.vendorName || 'Internal')} · Systems: ${esc((inc.systemIds || []).map(assetName).join(', '))} · Status: ${esc(inc.status)}</p>`
          : '<div class="empty">No open incidents.</div>'
      }
    </div>
  `;
}

export function bindHomeHandlers(rerender) {
  document.getElementById('home-toggle-mock')?.addEventListener('click', async () => {
    const st = await getState();
    const next = !st.mockDataEnabled;
    await setMockDataEnabled(next);
    showToast(next ? 'FinTrust Mock Data enabled' : 'Mock Data disabled — workspace cleared');
    rerender();
  });
  document.getElementById('home-enable-mock-banner')?.addEventListener('click', async () => {
    await setMockDataEnabled(true);
    showToast('FinTrust Mock Data enabled');
    rerender();
  });
}

export async function renderRequestsPage() {
  const [reqs, customers] = await Promise.all([listRequests(), listCustomers()]);
  const custOpts = customers.map((c) => ({ id: c.id, name: `${c.name} (${c.id})` }));
  const custName = (id) => customers.find((c) => c.id === id)?.name || id;
  const nextLabel = { received: 'Verify identity', verified: 'Start work', in_progress: 'Complete' };
  const resText = (x) =>
    !x.result
      ? ''
      : x.type === 'erasure'
        ? `Simulated deleted ${x.result.deleted}, kept ${x.result.kept}${x.result.reasons?.length ? ` (${x.result.reasons.join('; ')})` : ''}`
        : `Export ready: ${x.result.records} records, ${x.result.systems} systems`;

  return `
    <h2>Requests (DSAR)</h2>
    <p class="sub">Access, correction, erasure, and grievance requests. Erasure requests automatically trigger Data Subject Deletion workflows.</p>
    <div class="card">
      <div class="form">
        ${selectBox('rc', custOpts)}
        <select id="rt" aria-label="Request type">
          <option value="access">Access</option>
          <option value="correction">Correction</option>
          <option value="erasure">Erasure</option>
          <option value="grievance">Grievance</option>
        </select>
        <select id="rch" aria-label="Channel">
          <option>web</option><option>app</option><option>email</option><option>sms</option><option>assisted</option>
        </select>
        <button class="pri" id="radd">Log request</button>
      </div>
    </div>
    <div class="card" style="margin-top:12px;overflow-x:auto">
      <table>
        <tr><th>Request</th><th>Customer</th><th>Channel</th><th>Due</th><th>Status</th><th>Outcome</th><th></th></tr>
        ${reqs
          .map(
            (x) => `
            <tr>
              <td>${esc(x.type)}<br><span class="mute">${esc(x.id)}</span></td>
              <td>${esc(custName(x.customerId))}</td>
              <td>${esc(x.channel)}</td>
              <td>${x.status === 'completed' ? '' : deadlinePill(x.dueAt)}</td>
              <td>${pill(x.status === 'completed' ? 'ok' : 'acc', x.status.replace('_', ' '))}</td>
              <td class="mute">
                ${esc(resText(x))}
                ${
                  x.systemResults?.length
                    ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px">${x.systemResults
                        .map((sr) => pill(sr.status === 'Completed' || sr.status === 'De-identified' ? 'ok' : sr.status === 'Retained' ? 'acc' : 'warn', `${sr.systemName}: ${sr.status}`))
                        .join('')}</div>`
                    : ''
                }
              </td>
              <td style="text-align:right;white-space:nowrap">
                ${x.type === 'access' ? `<button class="sm" data-dsar-dl="${esc(x.customerId)}">Download JSON</button> ` : ''}
                ${x.type === 'erasure' && x.status !== 'completed' ? `<button class="sm" data-orch="${esc(x.customerId)}|${esc(x.id)}">Traverse Lineage</button> ` : ''}
                ${x.status !== 'completed' ? `<button class="sm" data-adv="${esc(x.id)}">${nextLabel[x.status]}</button>` : ''}
              </td>
            </tr>
          `
          )
          .join('')}
      </table>
    </div>
  `;
}

export function bindRequestsHandlers(rerender) {
  document.getElementById('radd')?.addEventListener('click', async () => {
    try {
      await createRequest({
        customerId: document.getElementById('rc').value,
        type: document.getElementById('rt').value,
        channel: document.getElementById('rch').value,
      });
      showToast('Request logged');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });
  document.getElementById('view').onclick = async (e) => {
    const dlBtn = e.target.closest('[data-dsar-dl]');
    if (dlBtn) {
      try {
        const bundle = await exportCustomerDataBundle(dlBtn.dataset.dsarDl);
        const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `dsar-portability-${dlBtn.dataset.dsarDl}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showToast('Downloaded portable DSAR JSON package');
      } catch (err) {
        showToast(err.message);
      }
      return;
    }
    const orchBtn = e.target.closest('[data-orch]');
    if (orchBtn) {
      const [cid, rid] = orchBtn.dataset.orch.split('|');
      try {
        await executeFinTrustDsrOrchestration(cid, rid);
        showToast('Lineage traversal & per-system DSR verification updated');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
      return;
    }
    const btn = e.target.closest('[data-adv]');
    if (btn) {
      try {
        await advanceRequest(btn.dataset.adv);
        showToast('Request advanced');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    }
  };
}

export async function renderVendorsPage() {
  const vendors = await listVendors();
  return `
    <h2>Vendor Inventory</h2>
    <p class="sub">External third parties connected to Data Lineage and Consent Withdrawal cascades.</p>
    <div class="card" style="overflow-x:auto">
      <table>
        <tr><th>Vendor</th><th>Data Shared</th><th>Connector</th><th>Excess / Risk Flags</th><th>Risk</th></tr>
        ${vendors
          .map(
            (v) => `
            <tr>
              <td><b>${esc(v.name)}</b></td>
              <td class="mute">${esc((v.dataShared || []).join(', '))}</td>
              <td>${v.connected ? pill('ok', 'API Connected (Sim)') : pill('warn', 'Manual Only')}</td>
              <td>${v.excess.length ? pill('warn', 'Excess: ' + v.excess.join(', ')) : '<span class="mute">Aligned</span>'}</td>
              <td>${riskBadge(v.risk)}</td>
            </tr>
          `
          )
          .join('')}
      </table>
    </div>
    <div class="card" style="margin-top:12px">
      <h3>Add External Vendor</h3>
      <div class="form">
        <input id="vn" placeholder="Vendor name" aria-label="Vendor name">
        <input id="vd" placeholder="Data shared: full_name, phone" aria-label="Data shared" style="min-width:220px">
        <input id="vp" placeholder="Activity IDs: pa_marketing" aria-label="Activity IDs">
        <button class="pri" id="vadd">Add vendor</button>
      </div>
    </div>
  `;
}

export function bindVendorsHandlers(rerender) {
  document.getElementById('vadd')?.addEventListener('click', async () => {
    try {
      await createVendor({
        name: document.getElementById('vn').value,
        dataShared: document.getElementById('vd').value,
        purposeIds: document.getElementById('vp').value,
      });
      showToast('Vendor added to inventory & lineage');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });
}

export async function renderAssessmentsPage() {
  const [vendors, dpias, assets] = await Promise.all([listVendors(), listDpiaAssessments(), listAssets()]);
  return `
    <h2>Privacy &amp; Vendor Assessments (DPIA)</h2>
    <p class="sub">Run structured DPIA questionnaires that feed into Data Map inherent risk, and track vendor privacy reviews.</p>

    <div class="card" style="margin-bottom:14px">
      <h3>New DPIA Assessment Questionnaire</h3>
      <div class="form">
        <input id="dpia-title" placeholder="Assessment title (e.g. Credit Bureau Cross-Check DPIA)" style="min-width:250px">
        <select id="dpia-asset">
          ${assets.length ? assets.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('') : '<option value="">General Workspace</option>'}
        </select>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px;margin-bottom:10px;font-size:12.5px">
        <label><input type="checkbox" id="dpia-sens" checked> Processes Sensitive PII (PAN, Aadhaar, Financial)?</label>
        <label><input type="checkbox" id="dpia-ext" checked> External 3rd-Party Vendor transfer?</label>
        <label><input type="checkbox" id="dpia-xb"> Cross-border / Multi-region transfer?</label>
        <label><input type="checkbox" id="dpia-auto"> Automated scoring / profiling decision?</label>
        <label><input type="checkbox" id="dpia-ctrl" checked> Encryption &amp; access controls verified?</label>
      </div>
      <button class="pri" id="dpia-create-btn">Run Risk Scoring &amp; Save DPIA</button>
    </div>

    <div class="card" style="margin-bottom:14px;overflow-x:auto">
      <h3>DPIA Assessments (${dpias.length})</h3>
      <table>
        <tr><th>Assessment</th><th>System</th><th>Score</th><th>Inherent Risk</th><th>Recommendation</th><th>Status</th></tr>
        ${
          dpias.length
            ? dpias
                .map(
                  (d) => `
                  <tr>
                    <td><b>${esc(d.name)}</b></td>
                    <td>${esc(d.assetName)}</td>
                    <td>${d.score}/100</td>
                    <td>${pill(d.risk === 'Critical risk' || d.risk === 'High' ? 'bad' : d.risk === 'Medium' ? 'warn' : 'ok', d.risk)}</td>
                    <td class="mute">${esc(d.recommendation)}</td>
                    <td>${pill(d.status === 'Approved' ? 'ok' : 'warn', d.status)}</td>
                  </tr>
                `
                )
                .join('')
            : '<tr><td colspan="6" class="empty">No DPIA assessments created yet. Complete the questionnaire above.</td></tr>'
        }
      </table>
    </div>

    <div class="card" style="overflow-x:auto">
      <h3>Vendor Privacy Reviews (${vendors.length})</h3>
      <table>
        <tr><th>Vendor</th><th>Score</th><th>Expiry</th><th>Record New Review</th></tr>
        ${
          vendors.length
            ? vendors
                .map(
                  (v) => `
            <tr>
              <td><b>${esc(v.name)}</b></td>
              <td>${v.assessment?.score ?? 0}/100</td>
              <td>${pill(v.daysToExpiry < 0 ? 'bad' : v.daysToExpiry < 30 ? 'warn' : 'ok', v.daysToExpiry < 0 ? 'Expired' : `${v.daysToExpiry} days`)}</td>
              <td>
                <input type="number" min="0" max="100" placeholder="Score" style="width:80px" id="sc-${esc(v.id)}" aria-label="Score for ${esc(v.name)}">
                <button class="sm" data-assess="${esc(v.id)}">Save (12 mo)</button>
              </td>
            </tr>
          `
                )
                .join('')
            : '<tr><td colspan="4" class="empty">No vendors in workspace.</td></tr>'
        }
      </table>
    </div>
  `;
}

export function bindAssessmentsHandlers(rerender) {
  document.getElementById('dpia-create-btn')?.addEventListener('click', async () => {
    try {
      const res = await createDpiaAssessment({
        title: document.getElementById('dpia-title').value,
        assetId: document.getElementById('dpia-asset').value,
        processesSensitive: document.getElementById('dpia-sens').checked,
        externalVendor: document.getElementById('dpia-ext').checked,
        crossBorder: document.getElementById('dpia-xb').checked,
        automatedDecision: document.getElementById('dpia-auto').checked,
        controlsVerified: document.getElementById('dpia-ctrl').checked,
      });
      showToast(`DPIA scored ${res.score}/100 (${res.risk})`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });
  document.getElementById('view').onclick = async (e) => {
    const btn = e.target.closest('[data-assess]');
    if (btn) {
      try {
        const val = document.getElementById('sc-' + btn.dataset.assess)?.value;
        await assessVendor(btn.dataset.assess, val, 12);
        showToast('Assessment saved');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    }
  };
}

export async function renderIncidentsPage() {
  const [incidents, vendors, assets] = await Promise.all([listIncidents(), listVendors(), listAssets()]);
  const assetName = (id) => assets.find((a) => a.id === id)?.name || id;
  const nx = { detected: 'Mark triaged', triaged: 'Mark notified', notified: 'Close' };
  const order = ['detected', 'triaged', 'notified', 'closed'];

  return `
    <h2>Breach Management</h2>
    <p class="sub">Affected systems, categories, and vendors traced directly from lineage.</p>
    <div class="card">
      <div class="form">
        <input id="it" placeholder="Incident summary" style="flex:1;min-width:200px" aria-label="Incident title">
        ${selectBox('iv', vendors, 'Vendor involved')}
        <input id="ia" type="number" placeholder="People affected" style="width:140px" aria-label="People affected">
        <button class="pri" id="iadd">Report incident</button>
      </div>
    </div>
    ${
      incidents.length
        ? incidents
            .map(
              (x) => `
          <div class="card" style="margin-top:12px">
            <h3>${esc(x.title)} ${x.status !== 'closed' ? deadlinePill(x.regulatorDeadline) : pill('ok', 'Closed')}</h3>
            <p class="mute" style="margin:0 0 8px">
              ${x.affected.toLocaleString()} people · Data: ${esc((x.categories || []).join(', '))} ·
              Vendor: ${esc(x.vendorName || 'None')} · Systems: ${esc((x.systemIds || []).map(assetName).join(', ') || 'None')} ·
              Owner: ${esc(x.owner)}
            </p>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
              ${order.map((s) => pill(order.indexOf(s) <= order.indexOf(x.status) ? 'ok' : '', s)).join('')}
              ${x.status !== 'closed' ? `<button class="sm" style="margin-left:auto" data-inc="${esc(x.id)}">${nx[x.status]}</button>` : ''}
            </div>
          </div>
        `
            )
            .join('')
        : '<div class="empty">No incidents recorded.</div>'
    }
  `;
}

export function bindIncidentsHandlers(rerender) {
  document.getElementById('iadd')?.addEventListener('click', async () => {
    try {
      await createIncident({
        title: document.getElementById('it').value,
        vendorId: document.getElementById('iv').value,
        affected: document.getElementById('ia').value,
      });
      showToast('Incident reported');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });
  document.getElementById('view').onclick = async (e) => {
    const btn = e.target.closest('[data-inc]');
    if (btn) {
      try {
        await advanceIncident(btn.dataset.inc);
        showToast('Incident updated');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    }
  };
}

export async function renderAuditPage() {
  const audit = await listAuditLog();
  return `
    <h2>Audit Log</h2>
    <p class="sub">Immutable frontend audit evidence for discovery syncs, lineage edits, consent withdrawals, retention simulations, and workflow executions.</p>
    <div class="card" style="overflow-x:auto">
      ${
        audit.length
          ? `<table>
              <tr><th>Event</th><th>Detail</th><th>When</th></tr>
              ${audit
                .map(
                  (x) =>
                    `<tr><td>${pill('acc', x.type)}</td><td>${esc(x.detail)}</td><td class="mute">${ago(x.at)} (${esc(new Date(x.at).toLocaleTimeString())})</td></tr>`
                )
                .join('')}
            </table>`
          : '<div class="empty">No audit events recorded yet.</div>'
      }
    </div>
  `;
}
