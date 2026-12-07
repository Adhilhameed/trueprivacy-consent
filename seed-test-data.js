// Seeds extra test scenarios into a RUNNING TruePrivacy server.
// Usage:  node seed-test-data.js            (default http://localhost:3000)
//         BASE=http://localhost:4000 node seed-test-data.js
// Needs Node 18+. Data is in memory, so restart the server to reset everything.
const BASE = process.env.BASE || 'http://localhost:3000';
const call = async (method, path, body) => {
  const r = await fetch(BASE + '/api' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
};
const step = async (label, fn) => { try { const out = await fn(); console.log('  ok  ', label); return out; } catch (e) { console.log('  skip', label, '->', e.message); } };

(async () => {
  console.log('Seeding', BASE);
  const meta = await call('GET', '/meta');
  const consents = await call('GET', '/consents');
  const has = (c, p) => consents.some(x => x.customerId === c && x.purposeId === p && x.status === 'granted');

  console.log('\n1. Consent: grant missing consents so every customer has a mix');
  for (const c of ['C100', 'C101', 'C102']) for (const p of ['credit', 'marketing'])
    if (!has(c, p)) await step(`grant ${c}/${p}`, () => call('POST', '/consents', { customerId: c, purposeId: p, channel: 'app' }));

  console.log('\n2. Withdrawals: shows per-system tasks, retained records, residual data scans');
  await step('C101 withdraws marketing', () => call('POST', '/consents/withdraw', { customerId: 'C101', purposeId: 'marketing' }));
  await step('C102 withdraws credit', () => call('POST', '/consents/withdraw', { customerId: 'C102', purposeId: 'credit' }));
  await step('C104 withdraws marketing', () => call('POST', '/consents/withdraw', { customerId: 'C104', purposeId: 'marketing' }));

  console.log('\n3. Consent checks: produce allowed and denied decisions');
  for (const [c, p] of [['C100', 'loan'], ['C100', 'marketing'], ['C101', 'marketing'], ['C102', 'credit'], ['C105', 'credit'], ['C109', 'marketing']])
    await step(`check ${c}/${p}`, async () => { const d = await call('POST', '/consent/check', { customerId: c, purposeId: p }); console.log('       ->', JSON.stringify(d)); });

  console.log('\n4. Data inventory: assign a purpose to one unmapped store, leave the rest unmapped');
  await step('assign legacy PAN data to KYC', () => call('POST', '/discovery/dsc1/assign', { purposeId: 'kyc' }));

  console.log('\n5. Privacy requests: every type, mixed urgency');
  await step('access C100 (web)', () => call('POST', '/requests', { customerId: 'C100', type: 'access', channel: 'web' }));
  await step('correction C107 (app)', () => call('POST', '/requests', { customerId: 'C107', type: 'correction', channel: 'app', note: 'Address changed' }));
  await step('erasure C108 (email)', () => call('POST', '/requests', { customerId: 'C108', type: 'erasure', channel: 'email' }));
  await step('grievance C109 (sms)', () => call('POST', '/requests', { customerId: 'C109', type: 'grievance', channel: 'sms', note: 'Received marketing SMS after opting out' }));
  const reqs = await call('GET', '/requests');
  const r104 = reqs.find(r => r.customerId === 'C104' && r.type === 'access');
  if (r104) for (let i = 0; i < 3; i++) await step(`advance access request ${r104.id}`, () => call('POST', `/requests/${r104.id}/advance`));
  const e103 = reqs.find(r => r.customerId === 'C103' && r.type === 'erasure');
  if (e103) for (let i = 0; i < 3; i++) await step(`advance C103 erasure (legal hold should keep records)`, () => call('POST', `/requests/${e103.id}/advance`));

  console.log('\n6. Legal holds');
  await step('hold on C106 (court order)', () => call('POST', '/holds', { customerId: 'C106', type: 'legal', reason: 'Court order pending: loan dispute' }));

  console.log('\n7. Vendors: one high risk (excess data, expired), one clean and freshly assessed');
  await step('add Collections Agency (Demo)', () => call('POST', '/vendors', { name: 'Collections Agency (Demo)', dataShared: 'name,phone,pan,income', purposeIds: 'servicing' }));
  const v = await step('add Address Verification (Demo)', () => call('POST', '/vendors', { name: 'Address Verification (Demo)', dataShared: 'name,address', purposeIds: 'loan' }));
  if (v) await step('assess Address Verification: score 88', () => call('POST', `/vendors/${v.id}/assess`, { score: 88, months: 12 }));
  const vs = await call('GET', '/vendors');
  const weak = vs.find(x => x.daysToExpiry < 0 && x.id !== (v && v.id));
  if (weak) await step(`assess ${weak.name}: score 52 (weak)`, () => call('POST', `/vendors/${weak.id}/assess`, { score: 52, months: 6 }));

  console.log('\n8. Incident: a second breach with a different vendor');
  await step('incident: SMS provider log leak', () => call('POST', '/incidents', { title: 'SMS gateway log leak', vendorId: 'v1', categories: 'name,phone', affected: 540, owner: 'Security team' }));

  console.log('\n9. Digital lending demo: run the full simulated journey');
  await step('reset lending events', () => call('POST', '/lending/demo/reset'));
  await step('run complete loan journey', () => call('POST', '/lending/demo/run'));

  console.log('\nDone. Open the dashboard (#overview, #dataflows, #journey, #requests, #vendors, #audit).');
})().catch(e => { console.error('Seed failed. Is the server running at', BASE, '?', e.message); process.exit(1); });
