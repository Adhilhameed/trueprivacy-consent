/**
 * Customer360Page: Unified Customer Data Lineage Search.
 * Allows administrators to search a customer (e.g. CUST-1001, Arun Kumar, LOAN-5001)
 * and see their complete footprint: connected systems, vendors, purposes, categories,
 * consent status, transfer events, and pending privacy requests.
 */

import { esc, pill, ago, chipList, formatBasis, showToast } from '../components/ui.js';
import { getCustomer360Footprint, executeFinTrustDsrOrchestration } from '../services/transferService.js';
import { grantConsent, withdrawConsent } from '../services/consentService.js';

let currentSearch = 'CUST-1001';
let activeSection = 'all'; // 'all' | 'systems' | 'vendors' | 'consents' | 'transfers' | 'dsr'

export async function renderCustomer360Page() {
  const fp = await getCustomer360Footprint(currentSearch);
  if (!fp) {
    return `
      <h2>Unified Customer Data Lineage <span class="pill acc">Customer 360°</span></h2>
      <p class="sub">Search any customer to view connected systems, vendors, consent status, transfer events, and privacy requests.</p>
      <div class="card">
        <div class="empty">No customers in workspace yet. Import customers in <a href="#import">Import &amp; Mock Mode</a>, register one in <a href="#simulator">FinTrust Data Workflow</a>, or enable Mock Data.</div>
      </div>
    `;
  }

  const { customer: c, metrics: m } = fp;
  const assetName = (id) => fp.connectedAssets.find((a) => a.id === id)?.name || id;
  const actName = (id) => fp.processingActivities.find((p) => p.id === id)?.name || id;

  return `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap">
      <div>
        <h2>Unified Customer Data Lineage <span class="pill acc">Customer 360°</span></h2>
        <p class="sub">Answer from one screen: Where is this customer's personal data? Who accesses it? What happens when consent changes or a DSR is filed?</p>
      </div>
      <div class="form" style="margin:0">
        <input id="c360-search" placeholder="Search CUST-1001, Arun, LOAN-5001..." value="${esc(currentSearch)}" style="min-width:240px">
        <select id="c360-pick" aria-label="Select customer">
          ${fp.allCustomers
            .map(
              (x) =>
                `<option value="${esc(x.id)}"${x.id === c.id ? ' selected' : ''}>${esc(x.name)} (${esc(x.id)})</option>`
            )
            .join('')}
        </select>
        <button class="pri" id="c360-go">Search</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <div>
          <h3 style="margin:0;font-size:16px">${esc(c.name)} ${pill('acc', c.id)} ${c.applicationId ? pill('', c.applicationId) : ''}</h3>
          <div class="mute" style="margin-top:4px">
            Email: ${esc(c.email || '-')} · Phone: ${esc(c.phone || '-')} · Loan: ${esc(c.loanType || 'Personal Loan')}
            ${c.kycRef ? ` · KYC Ref: <code>${esc(c.kycRef)}</code>` : ''}
            ${c.creditRef ? ` · Credit Ref: <code>${esc(c.creditRef)}</code>` : ''}
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="sm" onclick="location.hash='simulator'">Open Workflow Simulator</button>
          <button class="sm pri" id="c360-run-dsr" data-cid="${esc(c.id)}">Run Erasure Orchestration</button>
        </div>
      </div>
    </div>

    <div class="kpis" style="margin-bottom:12px;cursor:pointer">
      <div data-c360-tab="systems"><span>Connected systems</span><b>${m.connectedSystems}</b><span>click to filter</span></div>
      <div data-c360-tab="vendors"><span>Third-party vendors</span><b>${m.thirdPartyVendors}</b><span>external processors</span></div>
      <div data-c360-tab="all"><span>Processing activities</span><b>${m.processingActivities}</b><span>${m.dataCategories} data categories</span></div>
      <div data-c360-tab="consents"><span>Active consents</span><b>${m.activeConsents}</b><span>${m.restrictions} restricted/denied</span></div>
      <div data-c360-tab="transfers"><span>Transfer events</span><b>${m.transferEventsCount}</b><span>${m.blockedTransfersCount} blocked by policy</span></div>
      <div data-c360-tab="dsr"><span>Pending privacy actions</span><b>${m.pendingActions}</b><span>${fp.holds.length} legal hold(s)</span></div>
    </div>

    <div class="form" style="margin-bottom:12px">
      ${[
        ['all', 'All Footprint'],
        ['systems', `Systems (${m.connectedSystems})`],
        ['vendors', `Vendors (${m.thirdPartyVendors})`],
        ['consents', 'Consent & Restrictions'],
        ['transfers', `Transfer Events (${m.transferEventsCount})`],
        ['dsr', `DSRs (${fp.requests.length})`],
      ]
        .map(
          ([k, lbl]) =>
            `<button class="sm ${activeSection === k ? 'pri' : ''}" data-c360-tab="${k}">${esc(lbl)}</button>`
        )
        .join('')}
    </div>

    ${
      activeSection === 'all' || activeSection === 'systems'
        ? `<div class="card" style="margin-bottom:12px;overflow-x:auto">
            <h3>Connected Systems & Data Categories (${fp.connectedAssets.length})</h3>
            <p class="mute" style="margin:0 0 8px">Tracked fields across systems: ${chipList(fp.fields, 'acc')}</p>
            <table>
              <tr><th>System</th><th>Classification</th><th>Datasets</th><th>Categories</th><th>Owner</th></tr>
              ${fp.connectedAssets
                .map(
                  (a) => `
                  <tr>
                    <td><b>${esc(a.name)}</b><br><span class="mute">${esc(a.type)}</span></td>
                    <td>${pill(a.classification === 'External' ? 'bad' : 'acc', a.classification)}</td>
                    <td class="mute">${esc((a.datasets || []).join(', '))}</td>
                    <td>${chipList(a.dataCategories)}</td>
                    <td class="mute">${esc(a.owner)}</td>
                  </tr>
                `
                )
                .join('')}
            </table>
          </div>`
        : ''
    }

    ${
      activeSection === 'all' || activeSection === 'vendors'
        ? `<div class="card" style="margin-bottom:12px;overflow-x:auto">
            <h3>Third-Party Vendors Receiving Data (${fp.thirdPartyVendors.length})</h3>
            <table>
              <tr><th>Vendor</th><th>Data Shared</th><th>Purposes</th><th>Connector</th><th>Score</th></tr>
              ${fp.thirdPartyVendors
                .map(
                  (v) => `
                  <tr>
                    <td><b>${esc(v.name)}</b></td>
                    <td>${chipList(v.dataShared)}</td>
                    <td class="mute">${esc((v.purposeIds || []).map(actName).join(', '))}</td>
                    <td>${v.connected ? pill('ok', 'API Connected') : pill('warn', 'Manual')}</td>
                    <td>${v.assessment?.score ?? 0}/100</td>
                  </tr>
                `
                )
                .join('')}
            </table>
          </div>`
        : ''
    }

    ${
      activeSection === 'all' || activeSection === 'consents'
        ? `<div class="card" style="margin-bottom:12px;overflow-x:auto">
            <h3>Purpose-Level Consent & Processing Authorization</h3>
            <table>
              <tr><th>Processing Activity</th><th>Legal Basis</th><th>Status</th><th>Channel</th><th>Action</th></tr>
              ${fp.processingActivities
                .map((pa) => {
                  const rec = fp.consents.find((x) => x.purposeId === pa.id);
                  const status =
                    pa.legalBasis !== 'consent'
                      ? `Permitted (${pa.legalBasis})`
                      : rec?.status === 'granted'
                        ? 'GRANTED'
                        : rec?.status === 'withdrawn'
                          ? 'DENIED / WITHDRAWN'
                          : 'NOT GRANTED';
                  const cls =
                    pa.legalBasis !== 'consent' ? 'acc' : rec?.status === 'granted' ? 'ok' : 'bad';
                  return `
                    <tr>
                      <td><b>${esc(pa.name)}</b><br><span class="mute">${esc(pa.purpose)}</span></td>
                      <td>${esc(formatBasis(pa.legalBasis))}</td>
                      <td>${pill(cls, status)}</td>
                      <td class="mute">${esc(rec?.channel || 'System / Contract')}</td>
                      <td style="text-align:right">
                        ${
                          pa.legalBasis === 'consent'
                            ? rec?.status === 'granted'
                              ? `<button class="sm" data-c360-withdraw="${esc(c.id)}|${esc(pa.id)}">Deny / Withdraw</button>`
                              : `<button class="sm pri" data-c360-grant="${esc(c.id)}|${esc(pa.id)}">Allow</button>`
                            : '<span class="mute">Mandatory</span>'
                        }
                      </td>
                    </tr>
                  `;
                })
                .join('')}
            </table>
          </div>`
        : ''
    }

    ${
      activeSection === 'all' || activeSection === 'transfers'
        ? `<div class="card" style="margin-bottom:12px;overflow-x:auto">
            <h3>Actual Data Transfer Events (<code>data_transfer_events</code>)</h3>
            ${
              fp.events.length
                ? `<table>
                    <tr><th>When</th><th>Route</th><th>Purpose</th><th>Fields</th><th>Decision</th><th>Ref / Reason</th></tr>
                    ${fp.events
                      .map(
                        (ev) => `
                        <tr>
                          <td class="mute">${ago(ev.timestamp)}</td>
                          <td><b>${esc(assetName(ev.sourceSystemId))} → ${esc(assetName(ev.destinationSystemId))}</b></td>
                          <td>${esc(ev.purpose)}</td>
                          <td>${chipList(ev.dataFields)}</td>
                          <td>${pill(ev.decision === 'PERMITTED' ? 'ok' : 'bad', ev.decision)}</td>
                          <td class="mute"><code>${esc(ev.referenceId)}</code> · ${esc(ev.reason)}</td>
                        </tr>
                      `
                      )
                      .join('')}
                  </table>`
                : '<div class="empty">No transfer events logged for this customer yet.</div>'
            }
          </div>`
        : ''
    }

    ${
      activeSection === 'all' || activeSection === 'dsr'
        ? `<div class="card" style="overflow-x:auto">
            <h3>Privacy Requests & Per-System Verification (${fp.requests.length})</h3>
            ${
              fp.requests.length
                ? fp.requests
                    .map(
                      (r) => `
                    <div style="border-top:1px solid var(--line);padding:10px 0">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                        <b>${esc(r.id)} · ${esc(r.type.toUpperCase())}</b>
                        ${pill(r.status === 'completed' ? 'ok' : 'acc', r.status.replace('_', ' '))}
                      </div>
                      <p class="mute" style="margin:4px 0 8px">${esc(r.note)}</p>
                      ${
                        r.systemResults?.length
                          ? `<table>
                              <tr><th>System</th><th>Action</th><th>Result</th></tr>
                              ${r.systemResults
                                .map(
                                  (sr) => `
                                  <tr>
                                    <td><b>${esc(sr.systemName)}</b></td>
                                    <td class="mute">${esc(sr.action)}</td>
                                    <td>${pill(sr.status === 'Completed' || sr.status === 'De-identified' ? 'ok' : sr.status === 'Retained' ? 'acc' : 'warn', sr.status)}</td>
                                  </tr>
                                `
                                )
                                .join('')}
                            </table>`
                          : ''
                      }
                    </div>
                  `
                    )
                    .join('')
                : '<div class="empty">No privacy requests for this customer.</div>'
            }
          </div>`
        : ''
    }
  `;
}

