const express = require('express');
const path = require('path');
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let seq = 1000;
const id = (p) => `${p}_${++seq}`;
const now = () => new Date().toISOString();
const wrap = (fn) => (req, res) => { try { fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); } };

// ---------- Seed data (replace with Postgres in production) ----------
const systems = [
  { id: 'mobile', name: 'Customer Mobile App', type: 'internal' },
  { id: 'gateway', name: 'API Gateway', type: 'internal' },
  { id: 'los', name: 'Loan Origination System (LOS)', type: 'internal' },
  { id: 'kyc', name: 'KYC Provider', type: 'vendor' },
  { id: 'bureau', name: 'Credit Bureau', type: 'vendor' },
  { id: 'bankverify', name: 'Bank Verification Provider', type: 'vendor' },
  { id: 'fraud', name: 'Fraud Detection Provider', type: 'vendor' },
  { id: 'sms', name: 'SMS Gateway', type: 'vendor' },
  { id: 'email', name: 'Email Gateway', type: 'vendor' },
  { id: 'crm', name: 'CRM', type: 'internal' },
  { id: 'lms', name: 'Loan Management System (LMS)', type: 'internal' },
  { id: 'ledger', name: 'Core Ledger', type: 'internal' },
  { id: 'dwh', name: 'Data Warehouse', type: 'internal' },
  { id: 'legacy', name: 'Legacy Database', type: 'internal' },
];
// legalBasis: consent | legal_obligation | contract
// retainSystems: systems that keep data after withdrawal because of a rule
const purposes = [
  { id: 'loan', name: 'Loan application processing', legalBasis: 'contract', systems: ['mobile', 'gateway', 'los', 'crm', 'lms'], retainSystems: { ledger: 'Financial record-keeping requirement' }, retentionDays: 2555, version: 1 },
  { id: 'kyc', name: 'Identity and KYC verification', legalBasis: 'legal_obligation', systems: ['los', 'kyc', 'crm'], retainSystems: { kyc: 'Applicable KYC/AML retention requirement', crm: 'Applicable KYC/AML retention requirement' }, retentionDays: 1825, version: 1 },
  { id: 'credit', name: 'Creditworthiness assessment', legalBasis: 'consent', systems: ['los', 'bureau', 'dwh'], retainSystems: {}, retentionDays: 365, version: 1 },
  { id: 'credit_reporting', name: 'Credit information reporting', legalBasis: 'legal_obligation', systems: ['lms', 'bureau'], retainSystems: {}, retentionDays: 2555, version: 1 },
  { id: 'bank', name: 'Bank account verification and disbursement', legalBasis: 'contract', systems: ['los', 'bankverify', 'lms', 'ledger'], retainSystems: { ledger: 'Financial record-keeping requirement' }, retentionDays: 2555, version: 1 },
  { id: 'fraud', name: 'Fraud and risk screening', legalBasis: 'legitimate_interest', systems: ['los', 'fraud'], retainSystems: {}, retentionDays: 365, version: 1 },
  { id: 'servicing', name: 'Loan servicing and notifications', legalBasis: 'contract', systems: ['lms', 'crm', 'sms', 'email', 'ledger'], retainSystems: { ledger: 'Financial record-keeping requirement' }, retentionDays: 1095, version: 1 },
  { id: 'marketing', name: 'Marketing communications', legalBasis: 'consent', systems: ['crm', 'sms', 'email', 'dwh'], retainSystems: {}, retentionDays: 180, version: 1 },
];
const names = ['Asha Menon', 'Ravi Kumar', 'Meera Iyer', 'Karthik S', 'Divya Nair', 'Arjun Rao', 'Sneha Pillai', 'Vikram Shah', 'Priya Das', 'Nikhil Jain'];
const customers = names.map((n, i) => ({ id: `C${100 + i}`, name: n }));
const consents = []; // {id, customerId, purposeId, status, version, channel, at}
customers.forEach((c, i) => purposes.filter(p => p.legalBasis === 'consent').forEach((p, j) => {
  if ((i + j) % 4 !== 0) consents.push({ id: id('cns'), customerId: c.id, purposeId: p.id, status: 'granted', version: p.version, channel: 'web', at: now() });
}));
const withdrawals = []; // {id, customerId, purposeId, createdAt, tasks:[{id, systemId, status, reason, attempts, updatedAt}]}
const holds = [{ id: 'H1', customerId: 'C103', type: 'fraud', reason: 'Open fraud investigation', createdAt: now() }];
const records = [];
customers.forEach((c, i) => purposes.forEach((p, j) => p.systems.forEach((s, k) => records.push({
  id: id('rec'), customerId: c.id, purposeId: p.id, systemId: s, ageDays: ((i * 97 + j * 211 + k * 53) % 2800) + 30, deleted: false }))));
const audit = [];
const log = (type, detail) => { audit.unshift({ id: id('evt'), type, detail, at: now() }); audit.length = Math.min(audit.length, 200); };
const stats = { checks: 0, denied: 0 };

// ---------- Helpers ----------
const purpose = (pid) => { const p = purposes.find(x => x.id === pid); if (!p) throw new Error('Unknown purpose'); return p; };
const customer = (cid) => { const c = customers.find(x => x.id === cid); if (!c) throw new Error('Unknown customer'); return c; };
const activeConsent = (cid, pid) => consents.find(c => c.customerId === cid && c.purposeId === pid && c.status === 'granted');

