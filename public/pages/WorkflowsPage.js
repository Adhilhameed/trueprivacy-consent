/**
 * WorkflowsPage (Phase 8): Custom Workflow Builder, Triggers, Conditional Steps & Execution History.
 */

import { esc, pill, ago, showToast } from '../components/ui.js';
import {
  listWorkflows,
  listWorkflowExecutions,
  createWorkflow,
  toggleWorkflow,
  deleteWorkflow,
  runWorkflowManually,
  WORKFLOW_TRIGGERS,
  WORKFLOW_ACTIONS,
  WORKFLOW_CONDITIONS,
} from '../services/workflowService.js';

let builderSteps = [
  { action: 'Identify downstream systems', condition: 'always', label: 'Trace downstream banking systems' },
  { action: 'Simulate external API call', condition: 'if_external_vendor', label: 'Notify connected external vendors' },
  { action: 'Create deletion task', condition: 'if_no_legal_hold', label: 'Queue simulated deletion task' },
  { action: 'Update workflow status', condition: 'always', label: 'Record governance audit result' },
];

export async function renderWorkflowsPage() {
  const [workflows, executions] = await Promise.all([listWorkflows(), listWorkflowExecutions()]);

  return `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap">
      <div>
        <h2>Custom Workflows <span class="pill acc">Frontend Orchestration</span></h2>
        <p class="sub">Configure automated privacy workflows with triggers, conditional logic, and simulated execution against the local banking dataset.</p>
      </div>
    </div>

    <div class="card" style="margin-bottom:12px">
      <h3>Custom Workflow Builder</h3>
      <div class="form">
        <input id="wf-name" placeholder="Workflow name (e.g. Vendor Consent Escalation)" style="min-width:250px">
        <select id="wf-trigger" aria-label="Trigger">
          ${WORKFLOW_TRIGGERS.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}
        </select>
        <input id="wf-desc" placeholder="Description" style="flex:1;min-width:220px">
      </div>

      <p class="sec" style="font-size:13px;margin:8px 0 6px">Workflow Steps & Conditional Logic</p>
      <div id="wf-steps-list">
        ${builderSteps
          .map(
            (st, idx) => `
            <div class="form" style="margin-bottom:6px;background:var(--chip);padding:6px 8px;border-radius:8px">
              <span class="pill">${idx + 1}</span>
              <select data-step-action="${idx}" aria-label="Step action">
                ${WORKFLOW_ACTIONS.map((a) => `<option value="${esc(a)}"${a === st.action ? ' selected' : ''}>${esc(a)}</option>`).join('')}
              </select>
              <select data-step-cond="${idx}" aria-label="Step condition">
                ${WORKFLOW_CONDITIONS.map((c) => `<option value="${esc(c.id)}"${c.id === st.condition ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}
              </select>
              <input data-step-label="${idx}" value="${esc(st.label)}" placeholder="Step description" style="flex:1;min-width:180px">
              <button class="sm" data-step-del="${idx}">Remove</button>
            </div>
          `
          )
          .join('')}
      </div>
      <div style="display:flex;gap:8px;margin-top:8px">
        <button id="wf-add-step">+ Add Step</button>
        <button class="pri" id="wf-create-btn">Save Workflow</button>
      </div>
    </div>

    <div class="grid g2">
      <div class="card">
        <h3>Configured Workflows (${workflows.length})</h3>
        <div class="form" style="margin-bottom:8px">
          <label class="mute" for="wf-sim-scenario">Simulation Scenario:</label>
          <select id="wf-sim-scenario">
            <option value="standard">Standard (Connected Vendors, No Hold)</option>
            <option value="hold">Legal Hold Active (Blocks Deletion)</option>
            <option value="unconnected">Unconnected Vendor (Collections Agency API Failure)</option>
          </select>
        </div>
        ${workflows
          .map(
            (w) => `
            <div style="border-top:1px solid var(--line);padding:10px 0">
              <div style="display:flex;justify-content:space-between;align-items:start;gap:8px">
                <div>
                  <b>${esc(w.name)}</b>
                  <div class="mute">Trigger: ${esc(w.trigger)} · ${w.steps.length} steps</div>
                </div>
                ${pill(w.enabled ? 'ok' : '', w.enabled ? 'Enabled' : 'Disabled')}
              </div>
              <p class="mute" style="margin:4px 0 6px">${esc(w.description)}</p>
              <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px">
                ${w.steps.map((s, i) => `<span class="pill">${i + 1}. ${esc(s.action)} (${esc(s.condition)})</span>`).join('')}
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button class="sm pri" data-wf-run="${esc(w.id)}">Simulate Run</button>
                <button class="sm" data-wf-toggle="${esc(w.id)}">${w.enabled ? 'Disable' : 'Enable'}</button>
                <button class="sm" data-wf-del="${esc(w.id)}">Delete</button>
              </div>
            </div>
          `
          )
          .join('')}
      </div>

      <div class="card">
        <h3>Execution History (${executions.length})</h3>
        ${
          executions.length
            ? executions
                .map(
                  (ex) => `
                  <div style="border-top:1px solid var(--line);padding:10px 0">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                      <b>${esc(ex.workflowName)}</b>
                      ${pill(ex.result.includes('Completed') ? 'ok' : ex.result.includes('Blocked') ? 'warn' : 'bad', ex.result)}
                    </div>
                    <div class="mute" style="margin:2px 0 6px">Trigger: ${esc(ex.trigger)} · ${ago(ex.executedAt)} (${esc(new Date(ex.executedAt).toLocaleTimeString())})</div>
                    <div style="font-size:12.5px;margin-bottom:6px">${esc(ex.contextSummary)}</div>
                    ${ex.failureReason ? `<div style="margin-bottom:6px">${pill('bad', 'Failure / Block: ' + ex.failureReason)}</div>` : ''}
                    <div style="display:flex;flex-direction:column;gap:4px">
                      ${(ex.steps || [])
                        .map(
                          (st) => `
                          <div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;background:var(--chip);padding:4px 8px;border-radius:6px">
                            <span><b>${esc(st.action)}</b> — <span class="mute">${esc(st.detail)}</span></span>
                            ${pill(st.status === 'completed' ? 'ok' : st.status === 'skipped' ? '' : st.status === 'blocked' ? 'warn' : 'bad', st.status)}
                          </div>
                        `
                        )
                        .join('')}
                    </div>
                  </div>
                `
                )
                .join('')
            : '<div class="empty">No workflow executions recorded yet. Click <b>Simulate Run</b> on any workflow or trigger consent withdrawal / discovery sync / retention expiry.</div>'
        }
      </div>
    </div>
  `;
}

export function bindWorkflowsHandlers(rerender) {
  document.getElementById('wf-add-step')?.addEventListener('click', () => {
    builderSteps.push({ action: 'Notify administrator', condition: 'always', label: 'Notify governance admin' });
    rerender();
  });

  document.getElementById('wf-create-btn')?.addEventListener('click', async () => {
    try {
      await createWorkflow({
        name: document.getElementById('wf-name').value,
        trigger: document.getElementById('wf-trigger').value,
        description: document.getElementById('wf-desc').value,
        steps: builderSteps,
      });
      showToast('Custom workflow created');
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  });

  const view = document.getElementById('view');
  view.onchange = (e) => {
    const t = e.target;
    if (t.dataset.stepAction !== undefined) builderSteps[+t.dataset.stepAction].action = t.value;
    if (t.dataset.stepCond !== undefined) builderSteps[+t.dataset.stepCond].condition = t.value;
    if (t.dataset.stepLabel !== undefined) builderSteps[+t.dataset.stepLabel].label = t.value;
  };
  view.oninput = (e) => {
    const t = e.target;
    if (t.dataset.stepLabel !== undefined) builderSteps[+t.dataset.stepLabel].label = t.value;
  };

  view.onclick = async (e) => {
    const delStep = e.target.closest('[data-step-del]');
    if (delStep) {
      builderSteps.splice(+delStep.dataset.stepDel, 1);
      rerender();
      return;
    }
    const runBtn = e.target.closest('[data-wf-run]');
    if (runBtn) {
      try {
        const scenario = document.getElementById('wf-sim-scenario')?.value || 'standard';
        const ctx =
          scenario === 'hold'
            ? {
                hasLegalHold: true,
                isHighRisk: true,
                hasExternalVendor: true,
                externalVendors: [{ name: 'Credit Bureau', connected: true }],
                summary: 'Simulated run with Active Legal Hold',
              }
            : scenario === 'unconnected'
              ? {
                  hasLegalHold: false,
                  isHighRisk: true,
                  hasExternalVendor: true,
                  externalVendors: [{ name: 'Collections Agency', connected: false }],
                  summary: 'Simulated run against unconnected vendor (Collections Agency)',
                }
              : {
                  hasLegalHold: false,
                  isHighRisk: true,
                  hasExternalVendor: true,
                  externalVendors: [{ name: 'SMS Provider', connected: true }],
                  summary: 'Simulated run with connected vendors and no legal hold',
                };
        const ex = await runWorkflowManually(runBtn.dataset.wfRun, ctx);
        showToast(`Workflow executed: ${ex.result}`);
        rerender();
      } catch (err) {
        showToast(err.message);
      }
      return;
    }
    const togBtn = e.target.closest('[data-wf-toggle]');
    if (togBtn) {
      await toggleWorkflow(togBtn.dataset.wfToggle);
      rerender();
      return;
    }
    const delBtn = e.target.closest('[data-wf-del]');
    if (delBtn) {
      await deleteWorkflow(delBtn.dataset.wfDel);
      showToast('Workflow deleted');
      rerender();
    }
  };
}
