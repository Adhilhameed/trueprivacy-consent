/**
 * FlowDetails side panel component showing all 12 relationship attributes & inline verification/editing.
 */

import { esc, pill, kvRow, chipList, formatBasis, verificationBadge, riskBadge } from '../ui.js';
import { RELATIONSHIP_SOURCES, VERIFICATION_STATUSES } from '../../services/lineageService.js';
import { LEGAL_BASES } from '../../services/ropaService.js';

export function renderFlowDetails({ flow, activities }) {
  if (!flow) return '';

  return `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;margin-bottom:6px">
      <h3 style="margin:0">${esc(flow.sourceName)} → ${esc(flow.destinationName)}</h3>
      ${pill('warn', 'Simulated Demo Flow')}
    </div>
    <p class="mute" style="margin:0 0 8px">${esc(flow.notes || 'Simulated relationship configuration.')}</p>

    ${kvRow('Source system', esc(flow.sourceName))}
    ${kvRow('Destination system', esc(flow.destinationName))}
    ${flow.sourceDataset || flow.destinationDataset ? kvRow('Dataset lineage', `${esc(flow.sourceDataset || '-')} → ${esc(flow.destinationDataset || '-')}`) : ''}
    ${kvRow('Processing activity', esc(flow.activityName || 'Unassigned'))}
    ${kvRow('Purpose', flow.purpose ? esc(flow.purpose) : pill('bad', 'No approved purpose'))}
    ${kvRow('Legal basis', esc(formatBasis(flow.legalBasis)))}
    ${kvRow('Transfer method', esc(flow.transferMethod))}
    ${kvRow('Classification', pill(flow.classification === 'External' ? 'bad' : 'acc', flow.classification))}
    ${kvRow('Consent requirement', flow.consentRequired ? pill(flow.consentCovered ? 'ok' : 'bad', flow.consentCovered ? 'Required (Active)' : 'Required (Missing)') : 'Not required')}
    ${kvRow('Relationship source', pill('', flow.relationshipSource))}
    ${kvRow('Verification status', verificationBadge(flow.verificationStatus))}
    ${kvRow('Risk level', riskBadge(flow.riskLevel))}

    <div class="lgk" style="display:block">
      <span class="mute">Data categories</span>
      <div style="margin-top:4px">${chipList(flow.dataCategories)}</div>
    </div>
    <div class="lgk" style="display:block">
      <span class="mute">Data fields</span>
      <div style="margin-top:4px">${chipList(flow.dataFields, 'acc')}</div>
    </div>
    ${
      flow.fieldMappings?.length
        ? `<div class="lgk" style="display:block">
            <span class="mute">Field-level mappings</span>
            <div style="margin-top:4px">
              ${flow.fieldMappings
                .map((m) => `<div style="font-size:12px"><code>${esc(m.sourceField)}</code> → <code>${esc(m.destinationField)}</code> <span class="mute">(${esc(m.category)})</span></div>`)
                .join('')}
            </div>
          </div>`
        : ''
    }

    <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--line)">
      <b style="font-size:12.5px;display:block;margin-bottom:6px">Update Relationship</b>
      <div class="form" style="gap:6px">
        <select id="flow-edit-activity" style="width:100%" aria-label="Processing activity">
          <option value="">-- Select RoPA Activity --</option>
          ${activities
            .map(
              (a) =>
                `<option value="${esc(a.id)}"${a.id === flow.processingActivityId ? ' selected' : ''}>${esc(
                  a.name
                )}</option>`
            )
            .join('')}
        </select>
        <select id="flow-edit-basis" style="flex:1" aria-label="Legal basis">
          ${LEGAL_BASES.map(
            (b) =>
              `<option value="${esc(b.id)}"${b.id === flow.legalBasis ? ' selected' : ''}>${esc(b.name)}</option>`
          ).join('')}
        </select>
        <select id="flow-edit-verify" style="flex:1" aria-label="Verification status">
          ${VERIFICATION_STATUSES.map(
            (v) => `<option value="${esc(v)}"${v === flow.verificationStatus ? ' selected' : ''}>${esc(v)}</option>`
          ).join('')}
        </select>
        <select id="flow-edit-source" style="width:100%" aria-label="Relationship source">
          ${RELATIONSHIP_SOURCES.map(
            (s) => `<option value="${esc(s)}"${s === flow.relationshipSource ? ' selected' : ''}>${esc(s)}</option>`
          ).join('')}
        </select>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
        <button class="sm pri" data-lgsaveflow="${esc(flow.id)}">Save Changes</button>
        <button class="sm" data-lgdeleteflow="${esc(flow.id)}">Delete Flow</button>
        <button class="sm" data-lgclear="1">Back to Findings</button>
      </div>
    </div>
  `;
}