function decide(cid, pid) {
  const p = purpose(pid); customer(cid);
  let d;
  if (p.legalBasis !== 'consent') d = { allowed: true, reason: 'legal_basis_' + p.legalBasis, legal_basis: p.legalBasis };
  else if (activeConsent(cid, pid)) d = { allowed: true, reason: 'consent_granted', legal_basis: 'consent' };
  else d = { allowed: false, reason: consents.some(c => c.customerId === cid && c.purposeId === pid) ? 'withdrawn' : 'no_consent', legal_basis: null };
  stats.checks++; if (!d.allowed) stats.denied++;
  return { ...d, purpose: pid, customer_id: cid, decision_id: id('d'), decided_at: now() };
}

function simulateDelivery(w, t) {
  const delay = 1500 + Math.random() * 3500;
  setTimeout(() => {
    t.attempts++;
    t.status = (t.attempts === 1 && Math.random() < 0.25) ? 'failed' : 'acknowledged';
    t.reason = t.status === 'failed' ? 'Destination timed out' : null;
    t.updatedAt = now();
    log('withdrawal.' + t.status, `${w.id} -> ${t.systemId}`);
    onAck(w, t);
  }, delay);
  t.status = 'sent'; t.updatedAt = now();
}

// ---------- API ----------
app.get('/api/summary-v1', (req, res) => {
  const tasks = withdrawals.flatMap(w => w.tasks);
  const open = withdrawals.filter(w => w.tasks.some(t => ['queued', 'sent', 'failed'].includes(t.status)));
  const overdue = open.filter(w => Date.now() - new Date(w.createdAt) > 60000 && w.tasks.some(t => t.status === 'failed'));
  const perPurpose = purposes.filter(p => p.legalBasis === 'consent').map(p => ({
    id: p.id, name: p.name,
    pct: Math.round(100 * consents.filter(c => c.purposeId === p.id && c.status === 'granted').length / customers.length) }));
  res.json({
    activeConsents: consents.filter(c => c.status === 'granted').length,
    checks: stats.checks, denied: stats.denied,
    withdrawalsInFlight: open.length, overdue: overdue.length,
    activeHolds: holds.length, failedTasks: tasks.filter(t => t.status === 'failed').length,
    perPurpose, recentAudit: audit.slice(0, 6),
  });
});

app.get('/api/meta', (req, res) => res.json({ systems, purposes, customers }));

app.post('/api/purposes', wrap((req, res) => {
  const { name, legalBasis, systems: sys, retentionDays } = req.body;
  if (!name || !legalBasis) throw new Error('name and legalBasis are required');
  const p = { id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, legalBasis, systems: sys || [], retainSystems: {}, retentionDays: +retentionDays || 365, version: 1 };
  if (purposes.some(x => x.id === p.id)) throw new Error('Purpose already exists');
  purposes.push(p); log('purpose.created', p.id); res.status(201).json(p);
}));

app.get('/api/consents', (req, res) => {
  const { customerId } = req.query;
  res.json(consents.filter(c => !customerId || c.customerId === customerId));
});

app.post('/api/consents', wrap((req, res) => {
  const { customerId, purposeId, channel } = req.body; const p = purpose(purposeId); customer(customerId);
  let c = activeConsent(customerId, purposeId);
  if (!c) { c = { id: id('cns'), customerId, purposeId, status: 'granted', version: p.version, channel: channel || 'api', at: now() }; consents.push(c); }
  log('consent.granted', `${customerId}/${purposeId}`); res.status(201).json(c);
}));

app.post('/api/consent/check', wrap((req, res) => res.json(decide(req.body.customerId, req.body.purposeId))));

app.post('/api/consents/withdraw', wrap((req, res) => {
  const { customerId, purposeId } = req.body; const p = purpose(purposeId); customer(customerId);
  const c = activeConsent(customerId, purposeId);
  if (!c) throw new Error('No active consent to withdraw');
  c.status = 'withdrawn'; c.at = now();
  const w = { id: id('wd'), customerId, purposeId, createdAt: now(), tasks: [] };
  p.systems.forEach(sid => {
    const t = { id: id('tsk'), systemId: sid, status: 'queued', reason: null, attempts: 0, updatedAt: now() };
    if (p.retainSystems[sid]) { t.status = 'retained'; t.reason = p.retainSystems[sid]; }
    w.tasks.push(t);
  });
  withdrawals.unshift(w);
  log('consent.withdrawn', `${customerId}/${purposeId}`);
  w.tasks.filter(t => t.status === 'queued').forEach(t => simulateDelivery(w, t));
  res.status(202).json(w);
}));

app.get('/api/withdrawals', (req, res) => res.json(withdrawals));

app.post('/api/withdrawals/:wid/tasks/:tid/retry', wrap((req, res) => {
  const w = withdrawals.find(x => x.id === req.params.wid); if (!w) throw new Error('Not found');
  const t = w.tasks.find(x => x.id === req.params.tid); if (!t || t.status !== 'failed') throw new Error('Task is not failed');
  log('withdrawal.retry', `${w.id} -> ${t.systemId}`); simulateDelivery(w, t); res.json(t);
}));

app.get('/api/lineage-v1', (req, res) => {
  const edges = [];
  purposes.forEach(p => p.systems.forEach(s => edges.push({
    purposeId: p.id, systemId: s, legalBasis: p.legalBasis,
    covered: p.legalBasis !== 'consent' || customers.some(c => activeConsent(c.id, p.id)) })));
  res.json({ systems, purposes: purposes.map(p => ({ id: p.id, name: p.name, legalBasis: p.legalBasis })), edges });
});

