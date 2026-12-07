/**
 * JourneySimulatorPage: Interactive FinTrust Digital Lending End-to-End Data Workflow Demo.
 * Demonstrates:
 *  1. Customer registration & purpose-separated preferences
 *  2. Pre-Transfer Privacy Policy Gate (KYC, Credit Bureau, Bank Verification, Payment)
 *  3. Purpose-level separation: Transactional OTP (PERMITTED) vs Marketing SMS (BLOCKED)
 *  4. Lineage-driven DSR Erasure orchestration with per-system verification statuses
 */

import { esc, pill, ago, showToast } from '../components/ui.js';
import {
  registerFinTrustApplicant,
  executeGatedTransfer,
  executeFinTrustDsrOrchestration,
  listTransferEvents,
  getCustomer360Footprint,
} from '../services/transferService.js';
import { listCustomers, grantConsent, withdrawConsent } from '../services/consentService.js';

let selectedCustomerId = 'CUST-1001';
let lastActionBanner = null;

export async function renderJourneySimulatorPage() {
  const [customers, fp, events] = await Promise.all([
    listCustomers(),
    getCustomer360Footprint(selectedCustomerId),
    listTransferEvents({ customerId: selectedCustomerId }),
  ]);

  const cust = fp?.customer || customers[0] || null;
  const mktConsent = fp?.consents?.find((c) => c.purposeId === 'pa_marketing')?.status || 'withdrawn';
  const creditConsent = fp?.consents?.find((c) => c.purposeId === 'pa_credit')?.status || 'granted';
  const analyticsConsent = fp?.consents?.find((c) => c.purposeId === 'pa_analytics')?.status || 'granted';

  const assetLabel = (id) => fp?.connectedAssets?.find((a) => a.id === id)?.name || id;

  return `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap">
      <div>
        <h2>FinTrust Digital Lending · End-to-End Data Workflow <span class="pill acc">Interactive Demo</span></h2>
        <p class="sub">Simulate the full FinTrust Personal Loan privacy workflow: registration, purpose-separated consent gates, vendor API calls, lineage updates, and DSR erasure orchestration.</p>
      </div>
      <div class="form" style="margin:0">
        <label class="mute" for="sim-cust">Active Applicant:</label>
        <select id="sim-cust">
          ${
            customers.length
              ? customers
                  .map(
                    (c) =>
                      `<option value="${esc(c.id)}"${cust && c.id === cust.id ? ' selected' : ''}>${esc(c.name)} (${esc(c.id)})</option>`
                  )
                  .join('')
              : '<option value="">No customers yet</option>'
          }
        </select>
        <button onclick="location.hash='customer360'">Open Customer 360°</button>
      </div>
    </div>

    ${
      lastActionBanner
        ? `<div class="card" style="margin-bottom:12px;border-color:var(--${lastActionBanner.ok ? 'ok' : 'bad'});background:var(--${lastActionBanner.ok ? 'ok' : 'bad'}-bg)">
            <b>${esc(lastActionBanner.title)}</b> — ${esc(lastActionBanner.detail)}
          </div>`
        : ''
    }

    <div class="grid g2" style="margin-bottom:12px">
      <div class="card">
        <h3>Step 1 · Register Loan Applicant & Capture Preferences</h3>
        <div class="form">
          <input id="sim-name" placeholder="Full Name" value="Priya Sharma" style="min-width:150px">
          <input id="sim-email" placeholder="Email" value="priya.sharma@fintrust.in" style="min-width:180px">
          <input id="sim-phone" placeholder="Mobile" value="9876501234" style="width:130px">
        </div>
        <div class="form" style="margin-bottom:8px">
          <label style="font-size:12.5px"><input type="checkbox" id="sim-pref-credit" checked> Credit Assessment (Consent)</label>
          <label style="font-size:12.5px"><input type="checkbox" id="sim-pref-mkt"> Marketing SMS (Unchecked = Denied)</label>
          <label style="font-size:12.5px"><input type="checkbox" id="sim-pref-ana" checked> Analytics (Consent)</label>
        </div>
        <button class="pri" id="sim-register-btn">Register Applicant & Save Preferences</button>
      </div>

      <div class="card">
        <h3>Step 2 · Current Purpose Preferences ${cust ? `for ${esc(cust.name)}` : ''}</h3>
        ${
          cust
            ? `<div class="rw"><span style="flex:1">KYC & AML Verification (Legal Obligation)</span>${pill('acc', 'Mandatory / Active')}</div>
               <div class="rw"><span style="flex:1">Transactional OTP & Loan Alerts (Contract)</span>${pill('acc', 'Mandatory / Active')}</div>
               <div class="rw">
                 <span style="flex:1">Credit Bureau Assessment (Consent)</span>
                 ${pill(creditConsent === 'granted' ? 'ok' : 'bad', creditConsent)}
                 <button class="sm" data-sim-toggle="pa_credit|${esc(creditConsent)}">${creditConsent === 'granted' ? 'Withdraw' : 'Grant'}</button>
               </div>
               <div class="rw">
                 <span style="flex:1">Marketing Communications (Consent)</span>
                 ${pill(mktConsent === 'granted' ? 'ok' : 'bad', mktConsent === 'granted' ? 'granted' : 'DENIED')}
                 <button class="sm" data-sim-toggle="pa_marketing|${esc(mktConsent)}">${mktConsent === 'granted' ? 'Deny / Withdraw' : 'Allow'}</button>
               </div>
               <div class="rw">
                 <span style="flex:1">Product & Funnel Analytics (Consent)</span>
                 ${pill(analyticsConsent === 'granted' ? 'ok' : 'bad', analyticsConsent)}
                 <button class="sm" data-sim-toggle="pa_analytics|${esc(analyticsConsent)}">${analyticsConsent === 'granted' ? 'Withdraw' : 'Grant'}</button>
               </div>`
            : '<div class="empty">No applicant selected. Register an applicant in Step 1, import customers, or enable Mock Data.</div>'
        }
      </div>
    </div>

    <div class="card" style="margin-bottom:12px">
      <h3>Step 3–6 · Execute Pre-Transfer Privacy Policy Gates (Before Data Leaves System)</h3>
      <p class="mute" style="margin:0 0 10px">Each connector calls the Privacy Policy Engine <b>before</b> sending data. Notice how denying Marketing blocks Marketing SMS while still permitting Transactional OTPs!</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="pri" data-sim-tx="kyc"${!cust ? ' disabled' : ''}>3. POST /api/kyc/verify (KYC Provider)</button>
        <button class="pri" data-sim-tx="credit"${!cust ? ' disabled' : ''}>4. POST /api/credit/check (Credit Bureau)</button>
        <button data-sim-tx="otp"${!cust ? ' disabled' : ''}>5a. Send Transactional OTP (SMS Gateway)</button>
        <button data-sim-tx="marketing" style="border-color:var(--bad)"${!cust ? ' disabled' : ''}>5b. Send Marketing SMS (SMS Gateway)</button>
        <button data-sim-tx="bank"${!cust ? ' disabled' : ''}>6a. Verify Bank Account (IFSC Check)</button>
        <button data-sim-tx="analytics"${!cust ? ' disabled' : ''}>6b. Track Funnel Event (Analytics)</button>
        <button data-sim-tx="payment"${!cust ? ' disabled' : ''}>6c. Setup EMI Mandate (Payment Gateway)</button>
      </div>
    </div>

    <div class="grid g2">
      <div class="card" style="overflow-x:auto">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
          <h3 style="margin:0">Live Transfer Events ${cust ? `for ${esc(cust.name)} (${events.length})` : '(0)'}</h3>
          <button class="sm" onclick="location.hash='lineage'">Inspect in Lineage</button>
        </div>
        ${
          events.length
            ? `<table>
                <tr><th>System</th><th>Purpose</th><th>Decision</th><th>Ref</th><th>When</th></tr>
                ${events
                  .slice(0, 10)
                  .map(
                    (ev) => `
                    <tr>
                      <td><b>${esc(assetLabel(ev.destinationSystemId))}</b></td>
                      <td class="mute">${esc(ev.purpose)}</td>
                      <td>${pill(ev.decision === 'PERMITTED' ? 'ok' : 'bad', ev.decision)}</td>
                      <td><code>${esc(ev.referenceId)}</code></td>
                      <td class="mute">${ago(ev.timestamp)}</td>
                    </tr>
                  `
                  )
                  .join('')}
              </table>`
            : '<div class="empty">No transfer events yet. Trigger any connector button above.</div>'
        }
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
          <h3 style="margin:0">Step 7 · Lineage-Driven DSR Erasure Orchestration</h3>
          <button class="sm pri" id="sim-dsr-btn">Run Erasure DSR</button>
        </div>
        <p class="mute" style="margin:0 0 8px">Traverses connected systems and separates completed deletions, de-identification, statutory retention, and pending vendor confirmations.</p>
        ${
          fp?.requests?.find((r) => r.systemResults?.length)
            ? (() => {
                const dsr = fp.requests.find((r) => r.systemResults?.length);
                return `
                  <div class="rw"><b>${esc(dsr.id)}</b> ${pill('acc', dsr.status.replace('_', ' '))}</div>
                  <table>
                    <tr><th>System</th><th>Action</th><th>Verification</th></tr>
                    ${dsr.systemResults
                      .map(
                        (sr) => `
                        <tr>
                          <td>${esc(sr.systemName)}</td>
                          <td class="mute">${esc(sr.action)}</td>
                          <td>${pill(sr.status === 'Completed' || sr.status === 'De-identified' ? 'ok' : sr.status === 'Retained' ? 'acc' : 'warn', sr.status)}</td>
                        </tr>
                      `
                      )
                      .join('')}
                  </table>
                `;
              })()
            : '<div class="empty">Click <b>Run Erasure DSR</b> to traverse lineage and generate per-system verification statuses.</div>'
        }
      </div>
    </div>
  `;
}

