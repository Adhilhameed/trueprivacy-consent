/**
 * Shared UI helpers reusing TruePrivacy's existing design tokens and CSS classes.
 */

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const pill = (cls, text) => `<span class="pill ${cls || ''}">${esc(text)}</span>`;

export const ago = (iso) => {
  if (!iso) return 'Never';
  const diff = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return `${Math.max(0, diff)}s ago`;
  if (diff < 3600) return `${Math.round(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
};

export const formatBasis = (b) =>
  ({
    consent: 'Consent',
    contract: 'Contract',
    legal_obligation: 'Legal obligation',
    legitimate_interest: 'Legitimate interest',
    none: 'No approved basis',
  }[b] || b || 'None');

export const deadlinePill = (iso) => {
  const ms = new Date(iso).getTime() - Date.now();
  const h = Math.round(ms / 36e5);
  if (ms < 0) return pill('bad', `${Math.ceil(-ms / 864e5)}d overdue`);
  return h < 72 ? pill(h < 24 ? 'bad' : 'warn', `${h}h left`) : pill('ok', `${Math.round(h / 24)}d left`);
};

export const riskBadge = (r) => {
  const map = { high: 'bad', medium: 'warn', low: 'ok' };
  return pill(map[r] || '', r || 'unknown');
};

export const verificationBadge = (v) => {
  if (v === 'Verified') return pill('ok', 'Verified');
  if (v === 'Pending review') return pill('warn', 'Pending review');
  return pill('bad', v || 'Unverified');
};

export const selectBox = (id, items, placeholder = '', selectedVal = '', attrs = '') =>
  `<select id="${esc(id)}" aria-label="${esc(placeholder || id)}" ${attrs}>${
    placeholder ? `<option value="">${esc(placeholder)}</option>` : ''
  }${items
    .map(
      (i) =>
        `<option value="${esc(i.id)}"${String(i.id) === String(selectedVal) ? ' selected' : ''}>${esc(
          i.name
        )}</option>`
    )
    .join('')}</select>`;

export function showToast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 2800);
}

export function kvRow(k, vHtml) {
  return `<div class="lgk"><span class="mute" style="white-space:nowrap">${esc(k)}</span><span style="text-align:right">${vHtml}</span></div>`;
}

export function chipList(items, cls = '') {
  if (!items || items.length === 0) return '<span class="mute">None</span>';
  return items.map((c) => `<span class="pill ${cls}" style="margin:0 4px 4px 0">${esc(c)}</span>`).join('');
}