function retentionPlan() {
  return records.filter(r => !r.deleted).map(r => {
    const p = purpose(r.purposeId);
    if (r.ageDays <= p.retentionDays) return null;
    const hold = holds.find(h => h.customerId === r.customerId);
    if (hold) return { ...r, action: 'blocked', reason: `Legal hold: ${hold.reason}` };
    if (p.retainSystems[r.systemId]) return { ...r, action: 'blocked', reason: p.retainSystems[r.systemId] };
    return { ...r, action: 'delete', reason: `Older than ${p.retentionDays} days` };
  }).filter(Boolean);
}
app.get('/api/retention/preview', (req, res) => {
  const plan = retentionPlan();
  res.json({ delete: plan.filter(x => x.action === 'delete').length, blocked: plan.filter(x => x.action === 'blocked').length, sample: plan.slice(0, 25) });
});
app.post('/api/retention/run', (req, res) => {
  const del = retentionPlan().filter(x => x.action === 'delete');
  del.forEach(d => { records.find(r => r.id === d.id).deleted = true; });
  log('retention.run', `${del.length} records deleted`); res.json({ deleted: del.length });
});

app.get('/api/holds', (req, res) => res.json(holds));
app.post('/api/holds', wrap((req, res) => {
  const { customerId, type, reason } = req.body; customer(customerId);
  if (!reason) throw new Error('reason is required');
  const h = { id: id('H'), customerId, type: type || 'legal', reason, createdAt: now() };
  holds.push(h); log('hold.created', `${customerId}: ${reason}`); res.status(201).json(h);
}));
app.delete('/api/holds/:hid', wrap((req, res) => {
  const i = holds.findIndex(h => h.id === req.params.hid); if (i < 0) throw new Error('Not found');
  holds.splice(i, 1); log('hold.released', req.params.hid); res.json({ ok: true });
}));

app.get('/api/audit', (req, res) => res.json(audit));


// ===================== v2: all seven features =====================
const DAY = 864e5, HR = 36e5, iso = (ms) => new Date(ms).toISOString();

const CATS = {
  loan: ['name', 'phone', 'email', 'address', 'loan_amount'],
  kyc: ['name', 'dob', 'address', 'pan', 'identity_reference'],
  credit: ['name', 'pan', 'dob', 'credit_history', 'credit_score'],
  bank: ['account_holder', 'account_number_token', 'ifsc', 'bank_verification_status'],
  fraud: ['device_id', 'ip_address', 'identity_match', 'risk_signals'],
  servicing: ['name', 'phone', 'email', 'loan_account', 'repayment_status'],
  marketing: ['name', 'phone', 'email', 'communication_preferences']
};
purposes.forEach(p => { p.dataCategories = CATS[p.id] || []; });
const SENSITIVE = ['pan', 'income', 'dob'];

// ---- 2. Discovery (data found in systems) and lineage ----
const discovery = [
  { id: 'dsc1', systemId: 'legacy', category: 'PAN, address', count: 12040, purposeId: null },
  { id: 'dsc2', systemId: 'dwh', category: 'Email', count: 8210, purposeId: null },
  { id: 'dsc3', systemId: 'sms', category: 'Date of birth', count: 2310, purposeId: null },
  { id: 'dsc4', systemId: 'crm', category: 'Name, phone', count: 48210, purposeId: 'servicing' },
  { id: 'dsc5', systemId: 'los', category: 'PAN, income', count: 30112, purposeId: 'loan' },
];
app.get('/api/discovery', (req, res) => res.json(discovery));
app.post('/api/discovery/:did/assign', wrap((req, res) => {
  const d = discovery.find(x => x.id === req.params.did); if (!d) throw new Error('Not found');
  purpose(req.body.purposeId); d.purposeId = req.body.purposeId; log('discovery.mapped', `${d.systemId} -> ${d.purposeId}`); res.json(d);
}));
app.get('/api/lineage', (req, res) => {
  const edges = [];
  purposes.forEach(p => p.systems.forEach(s => edges.push({ purposeId: p.id, systemId: s, legalBasis: p.legalBasis,
    covered: p.legalBasis !== 'consent' || customers.some(c => activeConsent(c.id, p.id)) })));
  const unmapped = discovery.filter(d => !d.purposeId);
  unmapped.forEach(d => edges.push({ purposeId: '__none', systemId: d.systemId, legalBasis: 'none', covered: false }));
  const ps = purposes.map(p => ({ id: p.id, name: p.name, legalBasis: p.legalBasis }));
  if (unmapped.length) ps.push({ id: '__none', name: 'No approved purpose', legalBasis: 'none' });
  res.json({ systems, purposes: ps, edges, unmapped });
});

// ---- 3. Withdrawal verification scan ----
function runScan(w, t) {
  const left = records.filter(r => r.customerId === w.customerId && r.purposeId === w.purposeId && r.systemId === t.systemId && !r.deleted).length;
  t.verification = left ? 'residual' : 'verified'; t.residual = left; t.verifiedAt = now();
  log('withdrawal.scan_' + t.verification, `${w.id} -> ${t.systemId}`);
}
function onAck(w, t) {
  if (t.status !== 'acknowledged') return;
  const residual = Math.random() < 0.15;
  records.filter(r => r.customerId === w.customerId && r.purposeId === w.purposeId && r.systemId === t.systemId && !r.deleted)
    .forEach(r => { if (!residual) r.deleted = true; });
  t.verification = 'pending'; setTimeout(() => runScan(w, t), 2500);
}
const findTask = (req) => {
  const w = withdrawals.find(x => x.id === req.params.wid); const t = w && w.tasks.find(x => x.id === req.params.tid);
  if (!t) throw new Error('Not found'); return [w, t];
};
app.post('/api/withdrawals/:wid/tasks/:tid/scan', wrap((req, res) => { const [w, t] = findTask(req); runScan(w, t); res.json(t); }));
app.post('/api/withdrawals/:wid/tasks/:tid/rescan', wrap((req, res) => {
  const [w, t] = findTask(req); if (t.verification !== 'residual') throw new Error('Nothing left to remove');
  records.filter(r => r.customerId === w.customerId && r.purposeId === w.purposeId && r.systemId === t.systemId).forEach(r => { r.deleted = true; });
  log('withdrawal.cleanup', `${w.id} -> ${t.systemId}`); runScan(w, t); res.json(t);
}));

