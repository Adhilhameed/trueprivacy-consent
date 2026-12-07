/**
 * Consent Management & Lineage Impact Simulation service.
 */

import {
  getState,
  updateState,
  uid,
  nowIso,
  assertRequired,
  appendAudit,
  cloneValue,
} from './store.js';
import { computeNodeTrace } from './lineageService.js';
import { triggerMatchingWorkflowsInDraft } from './workflowService.js';

export const NOTICE_LANGUAGES = [
  { code: 'en', name: 'English', noticeTitle: 'DPDP Section 6 Itemized Privacy Notice', permissionsTitle: 'My Permissions', allowLabel: 'Allow', withdrawLabel: 'Withdraw', requiredLabel: 'Required', allowedLabel: 'Allowed', deniedLabel: 'Not allowed', requestTitle: 'Exercise Data Principal Rights' },
  { code: 'hi', name: 'हिन्दी (Hindi)', noticeTitle: 'DPDP धारा 6 मदवार गोपनीयता सूचना', permissionsTitle: 'मेरी सहमति और अनुमतियाँ', allowLabel: 'अनुमति दें', withdrawLabel: 'वापस लें', requiredLabel: 'अनिवार्य', allowedLabel: 'अनुमत', deniedLabel: 'अस्वीकृत', requestTitle: 'डेटा अधिकार अनुरोध सबमिट करें' },
  { code: 'ta', name: 'தமிழ் (Tamil)', noticeTitle: 'DPDP பிரிவு 6 தனியுரிமை அறிவிப்பு', permissionsTitle: 'எனது அனுமதிகள்', allowLabel: 'அனுமதி', withdrawLabel: 'திரும்பப் பெறு', requiredLabel: 'தேவையானது', allowedLabel: 'அனுமதிக்கப்பட்டது', deniedLabel: 'அனுமதியில்லை', requestTitle: 'தரவு உரிமை கோரிக்கை' },
  { code: 'te', name: 'తెలుగు (Telugu)', noticeTitle: 'DPDP సెక్షన్ 6 గోప్యతా నోటీసు', permissionsTitle: 'నా అనుమతులు', allowLabel: 'అనుమతించు', withdrawLabel: 'ఉపసంహరించు', requiredLabel: 'తప్పనిసరి', allowedLabel: 'అనుమతించబడింది', deniedLabel: 'అనుమతి లేదు', requestTitle: 'డేటా హక్కుల అభ్యర్థన' },
  { code: 'kn', name: 'ಕನ್ನಡ (Kannada)', noticeTitle: 'DPDP ವಿಭಾಗ 6 ಗೌಪ್ಯತಾ ಸೂಚನೆ', permissionsTitle: 'ನನ್ನ ಅನುಮತಿಗಳು', allowLabel: 'ಅನುಮತಿಸಿ', withdrawLabel: 'ಹಿಂಪಡೆಯಿರಿ', requiredLabel: 'ಅಗತ್ಯವಿದೆ', allowedLabel: 'ಅನುಮತಿಸಲಾಗಿದೆ', deniedLabel: 'ಅನುಮತಿ ಇಲ್ಲ', requestTitle: 'ಡೇಟಾ ಹಕ್ಕುಗಳ ವಿನಂತಿ' },
  { code: 'mr', name: 'मराठी (Marathi)', noticeTitle: 'DPDP कलम 6 गोपनीयता सूचना', permissionsTitle: 'माझ्या परवानग्या', allowLabel: 'परवानगी द्या', withdrawLabel: 'मागे घ्या', requiredLabel: 'आवश्यक', allowedLabel: 'परवानगी आहे', deniedLabel: 'परवानगी नाही', requestTitle: 'डेटा हक्क विनंती' },
  { code: 'bn', name: 'বাংলা (Bengali)', noticeTitle: 'DPDP ধারা ৬ গোপনীয়তা বিজ্ঞপ্তি', permissionsTitle: 'আমার অনুমতিসমূহ', allowLabel: 'অনুমতি দিন', withdrawLabel: 'প্রত্যাহার করুন', requiredLabel: 'আবশ্যক', allowedLabel: 'অনুমোদিত', deniedLabel: 'অনুমোদিত নয়', requestTitle: 'ডেটা অধিকার অনুরোধ' },
];

