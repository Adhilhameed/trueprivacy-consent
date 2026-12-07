/**
 * Main TruePrivacy SPA coordinator.
 * Implements TruePrivacy Data Governance sidebar, Ctrl+K Quick Jump, Data Map 4-tab hub,
 * Automated Lineage Pipeline, and Mock Data Enable/Disable toggle.
 */

import { initStore, getState, setMockDataEnabled, subscribe } from './services/store.js';
import { esc, showToast } from './components/ui.js';
import { renderDataMapPage, bindDataMapHandlers, dataMapUiState } from './pages/DataMapPage.js';
import { renderDataInventoryPage, bindInventoryHandlers } from './pages/DataInventory.js';
import { renderRopaPage, bindRopaHandlers } from './pages/RopaPage.js';
import { renderIntegrationsPage, bindIntegrationsHandlers } from './pages/IntegrationsPage.js';
import {
  renderConsentRecordsPage,
  bindConsentRecordsHandlers,
  renderPurposesPage,
  bindPurposesHandlers,
  renderConsentCheckPage,
  bindConsentCheckHandlers,
  renderWithdrawalsPage,
  bindWithdrawalsHandlers,
} from './pages/ConsentPage.js';
import { renderRetentionPage, bindRetentionHandlers } from './pages/RetentionPage.js';
import { renderWorkflowsPage, bindWorkflowsHandlers } from './pages/WorkflowsPage.js';
import { renderCustomer360Page, bindCustomer360Handlers } from './pages/Customer360Page.js';
import { renderJourneySimulatorPage, bindJourneySimulatorHandlers } from './pages/JourneySimulatorPage.js';
import { renderImportDataPage, bindImportDataHandlers } from './pages/ImportDataPage.js';
import { renderDigitalLendingPage, bindDigitalLendingHandlers } from './pages/DigitalLendingPage.js';
import {
  renderHomePage,
  bindHomeHandlers,
  renderRequestsPage,
  bindRequestsHandlers,
  renderVendorsPage,
  bindVendorsHandlers,
  renderAssessmentsPage,
  bindAssessmentsHandlers,
  renderIncidentsPage,
  bindIncidentsHandlers,
  renderAuditPage,
} from './pages/GovernancePages.js';

const NAV = [
  ['home', 'Overview'],
  ['import', 'Import & Mock Mode', 'Setup'],
  ['g', 'DATA GOVERNANCE'],
  ['datamap', 'Data Map'],
  ['ropa', 'RoPA'],
  ['retention', 'Retention'],
  ['integrations', 'Integrations', '10'],
  ['workflows', 'Custom Workflows'],
  ['incidents', 'Issues & Breaches'],
  ['g', 'PRIVACY OPERATIONS'],
  ['customer360', 'Customer 360°'],
  ['lending', 'Digital Lending', 'New'],
  ['simulator', 'FinTrust Workflow'],
  ['requests', 'Privacy Requests'],
  ['portal', 'Privacy Center', 'Open'],
  ['records', 'Consent Records'],
  ['withdrawals', 'Withdrawals'],
  ['vendors', 'Vendors'],
  ['assessments', 'Assessments'],
  ['audit', 'Audit Log'],
];

const ROUTES = {
  home: { render: renderHomePage, bind: bindHomeHandlers },
  import: { render: renderImportDataPage, bind: bindImportDataHandlers },
  datamap: { render: renderDataMapPage, bind: bindDataMapHandlers },
  lineage: {
    render: () => {
      dataMapUiState.activeTab = 'flows';
      return renderDataMapPage();
    },
    bind: bindDataMapHandlers,
  },
  inventory: { render: renderDataInventoryPage, bind: bindInventoryHandlers },
  ropa: { render: renderRopaPage, bind: bindRopaHandlers },
  integrations: { render: renderIntegrationsPage, bind: bindIntegrationsHandlers },
  retention: { render: renderRetentionPage, bind: bindRetentionHandlers },
  workflows: { render: renderWorkflowsPage, bind: bindWorkflowsHandlers },
  customer360: { render: renderCustomer360Page, bind: bindCustomer360Handlers },
  simulator: { render: renderJourneySimulatorPage, bind: bindJourneySimulatorHandlers },
  lending: { render: renderDigitalLendingPage, bind: bindDigitalLendingHandlers },
  requests: { render: renderRequestsPage, bind: bindRequestsHandlers },
  records: { render: renderConsentRecordsPage, bind: bindConsentRecordsHandlers },
  purposes: { render: renderPurposesPage, bind: bindPurposesHandlers },
  check: { render: renderConsentCheckPage, bind: bindConsentCheckHandlers },
  withdrawals: { render: renderWithdrawalsPage, bind: bindWithdrawalsHandlers },
  vendors: { render: renderVendorsPage, bind: bindVendorsHandlers },
  assessments: { render: renderAssessmentsPage, bind: bindAssessmentsHandlers },
  incidents: { render: renderIncidentsPage, bind: bindIncidentsHandlers },
  audit: { render: renderAuditPage },
};