// ---- 5. Vendors ----
const vendors = [
  { id: 'v1', name: 'Credit Bureau (Demo CIBIL)', systemId: 'bureau', purposeIds: ['credit', 'credit_reporting'], dataShared: ['name', 'pan', 'dob', 'loan_account_reference', 'account_status', 'repayment_status'], assessment: { score: 82, expiresAt: iso(Date.now() + 200 * DAY) } },
  { id: 'v2', name: 'SMS Gateway (Demo)', systemId: 'sms', purposeIds: ['servicing', 'marketing'], dataShared: ['name', 'phone'], assessment: { score: 84, expiresAt: iso(Date.now() + 120 * DAY) } },
  { id: 'v3', name: 'KYC Provider (Demo)', systemId: 'kyc', purposeIds: ['kyc'], dataShared: ['name', 'dob', 'address', 'pan'], assessment: { score: 88, expiresAt: iso(Date.now() + 180 * DAY) } },
  { id: 'v4', name: 'Bank Verification Provider (Demo)', systemId: 'bankverify', purposeIds: ['bank'], dataShared: ['account_holder', 'account_number_token', 'ifsc'], assessment: { score: 86, expiresAt: iso(Date.now() + 150 * DAY) } },
  { id: 'v5', name: 'Fraud Screening Provider (Demo)', systemId: 'fraud', purposeIds: ['fraud'], dataShared: ['device_id', 'ip_address', 'identity_match', 'risk_signals'], assessment: { score: 78, expiresAt: iso(Date.now() + 90 * DAY) } },
  { id: 'v6', name: 'Email Gateway (Demo)', systemId: 'email', purposeIds: ['servicing', 'marketing'], dataShared: ['name', 'email'], assessment: { score: 80, expiresAt: iso(Date.now() + 100 * DAY) } },
];
function vendorView(v) {
  const allowed = new Set(v.purposeIds.flatMap(pid => (purposes.find(p => p.id === pid) || {}).dataCategories || []));
  const excess = v.dataShared.filter(c => !allowed.has(c));
  const days = Math.round((new Date(v.assessment.expiresAt) - Date.now()) / DAY);
  const pts = excess.length + excess.filter(c => SENSITIVE.includes(c)).length + v.dataShared.filter(c => SENSITIVE.includes(c)).length
    + (days < 0 ? 2 : days < 30 ? 1 : 0) + (v.assessment.score < 60 ? 2 : v.assessment.score < 75 ? 1 : 0);
  return { ...v, excess, daysToExpiry: days, risk: pts >= 4 ? 'high' : pts >= 2 ? 'medium' : 'low' };
}
app.get('/api/vendors', (req, res) => res.json(vendors.map(vendorView)));
app.post('/api/vendors', wrap((req, res) => {
  const { name, dataShared, purposeIds } = req.body; if (!name) throw new Error('name is required');
  const list = (x) => Array.isArray(x) ? x : String(x || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const v = { id: id('v'), name, systemId: null, purposeIds: list(purposeIds), dataShared: list(dataShared), assessment: { score: 0, expiresAt: iso(Date.now() - DAY) } };
  vendors.push(v); log('vendor.added', name); res.status(201).json(vendorView(v));
}));
app.post('/api/vendors/:vid/assess', wrap((req, res) => {
  const v = vendors.find(x => x.id === req.params.vid); if (!v) throw new Error('Not found');
  const score = Number(req.body.score); if (!(score >= 0 && score <= 100)) throw new Error('Score must be 0 to 100');
  v.assessment = { score, expiresAt: iso(Date.now() + (Number(req.body.months) || 12) * 30 * DAY) };
  log('vendor.assessed', `${v.name}: ${score}`); res.json(vendorView(v));
}));

// ---- 4. Privacy Centre requests ----
const requests = [];
const SLA = { access: 30, correction: 30, erasure: 30, grievance: 15 };
function addRequest({ customerId, type, channel, note }, ageDays = 0) {
  customer(customerId); if (!SLA[type]) throw new Error('Unknown request type');
  const c = Date.now() - ageDays * DAY;
  const r = { id: id('REQ'), customerId, type, channel: channel || 'web', note: note || '', status: 'received', createdAt: iso(c), dueAt: iso(c + SLA[type] * DAY), timeline: [{ step: 'received', at: iso(c) }], result: null };
  requests.unshift(r); log('request.' + type, `${customerId} via ${r.channel}`); return r;
}
addRequest({ customerId: 'C103', type: 'erasure', channel: 'web' }, 29);
addRequest({ customerId: 'C102', type: 'erasure', channel: 'app' }, 28);
addRequest({ customerId: 'C104', type: 'access', channel: 'email' }, 10);
addRequest({ customerId: 'C105', type: 'grievance', channel: 'assisted' }, 4);
addRequest({ customerId: 'C106', type: 'correction', channel: 'web' }, 1);
function executeErasure(cid) {
  const hold = holds.find(h => h.customerId === cid); let deleted = 0, kept = 0; const reasons = new Set();
  records.filter(r => r.customerId === cid && !r.deleted).forEach(r => {
    const why = hold ? `Legal hold: ${hold.reason}` : purpose(r.purposeId).retainSystems[r.systemId];
    if (why) { kept++; reasons.add(why); } else { r.deleted = true; deleted++; }
  });
  return { deleted, kept, reasons: [...reasons] };
}
function exportData(cid) {
  const bySystem = {}; records.filter(r => r.customerId === cid && !r.deleted).forEach(r => { bySystem[r.systemId] = (bySystem[r.systemId] || 0) + 1; });
  return { customer: customer(cid), consents: consents.filter(c => c.customerId === cid), recordsBySystem: bySystem, requests: requests.filter(r => r.customerId === cid).map(({ id, type, status, createdAt }) => ({ id, type, status, createdAt })) };
}
app.get('/api/requests', (req, res) => res.json(requests));
app.post('/api/requests', wrap((req, res) => res.status(201).json(addRequest(req.body))));
const NEXT = { received: 'verified', verified: 'in_progress', in_progress: 'completed' };
app.post('/api/requests/:rid/advance', wrap((req, res) => {
  const r = requests.find(x => x.id === req.params.rid); if (!r) throw new Error('Not found');
  const nx = NEXT[r.status]; if (!nx) throw new Error('Request is already completed');
  r.status = nx; r.timeline.push({ step: nx, at: now() });
  if (nx === 'completed') {
    if (r.type === 'erasure') r.result = executeErasure(r.customerId);
    if (r.type === 'access') { const e = exportData(r.customerId); r.result = { records: Object.values(e.recordsBySystem).reduce((a, b) => a + b, 0), systems: Object.keys(e.recordsBySystem).length }; }
  }
  log('request.' + nx, `${r.id} ${r.type}`); res.json(r);
}));
app.get('/api/customers/:cid/export', wrap((req, res) => res.json(exportData(req.params.cid))));
app.get('/api/portal/:cid', wrap((req, res) => {
  const c = customer(req.params.cid);
  const permissions = purposes.map(p => {
    const mine = consents.filter(x => x.customerId === c.id && x.purposeId === p.id);
    const status = p.legalBasis !== 'consent' ? 'required' : activeConsent(c.id, p.id) ? 'granted' : mine.length ? 'withdrawn' : 'none';
    return { purposeId: p.id, name: p.name, legalBasis: p.legalBasis, version: p.version, status, systems: p.systems.map(s => systems.find(y => y.id === s).name) };
  });
  res.json({ customer: c, permissions, requests: requests.filter(r => r.customerId === c.id) });
}));

// ---- 7. Incidents ----
const incidents = [];
function addIncident({ title, vendorId, categories, affected, owner }, ageH = 0) {
  if (!title) throw new Error('title is required');
  const v = vendors.find(x => x.id === vendorId); const d = Date.now() - ageH * HR;
  const sys = new Set(); if (v) { if (v.systemId) sys.add(v.systemId); v.purposeIds.forEach(pid => (purposes.find(p => p.id === pid) || { systems: [] }).systems.forEach(s => sys.add(s))); }
  const list = Array.isArray(categories) ? categories : String(categories || '').split(',').map(s => s.trim()).filter(Boolean);
  const i = { id: id('INC'), title, vendorId: v ? v.id : null, vendorName: v ? v.name : null, systemIds: [...sys], categories: list.length ? list : (v ? v.dataShared : []),
    affected: Number(affected) || 0, owner: owner || 'DPO office', status: 'detected', detectedAt: iso(d), regulatorDeadline: iso(d + 72 * HR), timeline: [{ step: 'detected', at: iso(d) }] };
  incidents.unshift(i); log('incident.detected', title); return i;
}
addIncident({ title: 'Vendor misconfiguration exposed contact data', vendorId: 'v2', affected: 2310 }, 31);
app.get('/api/incidents', (req, res) => res.json(incidents));
app.post('/api/incidents', wrap((req, res) => res.status(201).json(addIncident(req.body))));
const NEXTI = { detected: 'triaged', triaged: 'notified', notified: 'closed' };
app.post('/api/incidents/:iid/advance', wrap((req, res) => {
  const i = incidents.find(x => x.id === req.params.iid); if (!i) throw new Error('Not found');
  const nx = NEXTI[i.status]; if (!nx) throw new Error('Incident is already closed');
  i.status = nx; i.timeline.push({ step: nx, at: now() }); log('incident.' + nx, i.id); res.json(i);
}));

// ---- Home summary ----
app.get('/api/summary', (req, res) => {
  const tasks = withdrawals.flatMap(w => w.tasks);
  const failed = tasks.filter(t => t.status === 'failed').length, residual = tasks.filter(t => t.verification === 'residual').length;
  const pending = withdrawals.filter(w => w.tasks.some(t => ['queued', 'sent', 'failed'].includes(t.status) || ['pending', 'residual'].includes(t.verification))).length;
  const unmapped = discovery.filter(d => !d.purposeId);
  const openReq = requests.filter(r => r.status !== 'completed');
  const dueSoon = openReq.filter(r => new Date(r.dueAt) - Date.now() < 3 * DAY);
  const vv = vendors.map(vendorView), high = vv.filter(v => v.risk === 'high'), expiring = vv.filter(v => v.daysToExpiry < 30);
  const openInc = incidents.filter(i => i.status !== 'closed').map(i => ({ ...i, hoursLeft: Math.round((new Date(i.regulatorDeadline) - Date.now()) / HR) }));
  const plan = retentionPlan(), due = plan.filter(x => x.action === 'delete').length;
  const actions = [];
  openInc.filter(i => i.status !== 'notified').forEach(i => actions.push({ level: 'danger', n: 7, title: 'Privacy incident needs a regulator notice', detail: `${i.title}. ${i.hoursLeft}h left.`, route: 'incidents', cta: 'Open incident' }));
  if (failed + residual) actions.push({ level: 'warn', n: failed + residual, title: `${failed + residual} withdrawal steps need attention`, detail: 'A system failed or still holds data after the action.', route: 'withdrawals', cta: 'Review' });
  if (unmapped.length) actions.push({ level: 'warn', n: unmapped.length, title: `${unmapped.length} data sources hold PII with no approved purpose`, detail: unmapped.map(d => d.category).join('; ') + '.', route: 'inventory', cta: 'Map purposes' });
  if (dueSoon.length) actions.push({ level: 'info', n: dueSoon.length, title: `${dueSoon.length} requests are due within 3 days`, detail: 'Includes overdue requests.', route: 'requests', cta: 'Open requests' });
  if (high.length || expiring.length) actions.push({ level: 'info', n: high.length + expiring.length, title: `${high.length} high-risk vendors, ${expiring.length} assessments expiring`, detail: high.map(v => v.name).join(', ') + '.', route: 'vendors', cta: 'Review vendors' });
  const perPurpose = purposes.filter(p => p.legalBasis === 'consent').map(p => ({ id: p.id, name: p.name,
    pct: Math.round(100 * consents.filter(c => c.purposeId === p.id && c.status === 'granted').length / customers.length) }));
  res.json({
    dataStores: systems.length, unmapped, unmappedCount: unmapped.length, withdrawalsPending: pending, failedTasks: failed + residual,
    openIncidents: openInc.length, openRequests: openReq.length, dueSoon: dueSoon.length,
    posture: Math.max(0, 100 - unmapped.length * 4 - (failed + residual) * 3 - dueSoon.length * 3 - high.length * 3 - openInc.length * 5 - (due ? 2 : 0)),
    activeConsents: consents.filter(c => c.status === 'granted').length, checks: stats.checks, denied: stats.denied, perPurpose, actions,
    latestWithdrawal: withdrawals[0] || null,
    vendors: vv.sort((a, b) => ['low', 'medium', 'high'].indexOf(b.risk) - ['low', 'medium', 'high'].indexOf(a.risk)).slice(0, 4),
    requests: openReq.slice().sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt)).slice(0, 4),
    retention: { due, blocked: plan.length - due, holds: holds.length }, incident: openInc[0] || null,
  });
});

