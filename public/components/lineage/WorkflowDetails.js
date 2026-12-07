/**
 * WorkflowDetails summary panel showing recent automated/simulated governance runs.
 */

import { esc, pill, ago } from '../ui.js';

export function renderWorkflowDetails({ workflows, executions }) {
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
      <h3 style="margin:0">Workflow Automation</h3>
      ${pill('acc', `${workflows.filter((w) => w.enabled).length} active`)}
    </div>
    <p class="mute" style="margin:0 0 8px">Triggers fire automatically on simulated consent withdrawal, discovery sync, and retention expiry.</p>
    ${
      executions.length
        ? executions
            .slice(0, 5)
            .map(
              (ex) => `
              <div class="rw" style="display:block;font-size:12px">
                <div style="display:flex;justify-content:space-between;gap:6px">
                  <b>${esc(ex.workflowName)}</b>
                  ${pill(ex.result.includes('Completed') ? 'ok' : ex.result.includes('Blocked') ? 'warn' : 'bad', ex.result)}
                </div>
                <div class="mute">${esc(ex.trigger)} · ${ago(ex.executedAt)}</div>
              </div>
            `
            )
            .join('')
        : '<div class="empty" style="padding:10px 0">No workflow executions yet.</div>'
    }
    <div style="margin-top:10px">
      <button class="sm pri" onclick="location.hash='workflows'">Open Workflow Builder</button>
    </div>
  `;
}