export function bindJourneySimulatorHandlers(rerender) {
  document.getElementById('sim-cust')?.addEventListener('change', (e) => {
    selectedCustomerId = e.target.value;
    lastActionBanner = null;
    rerender();
  });

  document.getElementById('sim-register-btn')?.addEventListener('click', async () => {
    try {
      const cust = await registerFinTrustApplicant({
        name: document.getElementById('sim-name').value,
        email: document.getElementById('sim-email').value,
        phone: document.getElementById('sim-phone').value,
        preferences: {
          pa_credit: document.getElementById('sim-pref-credit').checked,
          pa_marketing: document.getElementById('sim-pref-mkt').checked,
          pa_analytics: document.getElementById('sim-pref-ana').checked,
        },
      });
      selectedCustomerId = cust.id;
      lastActionBanner = {
        ok: true,
        title: `Registered ${cust.name} (${cust.id})`,
        detail: `Application ${cust.applicationId} created with purpose-level preferences.`,
      };
      showToast(`Registered ${cust.name}`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('sim-dsr-btn')?.addEventListener('click', async () => {
    try {
      const res = await executeFinTrustDsrOrchestration(selectedCustomerId);
      lastActionBanner = {
        ok: true,
        title: `DSR ${res.request.id} Orchestrated`,
        detail: `Traversed ${res.systemResults.length} systems with granular retention & vendor verification statuses.`,
      };
      showToast(`DSR ${res.request.id} executed`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  const TX_PRESETS = {
    kyc: {
      sourceSystemId: 'asset_web_app',
      destinationSystemId: 'asset_kyc_provider',
      processingActivityId: 'pa_kyc',
      dataFields: 'full_name, PAN, Aadhaar, date_of_birth, address',
      purposeLabel: 'KYC Verification',
      transferMethod: 'Mutual TLS REST API',
    },
    credit: {
      sourceSystemId: 'asset_credit_sys',
      destinationSystemId: 'asset_credit_bureau',
      processingActivityId: 'pa_credit',
      dataFields: 'full_name, PAN, date_of_birth, income',
      purposeLabel: 'Creditworthiness Assessment',
      transferMethod: 'Mutual TLS REST API',
    },
    otp: {
      sourceSystemId: 'asset_los',
      destinationSystemId: 'asset_sms_provider',
      processingActivityId: 'pa_transactional_sms',
      dataFields: 'customer_id, phone',
      purposeLabel: 'Transactional OTP Verification',
      transferMethod: 'HTTPS REST API',
    },
    marketing: {
      sourceSystemId: 'asset_crm',
      destinationSystemId: 'asset_sms_provider',
      processingActivityId: 'pa_marketing',
      dataFields: 'customer_id, full_name, phone',
      purposeLabel: 'Marketing Promotional SMS',
      transferMethod: 'HTTPS Webhook / SMS Gateway API',
    },
    bank: {
      sourceSystemId: 'asset_los',
      destinationSystemId: 'asset_bank_verify',
      processingActivityId: 'pa_bank_verify',
      dataFields: 'customer_id, full_name, account_no, ifsc',
      purposeLabel: 'Bank Account Verification',
      transferMethod: 'HTTPS REST API',
    },
    analytics: {
      sourceSystemId: 'asset_web_app',
      destinationSystemId: 'asset_analytics',
      processingActivityId: 'pa_analytics',
      dataFields: 'customer_id, application_id, funnel_step',
      purposeLabel: 'Loan Funnel Analytics',
      transferMethod: 'Async Event Stream',
    },
    payment: {
      sourceSystemId: 'asset_core_banking',
      destinationSystemId: 'asset_payment_gw',
      processingActivityId: 'pa_payment',
      dataFields: 'customer_id, account_no, payment_token',
      purposeLabel: 'EMI Mandate Setup',
      transferMethod: 'PCI-DSS Tokenized REST API',
    },
  };

  document.getElementById('view').onclick = async (e) => {
    const txBtn = e.target.closest('[data-sim-tx]');
    if (txBtn) {
      const preset = TX_PRESETS[txBtn.dataset.simTx];
      try {
        const res = await executeGatedTransfer({
          customerId: selectedCustomerId,
          ...preset,
        });
        const ok = res.event.decision === 'PERMITTED';
        lastActionBanner = {
          ok,
          title: `${res.destinationName}: ${res.event.decision} (${res.event.referenceId})`,
          detail: res.event.reason,
        };
        showToast(`${res.destinationName}: ${res.event.decision}`);
        rerender();
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    const togBtn = e.target.closest('[data-sim-toggle]');
    if (togBtn) {
      const [pid, curr] = togBtn.dataset.simToggle.split('|');
      try {
        if (curr === 'granted') {
          await withdrawConsent(selectedCustomerId, pid);
          showToast('Consent withdrawn / denied');
        } else {
          await grantConsent(selectedCustomerId, pid, 'Workflow Simulator');
          showToast('Consent granted');
        }
        rerender();
      } catch (err) {
        showToast(err.message);
      }
    }
  };
}