export function computeArtifactHash(payloadStr) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payloadStr.length; i++) {
    const c = payloadStr.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `dpdp-sha256sim-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function buildConsentArtifact(consentRec, customer, activity) {
  const lang = NOTICE_LANGUAGES.find((l) => l.code === (consentRec.language || 'en')) || NOTICE_LANGUAGES[0];
  const core = {
    artifactId: `ART-${consentRec.id}`,
    standard: 'India DPDP Act 2023 · Section 6',
    dataFiduciary: 'TruePrivacy / FinTrust Workspace',
    dataPrincipal: {
      id: consentRec.customerId,
      name: customer?.name || consentRec.customerId,
      email: customer?.email || null,
    },
    itemizedPurpose: {
      id: consentRec.purposeId,
      name: activity?.name || consentRec.purposeName || consentRec.purposeId,
      description: activity?.purpose || '',
      legalBasis: activity?.legalBasis || 'consent',
      dataCategories: activity?.dataCategories || [],
    },
    notice: {
      version: `v${consentRec.version || 1}`,
      languageCode: lang.code,
      languageName: lang.name,
      noticeHeading: lang.noticeTitle,
    },
    status: consentRec.status,
    channel: consentRec.channel,
    timestamp: consentRec.at,
  };
  return {
    ...core,
    verificationHash: consentRec.artifactHash || computeArtifactHash(JSON.stringify(core)),
  };
}

export async function getConsentArtifact(consentId) {
  const s = await getState();
  const c = s.consents.find((x) => x.id === consentId);
  if (!c) throw new Error('Consent record not found');
  const cust = s.customers.find((x) => x.id === c.customerId);
  const pa = s.processingActivities.find((x) => x.id === c.purposeId);
  return buildConsentArtifact(c, cust, pa);
}

export async function listCustomers() {
  const s = await getState();
  return cloneValue(s.customers);
}

export async function listConsents(customerId = '') {
  const s = await getState();
  return cloneValue(
    s.consents.filter((c) => !customerId || c.customerId === customerId)
  );
}

export async function listWithdrawals() {
  const s = await getState();
  return cloneValue(s.withdrawals);
}

export async function checkConsent(customerId, purposeId) {
  assertRequired(customerId, 'Customer');
  assertRequired(purposeId, 'Purpose / Activity');

  return updateState((draft) => {
    const cust = draft.customers.find((c) => c.id === customerId);
    if (!cust) throw new Error('Unknown customer');
    const pa = draft.processingActivities.find((p) => p.id === purposeId);
    if (!pa) throw new Error('Unknown processing activity');

    let decision;
    if (pa.legalBasis !== 'consent') {
      decision = {
        allowed: true,
        reason: `legal_basis_${pa.legalBasis}`,
        legal_basis: pa.legalBasis,
      };
    } else {
      const active = draft.consents.find(
        (c) => c.customerId === customerId && c.purposeId === purposeId && c.status === 'granted'
      );
      if (active) {
        decision = {
          allowed: true,
          reason: 'consent_granted',
          legal_basis: 'consent',
        };
      } else {
        const prior = draft.consents.some(
          (c) => c.customerId === customerId && c.purposeId === purposeId
        );
        decision = {
          allowed: false,
          reason: prior ? 'withdrawn' : 'no_consent',
          legal_basis: null,
        };
      }
    }

    draft.stats.checks += 1;
    if (!decision.allowed) draft.stats.denied += 1;

    return {
      ...decision,
      purpose: purposeId,
      purpose_name: pa.name,
      customer_id: customerId,
      decision_id: uid('dec'),
      decided_at: nowIso(),
      simulated: true,
    };
  });
}

export async function grantConsent(customerId, purposeId, channel = 'dashboard', language = 'en') {
  assertRequired(customerId, 'Customer');
  assertRequired(purposeId, 'Purpose / Activity');

  return updateState((draft) => {
    const cust = draft.customers.find((c) => c.id === customerId);
    if (!cust) throw new Error('Unknown customer');
    const pa = draft.processingActivities.find((p) => p.id === purposeId);
    if (!pa) throw new Error('Unknown processing activity');

    const existing = draft.consents.find(
      (c) => c.customerId === customerId && c.purposeId === purposeId
    );

    const ts = nowIso();
    let record;
    if (existing) {
      existing.status = 'granted';
      existing.version = pa.version;
      existing.channel = channel;
      existing.language = language;
      existing.at = ts;
      existing.artifactHash = computeArtifactHash(`${existing.id}|${customerId}|${purposeId}|granted|${ts}|${language}`);
      record = existing;
    } else {
      const cid = uid('cns');
      record = {
        id: cid,
        customerId,
        purposeId,
        purposeName: pa.name,
        status: 'granted',
        version: pa.version,
        channel,
        language,
        at: ts,
        artifactHash: computeArtifactHash(`${cid}|${customerId}|${purposeId}|granted|${ts}|${language}`),
      };
      draft.consents.push(record);
    }

    appendAudit(draft, 'consent.granted', `${cust.name} (${customerId}) / ${pa.name} [${language}]`);
    return cloneValue(record);
  });
}

/**
 * Simulates consent withdrawal without automatically deleting records.
 * Traces affected flows, CRM/marketing/external vendors, and triggers matching workflows.
 */
export async function withdrawConsent(customerId, purposeId) {
  assertRequired(customerId, 'Customer');
  assertRequired(purposeId, 'Purpose / Activity');

  return updateState((draft) => {
    const cust = draft.customers.find((c) => c.id === customerId);
    if (!cust) throw new Error('Unknown customer');
    const pa = draft.processingActivities.find((p) => p.id === purposeId);
    if (!pa) throw new Error('Unknown processing activity');
    if (pa.legalBasis !== 'consent') {
      throw new Error(`"${pa.name}" uses legal basis "${pa.legalBasis}" and cannot be withdrawn via consent`);
    }

    const active = draft.consents.find(
      (c) => c.customerId === customerId && c.purposeId === purposeId && c.status === 'granted'
    );
    if (!active) {
      throw new Error(`No active consent found for ${cust.name} on "${pa.name}"`);
    }

    // 1. Update consent status to withdrawn (records are NOT automatically deleted)
    active.status = 'withdrawn';
    active.at = nowIso();
    active.artifactHash = computeArtifactHash(`${active.id}|${customerId}|${purposeId}|withdrawn|${active.at}`);

    // 2. Find directly associated flows and downstream assets/vendors
    const directFlows = draft.dataFlows.filter((f) => f.processingActivityId === pa.id);
    const simpleEdges = draft.dataFlows.map((f) => ({ from: f.sourceSystemId, to: f.destinationSystemId }));

    const affectedAssetIds = new Set();
    directFlows.forEach((f) => {
      affectedAssetIds.add(f.sourceSystemId);
      affectedAssetIds.add(f.destinationSystemId);
      const trace = computeNodeTrace(simpleEdges, f.destinationSystemId);
      trace.downstream.forEach((nid) => affectedAssetIds.add(nid));
    });

    const affectedAssets = draft.assets.filter((a) => affectedAssetIds.has(a.id));
    const affectedVendors = draft.vendors.filter(
      (v) =>
        (v.purposeIds || []).includes(pa.id) ||
        affectedAssets.some((a) => a.vendorId === v.id)
    );

    const hasHold = draft.holds.some((h) => h.customerId === customerId);

    // Build per-asset tasks (respecting retainSystems and legal holds, never auto-deleting)
    const tasks = affectedAssets
      .filter((a) => a.lineageColumn !== 'collection')
      .map((a) => {
        const retainRule = pa.retainSystems?.[a.id];
        if (hasHold) {
          return {
            id: uid('tsk'),
            systemId: a.id,
            systemName: a.name,
            status: 'retained',
            verification: 'verified',
            reason: 'Active legal hold prevents deletion; processing paused',
            updatedAt: nowIso(),
          };
        }
        if (retainRule) {
          return {
            id: uid('tsk'),
            systemId: a.id,
            systemName: a.name,
            status: 'retained',
            verification: 'verified',
            reason: retainRule,
            updatedAt: nowIso(),
          };
        }
        const vendor = a.vendorId ? draft.vendors.find((v) => v.id === a.vendorId) : null;
        return {
          id: uid('tsk'),
          systemId: a.id,
          systemName: a.name,
          status: vendor && !vendor.connected ? 'failed' : 'acknowledged',
          verification: 'pending_review',
          reason:
            vendor && !vendor.connected
              ? 'External vendor has no API connector — manual stop notice required'
              : 'Stop-processing signal sent (records preserved pending retention review)',
          updatedAt: nowIso(),
        };
      });

    // 3. Trigger matching "Consent withdrawn" custom workflows
    const wfExecutions = triggerMatchingWorkflowsInDraft(draft, 'Consent withdrawn', {
      customerId,
      processingActivityId: pa.id,
      purposeName: pa.name,
      downstreamNames: affectedAssets.map((a) => a.name),
      externalVendors: affectedVendors,
      hasLegalHold: hasHold,
      consentRequired: true,
      isHighRisk: directFlows.some((f) => f.riskLevel === 'high'),
      summary: `${cust.name} withdrew consent for "${pa.name}" (${directFlows.length} flows, ${affectedVendors.length} vendors)`,
    });

    const withdrawal = {
      id: uid('wd'),
      customerId,
      customerName: cust.name,
      purposeId: pa.id,
      purposeName: pa.name,
      createdAt: nowIso(),
      autoDeleted: false,
      note: 'Consent marked withdrawn. Customer records are preserved (not automatically deleted) while downstream stop-processing workflows execute.',
      impactedFlows: directFlows.map((f) => ({
        id: f.id,
        sourceName: draft.assets.find((a) => a.id === f.sourceSystemId)?.name || f.sourceSystemId,
        destinationName: draft.assets.find((a) => a.id === f.destinationSystemId)?.name || f.destinationSystemId,
        classification: f.classification,
        transferMethod: f.transferMethod,
      })),
      impactedAssets: affectedAssets.map((a) => ({ id: a.id, name: a.name, classification: a.classification })),
      impactedVendors: affectedVendors.map((v) => ({ id: v.id, name: v.name, connected: v.connected })),
      tasks,
      workflowExecutions: wfExecutions.map((e) => ({
        id: e.id,
        workflowName: e.workflowName,
        result: e.result,
        failureReason: e.failureReason,
        steps: e.steps,
      })),
    };

    draft.withdrawals.unshift(withdrawal);
    appendAudit(
      draft,
      'consent.withdrawn',
      `${cust.name} (${customerId}) withdrew "${pa.name}" -> ${withdrawal.impactedFlows.length} flows & ${withdrawal.impactedVendors.length} vendors impacted (no auto-delete)`
    );

    return cloneValue(withdrawal);
  });
}

export async function retryWithdrawalTask(withdrawalId, taskId) {
  return updateState((draft) => {
    const wd = draft.withdrawals.find((w) => w.id === withdrawalId);
    if (!wd) throw new Error('Withdrawal not found');
    const task = wd.tasks.find((t) => t.id === taskId);
    if (!task) throw new Error('Task not found');
    task.status = 'acknowledged';
    task.verification = 'verified';
    task.reason = 'Simulated manual verification / retry acknowledged';
    task.updatedAt = nowIso();
    appendAudit(draft, 'withdrawal.retry', `${wd.id} -> ${task.systemName}`);
    return cloneValue(task);
  });
}

export async function getConsentPurposeSummary() {
  const s = await getState();
  const consentActivities = s.processingActivities.filter((p) => p.legalBasis === 'consent');
  return consentActivities.map((pa) => {
    const granted = s.consents.filter((c) => c.purposeId === pa.id && c.status === 'granted').length;
    const withdrawn = s.consents.filter((c) => c.purposeId === pa.id && c.status === 'withdrawn').length;
    const linkedFlows = s.dataFlows.filter((f) => f.processingActivityId === pa.id);
    const pct = s.customers.length ? Math.round((granted / s.customers.length) * 100) : 0;
    return {
      purposeId: pa.id,
      name: pa.name,
      granted,
      withdrawn,
      totalCustomers: s.customers.length,
      pct,
      flowCount: linkedFlows.length,
      flows: linkedFlows.map((f) => ({
        id: f.id,
        label: `${s.assets.find((a) => a.id === f.sourceSystemId)?.name || f.sourceSystemId} → ${s.assets.find((a) => a.id === f.destinationSystemId)?.name || f.destinationSystemId}`,
        classification: f.classification,
      })),
    };
  });
}
