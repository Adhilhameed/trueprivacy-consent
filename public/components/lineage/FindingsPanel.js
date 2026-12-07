/**
 * FindingsPanel component displaying compliance gaps and interactive path highlighting.
 */

import { esc, pill } from '../ui.js';

export function renderFindingsPanel({ graphData }) {
  const { findings, customer } = graphData;
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
      <h3 style="margin:0">Governance Findings (${findings.length})</h3>
      ${customer ? pill('acc', customer.name) : ''}
    </div>
    <p class="mute" style="margin:0 0 8px">
      Click any finding to highlight its path on the lineage graph, or click any node/edge to inspect.
    </p>
    ${
      findings.length
        ? findings
            .map(
              (f) => `
              <button type="button" class="lgi" data-lgfinding="${esc(f.id)}">
                <span class="lgd" style="background:var(--${f.level === 'danger' ? 'bad' : f.level === 'warn' ? 'warn' : 'accent'})"></span>
                <b style="font-weight:500">${esc(f.title)}</b>
                <span class="mute" style="display:block;margin-left:15px">${esc(f.category)} · ${esc(f.detail)}</span>
              </button>
            `
            )
            .join('')
        : '<div class="empty">No findings. All flows are verified and covered.</div>'
    }
  `;
}
