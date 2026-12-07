/**
 * IntegrationsPage: 10 Connected Integrations, Automated Pipeline Sync & Pre-Transfer Gate Testing.
 */

import { esc, pill, ago, chipList, showToast } from '../components/ui.js';
import { listIntegrations } from '../services/governanceService.js';
import { getDiscoveryStatus } from '../services/inventoryService.js';
import { runAutomatedGovernancePipeline } from '../services/classificationService.js';
import { executeGatedTransfer } from '../services/transferService.js';
import { listCustomers } from '../services/consentService.js';

let lastGateResult = null;
let lastPipelineStats = null;

export async function renderIntegrationsPage() {
  const [integrations, discovery, customers] = await Promise.all([
    listIntegrations(),
    getDiscoveryStatus(),
    listCustomers(),
  ]);

  return `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap">
      <div>
        <h2>Integrations <span class="pill acc">${integrations.length} Configured</span></h2>
        <p class="sub">Connect your systems to automate Data Inventory → Data Classification → RoPA → Data Map / Lineage and enforce Pre-Transfer Consent Gates.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="acc" id="int-pipeline-btn">Sync &amp; Run Automated Lineage Pipeline</button>
        <button onclick="location.hash='datamap'">Open Data Map</button>
      </div>
    </div>

    ${
      lastPipelineStats
        ? `<div class="card" style="margin-bottom:12px;border-color:#6d28d9;background:#f5f3ff">
            <b>Automated Pipeline Completed:</b>
            ${lastPipelineStats.fieldsClassified} fields classified ·
            ${lastPipelineStats.ropaCreated} RoPA drafts created ·
            ${lastPipelineStats.suggestedCreated} suggested lineage flows generated.
            <button class="sm acc" style="margin-left:8px" onclick="location.hash='datamap'">View in Data Map &rsaquo;</button>
          </div>`
        : ''
    }

    <div class="card" style="margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <span><b>Last Discovery Sync:</b> ${esc(ago(discovery.lastSyncAt))}</span>
        ${pill(integrations.length === 10 ? 'ok' : 'acc', `${integrations.length} Integration Connectors`)}
      </div>
      <div class="form" style="margin-top:10px;margin-bottom:0">
        <label class="mute" for="int-cust">Test Connector Policy Gate for:</label>
        <select id="int-cust">
          ${
            customers.length
              ? customers.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.id)})</option>`).join('')
              : '<option value="">No customers (Import or Enable Mock Data)</option>'
          }
        </select>
        <button class="sm pri" data-int-gate="kyc"${!customers.length ? ' disabled' : ''}>Test KYC API</button>
        <button class="sm pri" data-int-gate="credit"${!customers.length ? ' disabled' : ''}>Test Credit Bureau</button>
        <button class="sm" data-int-gate="otp"${!customers.length ? ' disabled' : ''}>Test OTP SMS</button>
        <button class="sm" data-int-gate="mkt" style="border-color:var(--bad)"${!customers.length ? ' disabled' : ''}>Test Marketing SMS</button>
      </div>
      ${
        lastGateResult
          ? `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:var(--${lastGateResult.event.decision === 'PERMITTED' ? 'ok' : 'bad'}-bg)">
              <b>${esc(lastGateResult.destinationName)} → ${esc(lastGateResult.event.decision)}</b> (${esc(lastGateResult.event.referenceId)}): ${esc(lastGateResult.event.reason)}
            </div>`
          : ''
      }
    </div>

    <div class="sys-grid">
      ${
        integrations.length
          ? integrations
              .map(
                (i, idx) => `
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:start;gap:8px">
              <div>
                <div class="mute" style="font-size:11px">Integration #${idx + 1} · ${esc(i.category)}</div>
                <h3 style="margin:2px 0 0">${esc(i.name)}</h3>
              </div>
              ${pill(i.status.includes('Manual') ? 'warn' : 'ok', i.status)}
            </div>
            <div style="font-family:ui-monospace,monospace;font-size:11.5px;background:var(--chip);padding:5px 8px;border-radius:6px;margin:8px 0;overflow:auto">${esc(i.endpoint)}</div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px">
              ${(i.capabilities || []).map((c) => `<span class="cap-chip">${esc(c)}</span>`).join('')}
            </div>
            <div class="mute">Last sync: ${esc(ago(i.lastSyncAt))}</div>
          </div>
        `
              )
              .join('')
          : '<div class="card"><div class="empty">No integrations loaded. Import data in <a href="#import">Import &amp; Mock Mode</a> or enable Mock Data.</div></div>'
      }
    </div>
  `;
}

export function bindIntegrationsHandlers(rerender) {
  document.getElementById('int-pipeline-btn')?.addEventListener('click', async () => {
    try {
      lastPipelineStats = await runAutomatedGovernancePipeline();
      showToast(`Pipeline complete: ${lastPipelineStats.fieldsClassified} fields classified, ${lastPipelineStats.suggestedCreated} suggested flows`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  const GATE_PRESETS = {
    kyc: { sourceSystemId: 'asset_web_app', destinationSystemId: 'asset_kyc_provider', processingActivityId: 'pa_kyc', purposeLabel: 'KYC Verification' },
    credit: { sourceSystemId: 'asset_credit_sys', destinationSystemId: 'asset_credit_bureau', processingActivityId: 'pa_credit', purposeLabel: 'Credit Bureau Enquiry' },
    otp: { sourceSystemId: 'asset_los', destinationSystemId: 'asset_sms_provider', processingActivityId: 'pa_transactional_sms', purposeLabel: 'Transactional OTP SMS' },
    mkt: { sourceSystemId: 'asset_crm', destinationSystemId: 'asset_sms_provider', processingActivityId: 'pa_marketing', purposeLabel: 'Marketing Promotional SMS' },
  };

  document.getElementById('view').onclick = async (e) => {
    const btn = e.target.closest('[data-int-gate]');
    if (!btn) return;
    const cid = document.getElementById('int-cust')?.value;
    if (!cid) return;
    try {
      lastGateResult = await executeGatedTransfer({ customerId: cid, ...GATE_PRESETS[btn.dataset.intGate] });
      showToast(`${lastGateResult.destinationName}: ${lastGateResult.event.decision}`);
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  };
}
