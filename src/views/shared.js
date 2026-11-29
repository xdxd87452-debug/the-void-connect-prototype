import {
  findApplicableOffer,
  formatMoney,
  formatRate,
  moneyToBigInt,
  quoteCart,
  resolveOfferDiscount,
} from '../calculator.js';
import { esc } from '../components/dom.js';
import { statusBadge } from '../components/status-badges.js';
import {
  byId,
  getBusiness,
  getMembershipEntitlement,
  resolveRateForLine,
} from '../state.js';

export function pageHead(title, subtitle = '', actions = '') {
  return `
    <div class="page__head">
      <div>
        <h1 class="page__title">${esc(title)}</h1>
        ${subtitle ? `<p class="page__subtitle">${esc(subtitle)}</p>` : ''}
      </div>
      ${actions ? `<div class="page__actions">${actions}</div>` : ''}
    </div>
  `;
}

export function metric(label, value, hint = '', variant = '') {
  return `
    <div class="metric ${variant ? `metric--${variant}` : ''}">
      <span class="metric__label">${esc(label)}</span>
      <span class="metric__value tabular">${esc(value)}</span>
      ${hint ? `<span class="metric__hint">${esc(hint)}</span>` : ''}
    </div>
  `;
}

export function money(state, value) {
  return formatMoney(value, state.config.currency);
}

/**
 * Distinct-line breakdown used by checkout and Quick Charge. Provider fees are
 * shown separately and never folded into the 90/10 beneficiary split.
 */
export function breakdown(state, totals, options = {}) {
  const {
    providerFeeMinor = '0',
    providerFeeBearer = 'UNSPECIFIED',
    showCommission = true,
  } = options;
  const m = (v) => money(state, v);
  return `
    <div class="breakdown">
      <div class="breakdown__row"><span>Subtotal</span><strong>${m(totals.subtotalMinor)}</strong></div>
      <div class="breakdown__row breakdown__row--discount"><span>Member offer discount</span><strong>−${m(totals.memberDiscountMinor)}</strong></div>
      <div class="breakdown__row"><span>Provider fee <span class="mini-label">(${esc(providerFeeBearer)})</span></span><strong>${m(providerFeeMinor)}</strong></div>
      <div class="breakdown__total"><span>Customer payable</span><strong>${m(totals.customerPayableMinor)}</strong></div>
      ${showCommission ? `
        <div class="breakdown__sub">
          <div class="breakdown__row"><span>Commission base <span class="mini-label">provisional</span></span><strong>${m(totals.commissionBaseMinor)}</strong></div>
          <div class="breakdown__row"><span>Void commission</span><strong>${m(totals.commissionMinor)}</strong></div>
          <div class="breakdown__row"><span>Merchant allocation</span><strong>${m(totals.merchantNetMinor)}</strong></div>
        </div>
      ` : ''}
    </div>
    <p class="policy-note">Commission base = subtotal − member discount, excluding taxes and tips. Provisional demo policy, not an approved contractual or tax policy.</p>
  `;
}

/** Build quoted cart lines with member offers and rate snapshots applied. */
export function prepareCartQuote(state, member, options = {}) {
  const { applyOffers = true } = options;
  const cart = state.cart;
  if (!cart.length) return null;
  const usedFixedOffers = new Set();
  const appliedOffers = [];
  // Tier alone is not enough: member + membership + validity dates all matter.
  const entitlement = getMembershipEntitlement(state, member?.id ?? null);
  const eligibleTierId = entitlement.offersEligible ? member?.tierId ?? null : null;

  const lines = cart.map((entry) => {
    const item = byId(state.catalogItems, entry.catalogItemId);
    const lineSubtotal = (
      moneyToBigInt(entry.unitPriceMinor) * moneyToBigInt(entry.quantity)
    ).toString();
    const offer = findApplicableOffer({
      offers: state.memberOffers,
      businessId: entry.businessId,
      tierId: eligibleTierId,
      catalogItemId: entry.catalogItemId,
    });
    let lineDiscountMinor = '0';
    if (offer && applyOffers) {
      const skipFixed = offer.discountType === 'FIXED' && usedFixedOffers.has(offer.id);
      const discount = resolveOfferDiscount({
        offer,
        tierId: eligibleTierId,
        context: 'CART',
        amountMinor: lineSubtotal,
        catalogItemId: entry.catalogItemId,
      });
      if (!skipFixed && discount !== '0') {
        lineDiscountMinor = discount;
        if (offer.discountType === 'FIXED') usedFixedOffers.add(offer.id);
        appliedOffers.push(offer.label);
      }
    }
    const rate = resolveRateForLine(state, {
      businessId: entry.businessId,
      commissionCategoryId: item?.commissionCategoryId ?? null,
    });
    return {
      catalogItemId: entry.catalogItemId,
      itemNameSnapshot: entry.itemNameSnapshot,
      quantity: entry.quantity,
      unitPriceMinor: entry.unitPriceMinor,
      lineDiscountMinor,
      commissionCategoryIdSnapshot: item?.commissionCategoryId ?? null,
      rateBpsSnapshot: rate.rateBps,
      rateSourceSnapshot: rate.rateSource,
    };
  });

  return {
    quote: quoteCart({ lines }),
    lines,
    businessId: cart[0].businessId,
    appliedOffers,
    entitlement,
  };
}

export function rateBadge(source, rateBps) {
  return statusBadge(source, `${formatRate(rateBps)} · ${source.replaceAll('_', ' ').toLowerCase()}`);
}

export function offerSummary(state, offer) {
  const value = offer.discountType === 'PERCENT'
    ? formatRate(offer.discountBps)
    : money(state, offer.discountValueMinor);
  return `${esc(offer.label)} (${esc(value)}${offer.quickChargeEligible ? ', POS eligible' : ''})`;
}

export function businessTag(state, businessId) {
  const business = getBusiness(state, businessId);
  return esc(business?.name ?? '—');
}

export function actionLink(role, view, label, params = []) {
  const path = `#/${role}/${view}${params.length ? `/${params.join('/')}` : ''}`;
  return `<a class="button button--ghost button--small" href="${esc(path)}">${esc(label)}</a>`;
}