// ===================== Data lineage =====================
// Flow: collection source -> purpose -> system or store -> third party.
// Built from live data (purposes, systems, records, vendors, discovery, holds, withdrawals),
// so it changes when you assign a purpose, delete records, add a hold or withdraw consent.
// Which channels collect for which purpose is seed data. Replace with a real capture log.
const sources = [
  { id: 'web', name: 'Web form', purposeIds: ['loan', 'credit', 'marketing'] },
  { id: 'app', name: 'Mobile app', purposeIds: ['loan', 'kyc', 'servicing', 'marketing'] },
  { id: 'branch', name: 'Branch or agent', purposeIds: ['kyc', 'loan'] },
  { id: 'partner', name: 'Partner API', purposeIds: ['credit'] },
];

function lineageGraph(cid) {
  if (cid) customer(cid);
  const hold = cid ? holds.find(h => h.customerId === cid) : null;
  const live = (pid, sid) => records.filter(r => !r.deleted && r.purposeId === pid && r.systemId === sid && (!cid || r.customerId === cid)).length;
  const liveAt = (sid) => records.filter(r => !r.deleted && r.systemId === sid && (!cid || r.customerId === cid)).length;
  const vv = vendors.map(vendorView);
  const consentPurposes = (pid) => purpose(pid).legalBasis === 'consent';
  const consentState = (pid) => {
    if (!cid) return null;
    if (!consentPurposes(pid)) return 'not needed';
    if (activeConsent(cid, pid)) return 'granted';
    return consents.some(c => c.customerId === cid && c.purposeId === pid) ? 'withdrawn' : 'none';
  };

  // A vendor-type system that has a vendor record is shown once, as the vendor.
  const merged = {}; // systemId -> vendor node id
  vv.forEach(v => { const s = systems.find(x => x.id === v.systemId); if (s && s.type === 'vendor') merged[s.id] = 'ven:' + v.id; });
  const sysNode = (sid) => merged[sid] || 'sys:' + sid;

  const nodes = [], edges = [], issues = [], noConsent = {};
  const unmapped = discovery.filter(d => !d.purposeId);

  sources.forEach(s => nodes.push({ id: 'src:' + s.id, kind: 'source', label: s.name, facts: { purposes: s.purposeIds.map(p => purpose(p).name) } }));
  purposes.forEach(p => {
    const active = customers.filter(c => activeConsent(c.id, p.id)).length;
    nodes.push({ id: 'pur:' + p.id, kind: 'purpose', label: p.name, facts: { legalBasis: p.legalBasis, version: p.version, retentionDays: p.retentionDays,
      categories: p.dataCategories, activeConsents: p.legalBasis === 'consent' ? active : null, customers: customers.length, consent: consentState(p.id) } });
  });
  if (unmapped.length) nodes.push({ id: 'pur:__none', kind: 'purpose', label: 'No approved purpose', facts: { legalBasis: 'none', categories: [] }, flagged: true });
  systems.forEach(s => {
    if (merged[s.id]) return;
    nodes.push({ id: 'sys:' + s.id, kind: 'system', label: s.name, facts: { type: s.type, liveRecords: liveAt(s.id), discovered: discovery.filter(d => d.systemId === s.id).map(d => ({ category: d.category, count: d.count, purposeId: d.purposeId })) } });
  });
  vv.forEach(v => {
    const sid = v.systemId, isMerged = sid && merged[sid] === 'ven:' + v.id;
    nodes.push({ id: 'ven:' + v.id, kind: 'vendor', label: v.name, facts: { risk: v.risk, score: v.assessment.score, daysToExpiry: v.daysToExpiry,
      dataShared: v.dataShared, excess: v.excess, purposes: v.purposeIds.map(p => purpose(p).name), connected: !!sid,
      liveRecords: isMerged ? liveAt(sid) : null, discovered: isMerged ? discovery.filter(d => d.systemId === sid).map(d => ({ category: d.category, count: d.count, purposeId: d.purposeId })) : [] } });
  });

  // collection -> purpose
  sources.forEach(s => s.purposeIds.forEach(pid => edges.push({ from: 'src:' + s.id, to: 'pur:' + pid, kind: 'collect',
    legalBasis: purpose(pid).legalBasis, categories: purpose(pid).dataCategories, covered: true, active: true, records: null })));
  // purpose -> system (or vendor that runs that system)
  purposes.forEach(p => p.systems.forEach(sid => {
    const n = live(p.id, sid), state = consentState(p.id);
    const covered = p.legalBasis !== 'consent' || (cid ? state === 'granted' : customers.some(c => activeConsent(c.id, p.id)));
    edges.push({ from: 'pur:' + p.id, to: sysNode(sid), kind: 'store', legalBasis: p.legalBasis, categories: p.dataCategories, covered, active: cid ? n > 0 : true,
      records: n, retentionDays: p.retentionDays, keptAfterWithdrawal: p.retainSystems[sid] || null });
    if (cid && n > 0 && p.legalBasis === 'consent' && state !== 'granted') {
      const k = 'noconsent:' + p.id; noConsent[k] = noConsent[k] || { p, state, n: 0, nodes: ['pur:' + p.id] };
      noConsent[k].n += n; noConsent[k].nodes.push(sysNode(sid));
    }
  }));
  Object.values(noConsent).forEach(x => issues.push({ level: 'danger', title: `Data held without active consent: ${x.p.name}`,
    detail: `${x.n} record${x.n > 1 ? 's' : ''} in ${x.nodes.length - 1} systems, consent is ${x.state === 'none' ? 'not on record' : 'withdrawn'}.`, nodes: x.nodes, scope: 'customer' }));
  // system hosted by a vendor (an internal system run by a third party)
  vv.forEach(v => { if (v.systemId && !merged[v.systemId]) edges.push({ from: 'sys:' + v.systemId, to: 'ven:' + v.id, kind: 'host', legalBasis: 'contract', categories: v.dataShared, covered: true, active: cid ? liveAt(v.systemId) > 0 : true, records: null }); });
  // vendor with no connected system receives data straight from purposes
  vv.forEach(v => { if (!v.systemId) v.purposeIds.forEach(pid => edges.push({ from: 'pur:' + pid, to: 'ven:' + v.id, kind: 'share', legalBasis: purpose(pid).legalBasis, categories: v.dataShared,
    covered: !consentPurposes(pid) || customers.some(c => activeConsent(c.id, pid)), active: cid ? records.some(r => r.customerId === cid && !r.deleted && r.purposeId === pid) : true, records: null })); });
  // PII found with no approved purpose
  unmapped.forEach(d => {
    edges.push({ from: 'pur:__none', to: sysNode(d.systemId), kind: 'unmapped', legalBasis: 'none', categories: d.category.split(',').map(x => x.trim().toLowerCase()), covered: false, active: !cid, records: d.count });
    issues.push({ level: 'danger', title: `PII with no approved purpose: ${sysName(d.systemId)}`, detail: `${d.category} (${d.count.toLocaleString()} records). Assign a purpose in Data Inventory.`, nodes: ['pur:__none', sysNode(d.systemId)] });
  });

  // findings
  vv.forEach(v => {
    if (v.excess.length) issues.push({ level: 'warn', title: `${v.name} receives data no purpose needs`, detail: `Excess: ${v.excess.join(', ')}.`, nodes: ['ven:' + v.id] });
    if (v.daysToExpiry < 0) issues.push({ level: 'warn', title: `${v.name} assessment has expired`, detail: `Expired ${-v.daysToExpiry} days ago.`, nodes: ['ven:' + v.id] });
    if (!v.systemId) issues.push({ level: 'info', title: `${v.name} has no connected system`, detail: 'Withdrawal and deletion instructions cannot be sent to it automatically.', nodes: ['ven:' + v.id] });
  });
  withdrawals.forEach(w => w.tasks.filter(t => t.verification === 'residual' && (!cid || w.customerId === cid)).forEach(t =>
    issues.push({ level: 'danger', title: `Data remains after withdrawal at ${sysName(t.systemId)}`, detail: `${customer(w.customerId).name}, ${purpose(w.purposeId).name}: ${t.residual} records still found.`, nodes: ['pur:' + w.purposeId, sysNode(t.systemId)], scope: cid ? 'customer' : 'estate' })));
  if (hold) issues.push({ level: 'info', title: 'Legal hold blocks deletion', detail: hold.reason + '. Erasure and retention will keep this customer\'s records.', nodes: [], scope: 'customer' });

  const flows = edges.filter(e => (e.kind === 'store' || e.kind === 'share' || e.kind === 'unmapped') && (!cid || e.active));
  return { customer: cid ? customer(cid) : null, hold, nodes, edges, issues,
    summary: { sources: sources.length, purposes: purposes.length, stores: nodes.filter(n => n.kind === 'system').length, vendors: vv.length,
      flows: flows.length, withoutConsent: flows.filter(e => !e.covered && e.kind !== 'unmapped').length, unmapped: unmapped.length } };
}
function sysName(id) { const s = systems.find(x => x.id === id); return s ? s.name : id; }
app.get('/api/lineage/graph', wrap((req, res) => res.json(lineageGraph(req.query.customerId || null))));
app.get('/api/lineage/export', (req, res) => {
  const g = lineageGraph(null), name = (id) => (g.nodes.find(n => n.id === id) || {}).label || id;
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const rows = [['from', 'to', 'flow', 'legal_basis', 'data_categories', 'records', 'covered_by_consent_or_basis', 'kept_after_withdrawal']].concat(
    g.edges.map(e => [name(e.from), name(e.to), e.kind, e.legalBasis, (e.categories || []).join('; '), e.records ?? '', e.covered ? 'yes' : 'no', e.keptAfterWithdrawal || '']));
  res.type('text/csv').set('Content-Disposition', 'attachment; filename="data-lineage.csv"').send(rows.map(r => r.map(q).join(',')).join('\n'));
});