export function bindCustomer360Handlers(rerender) {
  document.getElementById('c360-go')?.addEventListener('click', () => {
    currentSearch = document.getElementById('c360-search').value || 'CUST-1001';
    rerender();
  });
  document.getElementById('c360-pick')?.addEventListener('change', (e) => {
    currentSearch = e.target.value;
    rerender();
  });
  document.getElementById('c360-search')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      currentSearch = e.target.value || 'CUST-1001';
      rerender();
    }
  });

  document.getElementById('c360-run-dsr')?.addEventListener('click', async (e) => {
    try {
      const res = await executeFinTrustDsrOrchestration(e.currentTarget.dataset.cid);
      showToast(`DSR ${res.request.id} orchestrated across ${res.systemResults.length} systems`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('view').onclick = async (e) => {
    const tab = e.target.closest('[data-c360-tab]');
    if (tab) {
      activeSection = tab.dataset.c360Tab;
      rerender();
      return;
    }
    const wd = e.target.closest('[data-c360-withdraw]');
    if (wd) {
      const [cid, pid] = wd.dataset.c360Withdraw.split('|');
      try {
        await withdrawConsent(cid, pid);
        showToast('Consent withdrawn & downstream workflow triggered');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
      return;
    }
    const gr = e.target.closest('[data-c360-grant]');
    if (gr) {
      const [cid, pid] = gr.dataset.c360Grant.split('|');
      try {
        await grantConsent(cid, pid, 'Customer 360');
        showToast('Consent allowed');
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    }
  };
}
