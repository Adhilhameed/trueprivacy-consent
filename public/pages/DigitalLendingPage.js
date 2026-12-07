/**
 * Digital Lending page: guided, simulated loan journey.
 * Reads and writes the server's /api/lending/demo endpoints. No real provider is contacted.
 * Uses only esc/showToast from components/ui.js and the existing index.html styles.
 */
import { esc, showToast } from '../components/ui.js';

const api = async (url, method = 'GET') => {
  const r = await fetch('/api' + url, { method });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Request failed');
  return j;
};

const ago = (iso) => {
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  return s < 60 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + 'm ago' : Math.round(s / 3600) + 'h ago';
};

// Which steps belong to each business stage
const STAGES = [
  { name: 'Customer channel', sub: 'Mobile App → API Gateway', steps: [1] },
  { name: 'Loan processing', sub: 'LOS → decision engine', steps: [2] },
  { name: 'External verification', sub: 'KYC · Bureau · Bank · Fraud', steps: [3, 4, 5, 6, 7] },
  { name: 'Downstream operations', sub: 'LMS · CRM · SMS · Bureau reporting', steps: [8, 9, 10, 11] },
];

export async function renderDigitalLendingPage() {
  let d;
  try {
    d = await api('/lending/demo');
  } catch (err) {
    return `<h2>Digital Lending</h2><div class="card"><h3>Couldn't load the lending demo</h3>
      <p class="mute">${esc(err.message)}. Check that the server is running and exposes <code>/api/lending/demo</code>.</p></div>`;
  }
  const c = d.customer;
  const done = new Set(d.events.map((e) => e.step));
  const ran = d.events.length > 0;

  return `<h2>Digital Lending</h2>
  <p class="sub">A simulated loan journey showing which systems and providers receive borrower data, and why. No real provider is contacted.</p>

  <div class="grid g5">
    <div class="stat-card"><span class="mute">Customer</span><div class="stat-num" style="font-size:20px">${esc(c.name)}</div><span class="mute">${esc(c.customerId)}</span></div>
    <div class="stat-card"><span class="mute">Application</span><div class="stat-num" style="font-size:20px">${esc(c.applicationId)}</div><span class="mute">Personal loan</span></div>
    <div class="stat-card"><span class="mute">Requested amount</span><div class="stat-num" style="font-size:20px">₹${Number(c.loanAmount).toLocaleString('en-IN')}</div><span class="mute">Illustrative</span></div>
    <div class="stat-card acc-tint"><span class="mute">Simulated decision</span><div class="stat-num" style="font-size:20px">${ran ? 'Approved' : 'Pending'}</div><span class="mute">Score ${esc(c.creditScore)}</span></div>
    <button class="cta-card" data-lend="run"><small>Simulate a borrower</small><b>+ Run loan journey</b></button>
  </div>

  <div class="form" style="margin-top:14px">
    <button data-lend="reset">Reset demo events</button>
    <a href="#lineage" class="mute">Open Data Map</a>
  </div>

  <p class="sec">Business systems</p>
  <div class="pipeline-bar">
    ${STAGES.map((s) => {
      const n = s.steps.filter((x) => done.has(x)).length;
      const all = n === s.steps.length;
      return `<div class="pipe-step" ${all ? 'style="background:var(--ok-bg);border-color:transparent"' : ''}>
        <b>${esc(s.name)}</b><span class="mute">${esc(s.sub)}</span>
        <div style="margin-top:6px">${all ? '<span class="pill ok">Complete</span>' : `<span class="pill">${n} of ${s.steps.length} steps</span>`}</div></div>`;
    }).join('')}
  </div>

  <p class="sec">Loan processing sequence</p>
  <div class="card">
    ${d.steps
      .map(
        (s) => `<div class="rw" style="align-items:flex-start;gap:12px">
        <span class="ct" style="background:${done.has(s.step) ? 'var(--ok-bg);color:var(--ok)' : 'var(--accent-bg);color:var(--accent)'}">${done.has(s.step) ? '✓' : s.step}</span>
        <div style="flex:1;min-width:0"><b style="font-weight:500">${esc(s.label)}</b>
          <div class="mute">${esc(s.source)} → ${esc(s.destination)}</div>
          <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:5px">${s.fields.map((f) => `<span class="pill">${esc(f)}</span>`).join('')}</div></div>
        <span class="pill acc">${esc(s.purpose)}</span></div>`
      )
      .join('')}
  </div>

  <p class="sec">Live simulated transfer events</p>
  <div class="card" style="overflow-x:auto">
    ${
      ran
        ? `<table><tr><th>Event</th><th>Source → Destination</th><th>Purpose</th><th>Data</th><th>Status</th><th>Time</th></tr>
        ${d.events
          .slice(0, 40)
          .map(
            (e) => `<tr><td>${esc(e.label)}</td><td>${esc(e.source)} → ${esc(e.destination)}</td><td>${esc(e.purpose)}</td>
            <td class="mute">${esc(e.fields.join(', '))}</td><td><span class="pill ok">Simulated success</span></td><td class="mute">${ago(e.at)}</td></tr>`
          )
          .join('')}</table>`
        : '<div class="empty">No transfer events yet. Select “Run loan journey” to create them.</div>'
    }
  </div>
  <p class="mute" style="margin-top:10px"><b>Demo boundary:</b> events are simulated and recorded in the Audit Log. No real bureau, KYC, bank, fraud, SMS or email API is called.</p>`;
}

export function bindDigitalLendingHandlers(rerender) {
  const view = document.getElementById('view');
  view.onclick = async (e) => {
    const b = e.target.closest('[data-lend]');
    if (!b) return;
    try {
      if (b.dataset.lend === 'run') {
        const r = await api('/lending/demo/run', 'POST');
        showToast(`Journey complete. ${r.created} transfer events recorded.`);
      } else {
        await api('/lending/demo/reset', 'POST');
        showToast('Demo events reset');
      }
      rerender();
    } catch (err) {
      showToast(err.message);
    }
  };
}
