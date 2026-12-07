/**
 * RetentionDetails summary panel embedded inside Data Lineage / Retention context.
 */

import { esc, pill } from '../ui.js';

export function renderRetentionDetails({ retentionOverview }) {
  if (!retentionOverview) return '<div class="empty">Loading retention data...</div>';
  const { summary, evaluations } = retentionOverview;
  const expired = evaluations.filter((e) => !e.deleted && e.isExpired);

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
      <h3 style="margin:0">Retention & Deletion Impact</h3>
      ${pill('warn', 'Simulated')}
    </div>
    <div class="rw"><span>Active policies</span><b>${retentionOverview.policies.length}</b></div>
    <div class="rw"><span>Expired records</span>${pill(summary.expiredCount ? 'warn' : 'ok', summary.expiredCount)}</div>
    <div class="rw"><span>Eligible for deletion</span>${pill('ok', summary.eligibleCount)}</div>
    <div class="rw"><span>Blocked by legal hold</span>${pill(summary.blockedByHoldCount ? 'bad' : '', summary.blockedByHoldCount)}</div>
    <div class="rw"><span>Retained by rule</span>${pill('acc', summary.retainedByRuleCount)}</div>
    ${
      expired.length
        ? `<p class="sec" style="font-size:12.5px;margin:10px 0 4px">Expired Scope</p>
           ${expired
             .slice(0, 4)
             .map(
               (e) =>
                 `<div class="rw" style="display:block;font-size:12px">
                   <div><b>${esc(e.customerName)}</b> · ${esc(e.assetName)}</div>
                   <div class="mute">Expired ${esc(e.expiryDate)} · ${esc(e.eligibility)}</div>
                 </div>`
             )
             .join('')}`
        : ''
    }
    <div style="margin-top:10px">
      <button class="sm pri" onclick="location.hash='retention'">Open Retention & Holds</button>
    </div>
  `;
}
