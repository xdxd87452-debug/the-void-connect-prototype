import { esc } from './dom.js';

const TONES = {
  ACTIVE: 'success', APPROVED: 'success', SETTLED: 'success', SUCCEEDED: 'success',
  PAID: 'success', PROVIDER_VERIFIED: 'success', COMPLETED: 'success',
  PENDING: 'warning', AWAITING_PAYMENT: 'warning', PROCESSING: 'warning',
  MERCHANT_CONFIRMED: 'warning', ACCRUED: 'warning', INVOICED: 'warning',
  PARTIALLY_REFUNDED: 'warning', PARTIALLY_REVERSED: 'warning', DRAFT: 'neutral',
  ADJUSTED: 'warning', CREDITED: 'info', APPLIED: 'success', OPEN: 'warning',
  RECONCILIATION_REQUIRED: 'danger', FAILED: 'danger', CANCELLED: 'danger',
  EXPIRED: 'danger', REVOKED: 'danger', REJECTED: 'danger', DISPUTED: 'danger',
  REFUNDED: 'danger', REVERSED: 'danger', UNVERIFIED: 'neutral',
  UNSPECIFIED: 'neutral', PLATFORM: 'info', MERCHANT: 'info', CUSTOMER: 'info',
  SHARED: 'info', CART: 'info', QUICK_CHARGE: 'info',
  MODE_1_SPLIT: 'info', MODE_2_DIRECT: 'info',
  PARTNER_OVERRIDE: 'info', CATEGORY_RATE: 'info', GLOBAL_DEFAULT: 'neutral',
  PRODUCT: 'neutral', SERVICE: 'neutral',
};

const GLYPHS = {
  success: '✓', warning: '◷', danger: '!', info: '◆', neutral: '—',
};

export function statusBadge(status, label = null) {
  const text = label ?? String(status ?? 'UNKNOWN');
  const tone = TONES[String(status)] ?? 'neutral';
  const glyph = GLYPHS[tone];
  return `<span class="badge badge--${tone}"><span class="badge__glyph" aria-hidden="true">${glyph}</span>${esc(text)}</span>`;
}

export function badgePair(label, status) {
  return `<div class="badge-pair"><span class="badge-pair__label">${esc(label)}</span>${statusBadge(status)}</div>`;
}

export function providerFeeBadge(bearer) {
  return statusBadge(bearer ?? 'UNSPECIFIED', `Fee: ${bearer ?? 'UNSPECIFIED'}`);
}

export function commissionBadge(status) {
  return statusBadge(status, `Commission: ${status}`);
}

export function allocationBadge(allocation) {
  const suffix = allocation.allocationStatus === 'SETTLED' ? ` · ${allocation.actualAmountMinor}` : '';
  return statusBadge(allocation.allocationStatus, `${allocation.beneficiaryType} allocation${suffix}`);
}