// ===================== Digital lending walkthrough demo =====================
// All providers and responses below are simulated. No real bureau/KYC/bank APIs are called.
const lendingEvents = [];
const lendingSteps = [
  { step: 1, label: 'Customer submits application', source: 'Customer Mobile App', destination: 'API Gateway', purpose: 'loan', fields: ['name', 'phone', 'email', 'address', 'loan_amount'], category: 'Personal / Financial' },
  { step: 2, label: 'Application created in LOS', source: 'API Gateway', destination: 'Loan Origination System (LOS)', purpose: 'loan', fields: ['customer_id', 'application_id', 'loan_amount'], category: 'Personal / Financial' },
  { step: 3, label: 'Identity verification request', source: 'Loan Origination System (LOS)', destination: 'KYC Provider (Demo)', purpose: 'kyc', fields: ['name', 'dob', 'pan', 'address'], category: 'Identity' },
  { step: 4, label: 'Credit enquiry request', source: 'Loan Origination System (LOS)', destination: 'Credit Bureau (Demo CIBIL)', purpose: 'credit', fields: ['name', 'pan', 'dob'], category: 'Personal / Financial' },
  { step: 5, label: 'Credit report returned', source: 'Credit Bureau (Demo CIBIL)', destination: 'Loan Origination System (LOS)', purpose: 'credit', fields: ['credit_score', 'active_accounts', 'repayment_history', 'enquiry_reference'], category: 'Financial' },
  { step: 6, label: 'Bank account verification', source: 'Loan Origination System (LOS)', destination: 'Bank Verification Provider (Demo)', purpose: 'bank', fields: ['account_holder', 'account_number_token', 'ifsc'], category: 'Financial' },
  { step: 7, label: 'Fraud and risk screening', source: 'Loan Origination System (LOS)', destination: 'Fraud Screening Provider (Demo)', purpose: 'fraud', fields: ['device_id', 'ip_address', 'identity_match'], category: 'Identity / Risk' },
  { step: 8, label: 'Loan decision and account creation', source: 'Loan Origination System (LOS)', destination: 'Loan Management System (LMS)', purpose: 'loan', fields: ['customer_id', 'application_id', 'approved_amount', 'loan_status'], category: 'Financial' },
  { step: 9, label: 'Customer notification', source: 'Loan Management System (LMS)', destination: 'SMS Gateway (Demo)', purpose: 'servicing', fields: ['name', 'phone', 'message_template'], category: 'Contact' },
  { step: 10, label: 'Customer profile synchronisation', source: 'Loan Origination System (LOS)', destination: 'CRM', purpose: 'loan', fields: ['customer_id', 'name', 'phone', 'email'], category: 'Personal' },
  { step: 11, label: 'Credit information reporting (illustrative)', source: 'Loan Management System (LMS)', destination: 'Credit Bureau (Demo CIBIL)', purpose: 'credit_reporting', fields: ['loan_account_reference', 'account_status', 'repayment_status'], category: 'Financial' }
];
app.get('/api/lending/demo', (req, res) => res.json({
  customer: { customerId: 'CUST-1001', name: 'Rahul Kumar', applicationId: 'LOAN-1001', loanAmount: 500000, status: 'APPROVED (SIMULATED)', creditScore: 760 },
  steps: lendingSteps, events: lendingEvents
}));
app.post('/api/lending/demo/run', (req, res) => {
  const customerId = 'CUST-1001', applicationId = 'LOAN-1001';
  lendingSteps.forEach(s => {
    const ev = { id: id('LEVT'), customerId, applicationId, step: s.step, label: s.label, source: s.source, destination: s.destination,
      purpose: s.purpose, dataCategories: s.category, fields: s.fields, status: 'success', simulated: true, at: now() };
    lendingEvents.unshift(ev);
    log('lending.transfer.simulated', `${s.source} -> ${s.destination} (${s.purpose})`);
  });
  res.status(201).json({ created: lendingSteps.length, events: lendingEvents });
});
app.post('/api/lending/demo/reset', (req, res) => {
  lendingEvents.length = 0;
  log('lending.demo.reset', 'Cleared simulated lending transfer events');
  res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`TruePrivacy consent demo on http://localhost:${PORT}`));
