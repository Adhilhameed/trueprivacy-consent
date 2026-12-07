/**
 * AssetDetails side panel component for selected graph nodes (Collection, Activity, System, Vendor).
 */

import { esc, pill, kvRow, chipList, formatBasis, riskBadge } from '../ui.js';
import { computeNodeTrace } from '../../services/lineageService.js';

export function renderAssetDetails({ node, graphData, traceDirection }) {
  if (!node) return '';
  const nodeEdges = graphData.edges.filter((e) => e.kind !== 'governance_link');
  const trace = computeNodeTrace(nodeEdges, node.id);
  const nameOf = (id) => graphData.nodes.find((n) => n.id === id)?.label || id;

  const incoming = [...new Set(nodeEdges.filter((e) => e.to === node.id).map((e) => nameOf(e.from)))];
  const outgoing = [...new Set(nodeEdges.filter((e) => e.from === node.id).map((e) => nameOf(e.to)))];

  const typeBadge =
    node.nodeType === 'collection'
      ? pill('ok', 'Collection Source')
      : node.nodeType === 'activity'
        ? pill('acc', 'Processing Activity')
        : node.nodeType === 'vendor'
          ? pill('warn', 'External Vendor')
          : pill('', 'Internal System');

  let bodyHtml = '';

  if (node.nodeType === 'activity' && node.activity) {
    const pa = node.activity;
    bodyHtml = `
      ${kvRow('Status', pill(pa.status === 'Approved' ? 'ok' : 'warn', pa.status))}
      ${kvRow('Legal basis', esc(formatBasis(pa.legalBasis)))}
      ${kvRow('Consent required', pa.consentRequired ? pill('acc', 'Yes') : 'No')}
      ${kvRow('Owner', esc(pa.owner))}
      ${kvRow('Source', esc(pa.source))}
      ${kvRow('Retention default', `${pa.retentionDays} days`)}
      <div class="lgk" style="display:block">
        <span class="mute">Purpose</span>
        <div style="margin-top:3px;font-size:13px">${esc(pa.purpose)}</div>
      </div>
      <div class="lgk" style="display:block">
        <span class="mute">Data categories</span>
        <div style="margin-top:4px">${chipList(pa.dataCategories)}</div>
      </div>
    `;
  } else if (node.asset) {
    const a = node.asset;
    bodyHtml = `
      ${kvRow('Asset type', esc(a.type))}
      ${kvRow('Classification', pill(a.classification === 'External' ? 'bad' : 'acc', a.classification))}
      ${kvRow('Owner', esc(a.owner))}
      ${kvRow('Discovery status', pill(a.discoveryStatus.includes('Verified') || a.discoveryStatus.includes('Synced') ? 'ok' : 'warn', a.discoveryStatus))}
      ${kvRow('Records', (a.recordCount || 0).toLocaleString())}
      <div class="lgk" style="display:block">
        <span class="mute">Data categories</span>
        <div style="margin-top:4px">${chipList(a.dataCategories)}</div>
      </div>
      <div class="lgk" style="display:block">
        <span class="mute">Tracked fields</span>
        <div style="margin-top:4px">${chipList(a.fields, 'acc')}</div>
      </div>
    `;
    if (node.vendor) {
      const v = node.vendor;
      bodyHtml += `
        <p class="sec" style="font-size:13px;margin:10px 0 4px">Vendor Risk & Integration</p>
        ${kvRow('Risk rating', riskBadge(v.risk))}
        ${kvRow('Assessment score', `${v.assessment?.score ?? 0}/100 (${v.daysToExpiry < 0 ? 'Expired' : `${v.daysToExpiry}d left`})`)}
        ${kvRow('Connector', v.connected ? pill('ok', 'Connected (Simulated)') : pill('warn', 'Manual / Unconnected'))}
      `;
    }
  }

  const nodeFindings = graphData.findings.filter((f) => (f.nodeIds || []).includes(node.id));

  return `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;margin-bottom:6px">
      <h3 style="margin:0">${esc(node.label)}</h3>
      ${typeBadge}
    </div>
    ${bodyHtml}
    <p class="sec" style="font-size:13px;margin:12px 0 4px">Upstream & Downstream Tracing</p>
    <div class="form" style="margin-bottom:8px">
      <button class="sm ${traceDirection === 'both' ? 'pri' : ''}" data-lgtrace="both">Full Path</button>
      <button class="sm ${traceDirection === 'upstream' ? 'pri' : ''}" data-lgtrace="upstream">Upstream (${trace.upstream.length})</button>
      <button class="sm ${traceDirection === 'downstream' ? 'pri' : ''}" data-lgtrace="downstream">Downstream (${trace.downstream.length})</button>
    </div>
    ${kvRow('Direct upstream', esc(incoming.join(', ') || 'Entry point'))}
    ${kvRow('Direct downstream', esc(outgoing.join(', ') || 'Terminal recipient'))}
    ${kvRow('Full upstream trace', esc(trace.upstream.map(nameOf).join(' → ') || 'None'))}
    ${kvRow('Full downstream trace', esc(trace.downstream.map(nameOf).join(' → ') || 'None'))}
    ${
      node.retentionPolicies?.length
        ? `<p class="sec" style="font-size:13px;margin:12px 0 4px">Linked Retention Policies</p>
           ${node.retentionPolicies
             .map(
               (p) =>
                 `<div class="rw" style="font-size:12px"><span style="flex:1">${esc(p.name)}</span>${pill('', `${p.durationValue} ${p.durationUnit}`)}</div>`
             )
             .join('')}`
        : ''
    }
    ${
      nodeFindings.length
        ? `<p class="sec" style="font-size:13px;margin:12px 0 4px">Findings (${nodeFindings.length})</p>
           ${nodeFindings
             .map(
               (f) =>
                 `<button type="button" class="lgi" data-lgfinding="${esc(f.id)}">
                   <span class="lgd" style="background:var(--${f.level === 'danger' ? 'bad' : f.level === 'warn' ? 'warn' : 'accent'})"></span>
                   <b>${esc(f.title)}</b>
                   <span class="mute" style="display:block;margin-left:15px">${esc(f.detail)}</span>
                 </button>`
             )
             .join('')}`
        : ''
    }
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
      ${node.asset ? `<button class="sm" data-lgeditnode="${esc(node.id)}">Edit Asset</button>` : ''}
      <button class="sm" data-lgclear="1">Clear Selection</button>
    </div>
  `;
}