async function buildSidebar() {
  const nav = document.getElementById('nav');
  if (!nav) return;
  const st = await getState();
  const mockOn = Boolean(st.mockDataEnabled);
  const hash = location.hash.slice(1) || 'datamap';
  const activeKey = hash === 'lineage' ? 'datamap' : ROUTES[hash] ? hash : 'datamap';

  nav.innerHTML =
    `<div class="brand">
       <div class="brand-l"><span class="brand-icon">T</span><span>TruePrivacy</span></div>
       <button class="sm" id="quick-add-btn" title="Go to Import / Add">+</button>
     </div>
     <button class="jump-btn" id="open-jump-btn"><span>Jump to...</span><kbd>Ctrl K</kbd></button>` +
    NAV.map((n) =>
      n[0] === 'g'
        ? `<small>${esc(n[1])}</small>`
        : `<a href="${n[0] === 'portal' ? './privacy-centre.html" target="_blank' : '#' + n[0]}" data-r="${n[0]}" class="${
            n[0] === activeKey ? 'on' : ''
          }">${esc(n[1])}${n[2] ? `<em>${esc(n[2])}</em>` : ''}</a>`
    ).join('') +
    `<div style="margin-top:auto;padding-top:14px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:8px">
       <div style="font-size:12px;display:flex;justify-content:space-between;align-items:center">
         <span class="mute">Workspace Data</span>
         <span class="pill ${mockOn ? 'warn' : 'ok'}">${mockOn ? 'Mock ON' : 'Clean'}</span>
       </div>
       <button class="sm ${mockOn ? '' : 'pri'}" id="toggle-mock-btn" style="width:100%">
         ${mockOn ? 'Disable Mock Data' : 'Enable Mock Data'}
       </button>
     </div>`;

  document.getElementById('quick-add-btn')?.addEventListener('click', () => {
    location.hash = 'import';
  });
  document.getElementById('open-jump-btn')?.addEventListener('click', openJumpModal);
  document.getElementById('toggle-mock-btn')?.addEventListener('click', async () => {
    const curr = await getState();
    const next = !curr.mockDataEnabled;
    await setMockDataEnabled(next);
    showToast(next ? 'FinTrust Mock Data enabled (10 integrations)' : 'Mock Data disabled — clean empty workspace');
    await buildSidebar();
    renderCurrentRoute();
  });
}

function openJumpModal() {
  const modal = document.getElementById('jump-modal');
  const input = document.getElementById('jump-input');
  if (!modal || !input) return;
  modal.classList.add('open');
  input.value = '';
  renderJumpList('');
  setTimeout(() => input.focus(), 20);
}

function closeJumpModal() {
  document.getElementById('jump-modal')?.classList.remove('open');
}

function renderJumpList(q) {
  const box = document.getElementById('jump-results');
  if (!box) return;
  const items = [
    ...NAV.filter((n) => n[0] !== 'g' && n[0] !== 'portal').map(([r, label]) => ({ route: r, label })),
    { route: 'datamap:systems', label: 'Data Map → Systems (Inventory)' },
    { route: 'datamap:classification', label: 'Data Map → Classification' },
    { route: 'datamap:flows', label: 'Data Map → Data flows (Lineage)' },
  ].filter((i) => !q || i.label.toLowerCase().includes(q.toLowerCase()));

  box.innerHTML = items
    .map(
      (i) =>
        `<button class="lgi" data-jump="${esc(i.route)}" style="padding:8px 10px;border-radius:6px">${esc(i.label)}</button>`
    )
    .join('');
}

document.getElementById('jump-input')?.addEventListener('input', (e) => renderJumpList(e.target.value));
document.getElementById('jump-modal')?.addEventListener('click', (e) => {
  if (e.target.id === 'jump-modal') closeJumpModal();
  const btn = e.target.closest('[data-jump]');
  if (btn) {
    const dest = btn.dataset.jump;
    if (dest.startsWith('datamap:')) {
      dataMapUiState.activeTab = dest.split(':')[1];
      location.hash = 'datamap';
      renderCurrentRoute();
    } else {
      location.hash = dest;
    }
    closeJumpModal();
  }
});

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openJumpModal();
  } else if (e.key === 'Escape') {
    closeJumpModal();
  }
});

let renderSeq = 0;

export async function renderCurrentRoute() {
  const seq = ++renderSeq;
  const hash = location.hash.slice(1) || 'datamap';
  const routeKey = ROUTES[hash] ? hash : 'datamap';
  const navKey = routeKey === 'lineage' ? 'datamap' : routeKey;

  document.querySelectorAll('nav a').forEach((a) => {
    a.classList.toggle('on', a.dataset.r === navKey);
  });

  const view = document.getElementById('view');
  if (!view) return;

  try {
    await initStore();
    const route = ROUTES[routeKey];
    const html = await route.render();
    if (seq !== renderSeq) return;
    view.onclick = null;
    view.onchange = null;
    view.oninput = null;
    view.innerHTML = html;
    if (route.bind) {
      route.bind(renderCurrentRoute);
    }
  } catch (err) {
    console.error('Route render failed:', err);
    view.innerHTML = `<div class="card"><h3>Couldn't load this page</h3><p>${esc(err.message)}</p></div>`;
  }
}

await initStore();
await buildSidebar();
subscribe(() => {
  buildSidebar();
});
window.addEventListener('hashchange', renderCurrentRoute);
renderCurrentRoute();
