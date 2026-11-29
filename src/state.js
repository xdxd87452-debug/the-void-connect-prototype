import {
  aggregateAssessment,
  assertRateBps,
  buildAssessmentLine,
  calculateCommission,
  createIdempotencyKey,
  deriveCommissionStatus,
  moneyToBigInt,
  planRefund,
  quoteCart,
  RATE_SOURCE,
  resolveCommissionRate,
  sumMoney,
} from './calculator.js';
import { createSeedState, SEED_VERSION } from './mock-data.js';

export const STORAGE_KEY = 'void-connect-prototype-state-v1';

/* ------------------------------------------------------------------ */
/* Persistence                                                          */
/* ------------------------------------------------------------------ */

export function loadState() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return createSeedState();
    const parsed = JSON.parse(raw);
    const required = [
      'members', 'memberships', 'membershipCards', 'qrTokens', 'businesses',
      'catalogItems', 'orders', 'payments', 'commissionAssessments',
      'commissionAssessmentLines', 'memberOffers',
    ];
    if (parsed?.version !== SEED_VERSION || required.some((key) => !Array.isArray(parsed[key]))) {
      return createSeedState();
    }
    // Forward-compatible normalization for states persisted before invoice
    // adjustments / merchant credit notes existed.
    if (!Array.isArray(parsed.merchantInvoices)) parsed.merchantInvoices = [];
    if (!Array.isArray(parsed.invoiceAdjustments)) parsed.invoiceAdjustments = [];
    if (!Array.isArray(parsed.merchantCreditNotes)) parsed.merchantCreditNotes = [];
    parsed.merchantInvoices.forEach((invoice) => {
      if (invoice.adjustmentsMinor === undefined) invoice.adjustmentsMinor = '0';
      if (invoice.creditAppliedMinor === undefined) invoice.creditAppliedMinor = '0';
      if (invoice.amountDueMinor === undefined) invoice.amountDueMinor = invoice.totalCommissionMinor;
    });
    return parsed;
  } catch {
    // Private browsing / disabled storage: run in-memory with seed data.
    return createSeedState();
  }
}

export function saveState(state) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Persistence is a demo convenience; failure must not break the journey.
  }
}

export function resetDemoData() {
  const fresh = createSeedState();
  saveState(fresh);
  return fresh;
}

/* ------------------------------------------------------------------ */
/* Selectors                                                            */
/* ------------------------------------------------------------------ */

export const byId = (collection, id) => collection.find((item) => item.id === id) ?? null;
export const all = (collection) => collection;

export function getActiveMember(state) {
  return byId(state.members, state.activeMemberId) ?? state.members[0] ?? null;
}
export function getMemberTier(state, member) {
  return member ? byId(state.membershipTiers, member.tierId) : null;
}
export function getMembershipForMember(state, memberId) {
  return state.memberships.find((m) => m.memberId === memberId) ?? null;
}
export function getCardForMember(state, memberId) {
  return state.membershipCards.find((c) => c.memberId === memberId) ?? null;
}
export function getActiveQrToken(state, cardId) {
  return state.qrTokens.find((t) => t.cardId === cardId && t.status === 'ACTIVE') ?? null;
}
export function getBusiness(state, id) {
  return byId(state.businesses, id);
}
export function getBusinessCategory(state, id) {
  return byId(state.businessCategories, id);
}
export function getCommissionCategory(state, id) {
  return byId(state.commissionCategories, id);
}
export function getOrder(state, id) {
  return byId(state.orders, id);
}
export function getPayment(state, id) {
  return byId(state.payments, id);
}
export function getPaymentForOrder(state, orderId) {
  // Prefer the successful capture when an order has multiple attempts.
  return state.payments.find((p) => p.orderId === orderId && p.paymentStatus === 'SUCCEEDED')
    ?? state.payments.find((p) => p.orderId === orderId)
    ?? null;
}
export function getSuccessfulPaymentForOrder(state, orderId) {
  return state.payments.find((p) => p.orderId === orderId && p.paymentStatus === 'SUCCEEDED') ?? null;
}
export function getAllocationsForPayment(state, paymentId) {
  return state.paymentAllocations.filter((a) => a.paymentId === paymentId);
}
export function getOrderItems(state, orderId) {
  return state.orderItems.filter((item) => item.orderId === orderId);
}
export function getAssessmentForOrder(state, orderId) {
  return state.commissionAssessments.find((a) => a.orderId === orderId) ?? null;
}
export function getAssessmentLines(state, assessmentId) {
  return state.commissionAssessmentLines.filter((l) => l.assessmentId === assessmentId);
}

/**
 * Commission summary derived from the child assessment lines. The parent
 * `commissionMinor` is the original gross amount; refunds only reduce
 * `remainingCommissionMinor` on the lines. Every invoice/receivable decision
 * must therefore use the remaining amount, never the original gross.
 */
export function getAssessmentCommissionSummary(state, assessment) {
  if (!assessment) {
    return {
      originalCommissionMinor: '0',
      reversedCommissionMinor: '0',
      remainingCommissionMinor: '0',
      fullyReversed: true,
    };
  }
  const lines = getAssessmentLines(state, assessment.id);
  if (!lines.length) {
    const original = moneyToBigInt(assessment.commissionMinor ?? '0');
    return {
      originalCommissionMinor: original.toString(),
      reversedCommissionMinor: '0',
      remainingCommissionMinor: original.toString(),
      fullyReversed: original === 0n,
    };
  }
  const original = sumMoney(lines.map((line) => line.originalCommissionMinor ?? line.commissionMinor ?? '0'));
  const reversed = sumMoney(lines.map((line) => line.cumulativeCommissionReversedMinor ?? '0'));
  const remaining = sumMoney(lines.map((line) => line.remainingCommissionMinor ?? line.commissionMinor ?? '0'));
  return {
    originalCommissionMinor: original,
    reversedCommissionMinor: reversed,
    remainingCommissionMinor: remaining,
    fullyReversed: moneyToBigInt(remaining) === 0n,
  };
}

export function getOpenMerchantCreditBalance(state, businessId = null) {
  const notes = state.merchantCreditNotes ?? [];
  return sumMoney(
    notes
      .filter((note) => note.status === 'OPEN' && (!businessId || note.businessId === businessId))
      .map((note) => note.remainingAmountMinor ?? note.amountMinor ?? '0'),
  );
}
export function getRefundsForPayment(state, paymentId) {
  return state.refunds.filter((r) => r.paymentId === paymentId);
}
export function getRefundLineAllocations(state, refundId) {
  return state.refundLineAllocations.filter((r) => r.refundId === refundId);
}
export function getOffersForBusiness(state, businessId) {
  return state.memberOffers.filter((o) => o.businessId === businessId);
}
export function getJournalsForOrder(state, orderId) {
  return state.ledgerJournals.filter((j) => j.orderId === orderId);
}

/**
 * Membership benefits require more than a matching tier:
 *  - Member status ACTIVE
 *  - Membership status ACTIVE
 *  - Today within [validFrom, validUntil]
 * Partner POS additionally requires an ACTIVE card and ACTIVE QR token.
 */
export function getMembershipEntitlement(state, memberId, options = {}) {
  const { requirePosVerification = false, now = new Date() } = options;
  const member = byId(state.members, memberId);
  const membership = member ? getMembershipForMember(state, memberId) : null;
  const card = member ? getCardForMember(state, memberId) : null;
  const token = card ? getActiveQrToken(state, card.id) : null;
  const today = now.toISOString().slice(0, 10);
  const memberActive = member?.status === 'ACTIVE';
  const membershipActive = membership?.status === 'ACTIVE';
  const dateValid = Boolean(
    membership &&
    (!membership.validFrom || today >= String(membership.validFrom)) &&
    (!membership.validUntil || today <= String(membership.validUntil)),
  );
  const entitlementActive = Boolean(memberActive && membershipActive && dateValid);
  const posVerificationActive = Boolean(
    entitlementActive && card?.status === 'ACTIVE' && token?.status === 'ACTIVE',
  );
  return {
    member,
    membership,
    card,
    token,
    tier: member ? getMemberTier(state, member) : null,
    memberActive,
    membershipActive,
    dateValid,
    entitlementActive,
    posVerificationActive,
    offersEligible: requirePosVerification ? posVerificationActive : entitlementActive,
    reasons: [
      !memberActive && 'member not active',
      !membershipActive && 'membership not active',
      !dateValid && 'membership not valid on current date',
      requirePosVerification && card?.status !== 'ACTIVE' && 'card not active',
      requirePosVerification && token?.status !== 'ACTIVE' && 'QR token not active',
    ].filter(Boolean),
  };
}

export function isMemberEntitled(state, memberId, options = {}) {
  return getMembershipEntitlement(state, memberId, options).offersEligible;
}

/** Membership status is distinct from card and QR token status. */
export function verificationSnapshot(state, memberId, options = {}) {
  const entitlement = getMembershipEntitlement(state, memberId, {
    requirePosVerification: true,
    ...options,
  });
  return {
    ...entitlement,
    canTransact: entitlement.posVerificationActive,
  };
}

/* ------------------------------------------------------------------ */
/* Identity / membership / card / QR lifecycles                         */
/* ------------------------------------------------------------------ */

function nextId(collection, prefix) {
  const max = collection.reduce((acc, item) => {
    const match = String(item.id).match(/-(\d+)$/);
    return match ? Math.max(acc, Number(match[1])) : acc;
  }, 0);
  return `${prefix}-${max + 1}`;
}

export function onboardMember(state, { name, email = '' }) {
  const cleanName = String(name ?? '').trim();
  if (!cleanName) throw new Error('Member name is required');
  const memberNumber = `VC-${String(128 + state.members.length).padStart(6, '0')}`;
  const member = {
    id: nextId(state.members, 'mem'),
    memberNumber,
    name: cleanName,
    email: String(email).trim(),
    tierId: 'tier-core',
    status: 'ACTIVE',
    joinedAt: new Date().toISOString(),
    note: 'Newly onboarded demo member — default Core tier, no assumed pricing.',
  };
  const membership = {
    id: nextId(state.memberships, 'membership'),
    memberId: member.id,
    tierId: 'tier-core',
    status: 'ACTIVE',
    validFrom: new Date().toISOString().slice(0, 10),
    validUntil: '2027-12-31',
  };
  const card = {
    id: nextId(state.membershipCards, 'card'),
    memberId: member.id,
    cardNumber: `${memberNumber}-${String(Math.floor(Math.random() * 9000) + 1000)}`,
    status: 'ACTIVE',
    issuedAt: new Date().toISOString(),
    revokedAt: null,
  };
  const token = {
    id: nextId(state.qrTokens, 'qr'),
    tokenId: `vq_${Math.random().toString(16).slice(2, 14).padEnd(12, '0')}`,
    cardId: card.id,
    status: 'ACTIVE',
    issuedAt: new Date().toISOString(),
    revokedAt: null,
  };
  state.members.push(member);
  state.memberships.push(membership);
  state.membershipCards.push(card);
  state.qrTokens.push(token);
  return member;
}

/** Revokes prior QR tokens for the card; membership and card are untouched. */
export function regenerateQrToken(state, cardId) {
  const card = byId(state.membershipCards, cardId);
  if (!card) throw new Error('Card not found');
  if (card.status !== 'ACTIVE') throw new Error('Cannot regenerate a QR token for a revoked card');
  const now = new Date().toISOString();
  state.qrTokens
    .filter((token) => token.cardId === cardId && token.status === 'ACTIVE')
    .forEach((token) => {
      token.status = 'REVOKED';
      token.revokedAt = now;
    });
  const token = {
    id: nextId(state.qrTokens, 'qr'),
    tokenId: `vq_${Math.random().toString(16).slice(2, 14).padEnd(12, '0')}`,
    cardId,
    status: 'ACTIVE',
    issuedAt: now,
    revokedAt: null,
  };
  state.qrTokens.push(token);
  return token;
}

/** Revokes card + active QR tokens. Membership remains in place. */
export function revokeCard(state, cardId) {
  const card = byId(state.membershipCards, cardId);
  if (!card) throw new Error('Card not found');
  const now = new Date().toISOString();
  card.status = 'REVOKED';
  card.revokedAt = now;
  state.qrTokens
    .filter((token) => token.cardId === cardId && token.status === 'ACTIVE')
    .forEach((token) => {
      token.status = 'REVOKED';
      token.revokedAt = now;
    });
  return card;
}

export function reactivateCard(state, cardId) {
  const card = byId(state.membershipCards, cardId);
  if (!card) throw new Error('Card not found');
  card.status = 'ACTIVE';
  card.revokedAt = null;
  regenerateQrToken(state, cardId);
  return card;
}

export function setMemberStatus(state, memberId, status) {
  const member = byId(state.members, memberId);
  if (!member) throw new Error('Member not found');
  member.status = status;
  return member;
}

export function setMembershipStatus(state, membershipId, status) {
  const membership = byId(state.memberships, membershipId);
  if (!membership) throw new Error('Membership not found');
  membership.status = status;
  return membership;
}

export function updateTier(state, tierId, patch) {
  const tier = byId(state.membershipTiers, tierId);
  if (!tier) throw new Error('Tier not found');
  Object.assign(tier, patch);
  return tier;
}

export function updateOffer(state, offerId, patch) {
  const offer = byId(state.memberOffers, offerId);
  if (!offer) throw new Error('Offer not found');
  const next = { ...offer, ...patch };
  if (next.discountType === 'PERCENT') assertRateBps(next.discountBps, 'percentage discount');
  Object.assign(offer, patch);
  return offer;
}

/* ------------------------------------------------------------------ */
/* Business network & commission configuration                          */
/* ------------------------------------------------------------------ */

export function updateBusiness(state, businessId, patch) {
  const business = getBusiness(state, businessId);
  if (!business) throw new Error('Business not found');
  if (Object.hasOwn(patch, 'customCommissionRateBps') && patch.customCommissionRateBps !== null) {
    if (patch.customCommissionRateBps !== '') {
      assertRateBps(patch.customCommissionRateBps, 'partner override');
    }
  }
  Object.assign(business, patch);
  return business;
}

export function reviewBusiness(state, businessId, decision) {
  const business = getBusiness(state, businessId);
  if (!business) throw new Error('Business not found');
  if (!['APPROVED', 'REJECTED'].includes(decision)) throw new Error('Invalid decision');
  business.status = decision;
  business.reviewedAt = new Date().toISOString();
  return business;
}

export function updateCommissionCategory(state, categoryId, rateBps) {
  const category = getCommissionCategory(state, categoryId);
  if (!category) throw new Error('Commission category not found');
  category.defaultCommissionRateBps = rateBps === '' || rateBps === null
    ? null
    : assertRateBps(rateBps, 'category rate').toString();
  return category;
}

export function setGlobalDefaultRate(state, rateBps) {
  state.config.globalDefaultRateBps = assertRateBps(rateBps, 'global default rate').toString();
  return state.config;
}

/* ------------------------------------------------------------------ */
/* Cart                                                                 */
/* ------------------------------------------------------------------ */

export function addToCart(state, catalogItemId, quantity = 1) {
  const item = byId(state.catalogItems, catalogItemId);
  const business = item ? getBusiness(state, item.businessId) : null;
  if (!item || business?.status !== 'APPROVED') throw new Error('Item is not available');
  // A single checkout belongs to one partner business.
  if (state.cart.length && state.cart[0].businessId !== item.businessId) state.cart = [];
  const existing = state.cart.find((entry) => entry.catalogItemId === catalogItemId);
  if (existing) existing.quantity = String(moneyToBigInt(existing.quantity) + moneyToBigInt(quantity));
  else {
    state.cart.push({
      id: nextId(state.cart, 'cart'),
      businessId: item.businessId,
      catalogItemId: item.id,
      itemNameSnapshot: item.name,
      quantity: String(quantity),
      unitPriceMinor: item.priceMinor,
      lineDiscountMinor: '0',
    });
  }
  return state.cart;
}

export function updateCartQuantity(state, cartId, quantity) {
  const entry = byId(state.cart, cartId);
  if (!entry) return state.cart;
  const qty = moneyToBigInt(quantity);
  if (qty <= 0n) state.cart = state.cart.filter((item) => item.id !== cartId);
  else entry.quantity = qty.toString();
  return state.cart;
}

export function clearCart(state) {
  state.cart = [];
  return state.cart;
}

/* ------------------------------------------------------------------ */
/* Order creation & payment capture                                     */
/* ------------------------------------------------------------------ */

function makeJournal(state, orderId, memo, debit, credits) {
  const postings = [{ account: debit.account, side: 'DEBIT', amountMinor: debit.amountMinor }];
  for (const credit of credits) postings.push({ ...credit, side: 'CREDIT' });
  const journal = {
    id: nextId(state.ledgerJournals, 'journal'),
    orderId,
    memo,
    createdAt: new Date().toISOString(),
    mark: 'SIMULATED_DEMO_ONLY',
    postings,
  };
  state.ledgerJournals.push(journal);
  return journal;
}

/**
 * Capture a transaction. Guarantees:
 *  - one idempotency key = one order / successful payment / assessment
 *  - at most one successful capture per order
 *  - no provider split allocations for MODE_2_DIRECT
 *  - rate snapshots fixed at creation
 */
export function submitTransaction(state, options) {
  const {
    intentKey = createIdempotencyKey('intent'),
    existingOrderId = null,
    orderKind = 'CART',
    memberId = null,
    businessId,
    mode = 'MODE_1_SPLIT',
    lines = [],
    description = '',
    providerFeeMinor = '0',
    providerFeeBearer = 'UNSPECIFIED',
    simulateMerchantAllocationFailure = false,
  } = options;

  const previous = state.idempotencyKeys[intentKey];
  if (previous?.orderId) {
    return {
      ok: true,
      reused: true,
      order: getOrder(state, previous.orderId),
      payment: previous.paymentId ? getPayment(state, previous.paymentId) : null,
    };
  }

  if (!lines.length) throw new Error('At least one line is required');
  const business = getBusiness(state, businessId);
  if (!business || business.status !== 'APPROVED') {
    throw new Error('Only approved partner businesses can transact');
  }

  let order = existingOrderId ? getOrder(state, existingOrderId) : null;
  if (order && getSuccessfulPaymentForOrder(state, order.id)) {
    return { ok: true, reused: true, order, payment: getSuccessfulPaymentForOrder(state, order.id) };
  }

  // A retry must reuse the frozen commercial contents of the draft. The caller
  // may resend lines, but they cannot silently change items, quantities,
  // discounts, rates, or the payable amount of an existing order.
  let effectiveLines = lines;
  if (order) {
    const requestedMember = memberId ?? null;
    const draftMember = order.memberId ?? null;
    if (businessId !== order.businessId || requestedMember !== draftMember) {
      throw new Error('Retry business/member does not match the existing draft order; start a new transaction');
    }
    effectiveLines = order.quoteLines ?? lines;
  }

  const quote = quoteCart({ lines: effectiveLines });
  if (order && moneyToBigInt(quote.customerPayableMinor) !== moneyToBigInt(order.customerPayableMinor)) {
    throw new Error('Retry cannot change the frozen customer payable amount; start a new transaction');
  }
  const now = new Date().toISOString();

  if (!order) {
    order = {
      id: nextId(state.orders, 'order'),
      displayId: `VC-${String(241 + state.orders.length).padStart(6, '0')}`,
      orderKind,
      memberId,
      businessId,
      subtotalMinor: quote.subtotalMinor,
      memberDiscountMinor: quote.memberDiscountMinor,
      commissionBaseMinor: quote.commissionBaseMinor,
      customerPayableMinor: quote.customerPayableMinor,
      orderStatus: 'AWAITING_PAYMENT',
      createdAt: now,
      idempotencyKey: intentKey,
      description,
      quoteLines: lines.map((line) => ({ ...line })),
    };
    state.orders.push(order);
  }

  // New order items only when the order was just created (no capture yet).
  if (getOrderItems(state, order.id).length === 0) {
    quote.lines.forEach((quoted, index) => {
      state.orderItems.push({
        id: `${order.id}-oi-${index}`,
        orderId: order.id,
        catalogItemId: quoted.catalogItemId,
        itemNameSnapshot: quoted.itemNameSnapshot,
        quantity: quoted.quantity,
        unitPriceMinor: quoted.unitPriceMinor,
        lineSubtotalMinor: quoted.lineSubtotalMinor,
        lineDiscountMinor: quoted.lineDiscountMinor,
        lineCommissionBaseMinor: quoted.lineCommissionBaseMinor,
      });
    });
  }
  const storedItems = getOrderItems(state, order.id);

  const verificationLevel = mode === 'MODE_1_SPLIT' ? 'PROVIDER_VERIFIED' : 'MERCHANT_CONFIRMED';
  const payment = {
    id: nextId(state.payments, 'pay'),
    orderId: order.id,
    paymentMode: mode,
    amountMinor: quote.customerPayableMinor,
    providerFeeMinor: String(providerFeeMinor),
    providerFeeBearer,
    verificationLevel,
    paymentStatus: 'SUCCEEDED',
    originalRefundableMinor: quote.customerPayableMinor,
    cumulativeRefundedMinor: '0',
    remainingRefundableMinor: quote.customerPayableMinor,
    createdAt: now,
  };
  state.payments.push(payment);
  state.paymentAttempts.push({
    id: nextId(state.paymentAttempts, 'attempt'),
    orderId: order.id,
    paymentId: payment.id,
    paymentMode: mode,
    outcome: 'SUCCEEDED',
    idempotencyKey: intentKey,
    createdAt: now,
  });

  let voidAllocationStatus = 'ACCRUED';
  if (mode === 'MODE_1_SPLIT') {
    // MODE_1 has exactly two independent beneficiary allocations. MODE_2 never
    // fabricates provider split rows.
    state.paymentAllocations.push({
      id: `${payment.id}-alloc-void`,
      paymentId: payment.id,
      beneficiaryType: 'VOID',
      expectedAmountMinor: quote.commissionMinor,
      actualAmountMinor: quote.commissionMinor,
      allocationStatus: 'SETTLED',
      failureReason: null,
      updatedAt: now,
    });
    state.paymentAllocations.push({
      id: `${payment.id}-alloc-merchant`,
      paymentId: payment.id,
      beneficiaryType: 'MERCHANT',
      expectedAmountMinor: quote.merchantNetMinor,
      actualAmountMinor: '0',
      allocationStatus: simulateMerchantAllocationFailure ? 'RECONCILIATION_REQUIRED' : 'SETTLED',
      failureReason: simulateMerchantAllocationFailure
        ? 'Provider failed to complete merchant allocation'
        : null,
      updatedAt: now,
    });
    voidAllocationStatus = 'PAID';
  }

  const assessment = {
    id: nextId(state.commissionAssessments, 'assessment'),
    orderId: order.id,
    paymentId: payment.id,
    businessId,
    commissionBaseMinor: quote.commissionBaseMinor,
    commissionMinor: quote.commissionMinor,
    merchantNetMinor: quote.merchantNetMinor,
    commissionStatus: mode === 'MODE_2_DIRECT' ? 'ACCRUED' : voidAllocationStatus,
    invoiceId: null,
    createdAt: now,
  };
  state.commissionAssessments.push(assessment);

  quote.lines.forEach((quoted, index) => {
    const storedLine = buildAssessmentLine({
      id: `${assessment.id}-line-${index}`,
      assessmentId: assessment.id,
      orderItemId: storedItems[index]?.id ?? null,
      commissionCategoryIdSnapshot: quoted.commissionCategoryIdSnapshot,
      rateBpsSnapshot: quoted.rateBpsSnapshot,
      rateSource: quoted.rateSourceSnapshot,
      commissionBaseMinor: quoted.lineCommissionBaseMinor,
    });
    state.commissionAssessmentLines.push(storedLine);
  });

  if (mode === 'MODE_1_SPLIT') {
    makeJournal(
      state,
      order.id,
      'Mode 1 split capture — simulated clearing',
      { account: 'Payment Clearing (simulated)', amountMinor: quote.customerPayableMinor },
      [
        { account: 'Void Commission Income', amountMinor: quote.commissionMinor },
        { account: 'Merchant Payable', amountMinor: quote.merchantNetMinor },
      ],
    );
  } else {
    makeJournal(
      state,
      order.id,
      'Mode 2 direct — merchant confirmation, commission receivable only',
      { account: 'Merchant Commission Receivable', amountMinor: quote.commissionMinor },
      [{ account: 'Void Commission Revenue', amountMinor: quote.commissionMinor }],
    );
  }

  order.orderStatus = 'PAID';
  state.idempotencyKeys[intentKey] = {
    status: 'SUCCEEDED',
    orderId: order.id,
    paymentId: payment.id,
    createdAt: now,
  };

  return { ok: true, reused: false, order, payment, assessment };
}

/** Simulated failed provider attempt. Creates no assessment, no settlement. */
export function recordFailedAttempt(state, { orderId, reason = 'Simulated provider decline' }) {
  const order = getOrder(state, orderId);
  if (!order) throw new Error('Order not found');
  if (getSuccessfulPaymentForOrder(state, orderId)) {
    throw new Error('Order already has a successful payment capture');
  }
  const now = new Date().toISOString();
  const payment = {
    id: nextId(state.payments, 'pay'),
    orderId,
    paymentMode: 'MODE_1_SPLIT',
    amountMinor: order.customerPayableMinor,
    providerFeeMinor: '0',
    providerFeeBearer: 'UNSPECIFIED',
    verificationLevel: 'UNVERIFIED',
    paymentStatus: 'FAILED',
    originalRefundableMinor: '0',
    cumulativeRefundedMinor: '0',
    remainingRefundableMinor: '0',
    createdAt: now,
    failureReason: reason,
  };
  state.payments.push(payment);
  state.paymentAttempts.push({
    id: nextId(state.paymentAttempts, 'attempt'),
    orderId,
    paymentId: payment.id,
    paymentMode: 'MODE_1_SPLIT',
    outcome: 'FAILED',
    idempotencyKey: createIdempotencyKey('failed-attempt'),
    reason,
    createdAt: now,
  });
  return payment;
}

/** Create a draft order for a multi-attempt checkout without capturing payment. */
export function createDraftOrder(state, { orderKind, memberId, businessId, lines, description }) {
  const quote = quoteCart({ lines });
  const order = {
    id: nextId(state.orders, 'order'),
    displayId: `VC-${String(241 + state.orders.length).padStart(6, '0')}`,
    orderKind,
    memberId,
    businessId,
    subtotalMinor: quote.subtotalMinor,
    memberDiscountMinor: quote.memberDiscountMinor,
    commissionBaseMinor: quote.commissionBaseMinor,
    customerPayableMinor: quote.customerPayableMinor,
    orderStatus: 'AWAITING_PAYMENT',
    createdAt: new Date().toISOString(),
    idempotencyKey: null,
    description,
    quoteLines: lines.map((line) => ({ ...line })),
  };
  state.orders.push(order);
  quote.lines.forEach((quoted, index) => {
    state.orderItems.push({
      id: `${order.id}-oi-${index}`,
      orderId: order.id,
      catalogItemId: quoted.catalogItemId,
      itemNameSnapshot: quoted.itemNameSnapshot,
      quantity: quoted.quantity,
      unitPriceMinor: quoted.unitPriceMinor,
      lineSubtotalMinor: quoted.lineSubtotalMinor,
      lineDiscountMinor: quoted.lineDiscountMinor,
      lineCommissionBaseMinor: quoted.lineCommissionBaseMinor,
    });
  });
  return order;
}

/* ------------------------------------------------------------------ */
/* Allocation reconciliation, disputes, refunds, invoices              */
/* ------------------------------------------------------------------ */

export function reconcileAllocation(state, allocationId, confirmedActualMinor) {
  const allocation = byId(state.paymentAllocations, allocationId);
  if (!allocation) throw new Error('Allocation not found');
  if (allocation.allocationStatus !== 'RECONCILIATION_REQUIRED') {
    throw new Error('Only allocations requiring reconciliation can be resolved');
  }
  const actual = moneyToBigInt(confirmedActualMinor);
  const expected = moneyToBigInt(allocation.expectedAmountMinor);
  if (actual < 0n) throw new Error('Confirmed amount must not be negative');
  if (actual > expected) throw new Error('Confirmed amount exceeds the expected allocation amount');
  // PARTIALLY_SETTLED is not modelled. A partial amount must not be labelled SETTLED.
  if (actual !== expected) {
    throw new Error(`Allocation can only be SETTLED when actual equals expected (${expected}); received ${actual}`);
  }
  allocation.allocationStatus = 'SETTLED';
  allocation.actualAmountMinor = actual.toString();
  allocation.failureReason = null;
  allocation.updatedAt = new Date().toISOString();
  return allocation;
}

export function flagDispute(state, orderId) {
  const order = getOrder(state, orderId);
  if (!order) throw new Error('Order not found');
  order.orderStatus = 'DISPUTED';
  const payment = getPaymentForOrder(state, orderId);
  if (payment && payment.paymentStatus !== 'REFUNDED') payment.paymentStatus = 'DISPUTED';
  return order;
}

export function executeRefund(state, { paymentId, cashRefundMinor, lineSelections, note = '' }) {
  const payment = getPayment(state, paymentId);
  if (!payment) throw new Error('Payment not found');
  const order = getOrder(state, payment.orderId);
  const assessment = getAssessmentForOrder(state, payment.orderId);
  if (!assessment) throw new Error('No commission assessment found for this payment');
  const lines = getAssessmentLines(state, assessment.id);

  const plan = planRefund({
    payment,
    lines,
    cashRefundMinor,
    lineSelections,
  });

  const now = new Date().toISOString();
  const isMode2 = payment.paymentMode === 'MODE_2_DIRECT';
  const refund = {
    id: nextId(state.refunds, 'refund'),
    paymentId,
    orderId: payment.orderId,
    cashRefundMinor: plan.cash.refundMinor,
    originalRefundableMinor: plan.cash.originalRefundableMinor,
    cumulativeRefundedMinor: plan.cash.newCumulativeRefundedMinor,
    remainingRefundableMinor: plan.cash.newRemainingRefundableMinor,
    totalCommissionReversedMinor: plan.totalCommissionReversedMinor,
    // Mode 2 customer cash moves merchant-to-customer off-platform. The Void
    // records the refund but must not simulate controlling that cash.
    refundChannel: isMode2 ? 'MERCHANT_OFF_PLATFORM' : 'VOID_SIMULATED_CLEARING',
    refundSettlement: isMode2 ? 'MERCHANT_CONFIRMED' : 'SIMULATED_PROVIDER',
    note,
    createdAt: now,
  };
  state.refunds.push(refund);

  for (const update of plan.lineUpdates) {
    const target = byId(state.commissionAssessmentLines, update.commissionAssessmentLineId);
    Object.assign(target, {
      cumulativeRefundedCommissionBaseMinor: update.newCumulativeRefundedBaseMinor,
      remainingCommissionBaseRefundableMinor: update.newRemainingCommissionBaseRefundableMinor,
      cumulativeCommissionReversedMinor: update.newCumulativeCommissionReversedMinor,
      remainingCommissionMinor: update.newRemainingCommissionMinor,
    });
    state.refundLineAllocations.push({
      id: nextId(state.refundLineAllocations, 'refa'),
      refundId: refund.id,
      commissionAssessmentLineId: target.id,
      cashRefundMinor: update.cashRefundMinor,
      commissionableBaseRefundMinor: update.commissionableBaseRefundMinor,
      incrementalCommissionReversedMinor: update.incrementalCommissionReversedMinor,
    });
  }

  payment.cumulativeRefundedMinor = plan.cash.newCumulativeRefundedMinor;
  payment.remainingRefundableMinor = plan.cash.newRemainingRefundableMinor;
  payment.paymentStatus = plan.cash.fullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
  order.orderStatus = plan.cash.fullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED';

  const updatedLines = getAssessmentLines(state, assessment.id);
  const totals = aggregateAssessment(updatedLines);
  assessment.commissionBaseMinor = totals.commissionBaseMinor;
  assessment.commissionMinor = totals.commissionMinor;
  assessment.merchantNetMinor = totals.merchantNetMinor;
  assessment.commissionStatus = deriveCommissionStatus(updatedLines, assessment.commissionStatus);

  // If this assessment was already billed, keep the invoice/refund accounting
  // relationship intact: unpaid invoices receive an adjustment; paid invoices
  // receive a separate merchant credit note. The historical invoice is never
  // rewritten to the reduced amount.
  let invoiceAdjustment = null;
  let creditNote = null;
  let invoice = null;
  if (assessment.invoiceId) {
    invoice = byId(state.merchantInvoices, assessment.invoiceId);
    const adjustmentResult = recordInvoiceRefundAdjustment(state, {
      assessment,
      invoice,
      reversedMinor: plan.totalCommissionReversedMinor,
      refundId: refund.id,
      now,
    });
    invoiceAdjustment = adjustmentResult.adjustment;
    creditNote = adjustmentResult.creditNote;
  }

  const reversedMinor = moneyToBigInt(plan.totalCommissionReversedMinor);
  let refundJournal = null;
  if (payment.paymentMode === 'MODE_1_SPLIT') {
    // Mode 1 provider refund simulation retains its separate clearing entry.
    refundJournal = makeJournal(
      state,
      order.id,
      'Simulated provider refund and commission reversal',
      { account: 'Refund Payable (simulated)', amountMinor: plan.cash.refundMinor },
      [
        { account: 'Payment Clearing (simulated)', amountMinor: plan.cash.refundMinor },
        { account: 'Void Commission Accrued (reversal)', amountMinor: plan.totalCommissionReversedMinor },
      ],
    );
    // Debit side must match credits: add the commission reversal debit posting.
    refundJournal.postings.push({
      account: 'Void Commission Income (reversal)',
      side: 'DEBIT',
      amountMinor: plan.totalCommissionReversedMinor,
    });
  } else if (invoice?.invoiceStatus === 'PAID') {
    // The credit-note journal created above is the single revenue reversal for
    // this refund. No second generic commission reversal is posted.
    refundJournal = creditNote?.journalId
      ? byId(state.ledgerJournals, creditNote.journalId)
      : null;
  } else {
    // Mode 2 customer cash is merchant-to-customer and off-platform. The Void
    // only reverses commission revenue against the merchant receivable. For an
    // unpaid invoice, only the adjusted portion reduces the receivable; any
    // excess is carried by a separate merchant credit note, so the same refund
    // never produces two revenue reversals for the same commission.
    const receivableReversal = invoice
      ? moneyToBigInt(invoiceAdjustment?.amountMinor ?? '0')
      : reversedMinor;
    if (receivableReversal > 0n) {
      refundJournal = makeJournal(
        state,
        order.id,
        'Mode 2 merchant-confirmed refund — commission reversal only (customer cash settled off-platform)',
        { account: 'Void Commission Revenue (reversal)', amountMinor: receivableReversal.toString() },
        [{ account: 'Merchant Commission Receivable', amountMinor: receivableReversal.toString() }],
      );
      if (invoiceAdjustment) invoiceAdjustment.journalId = refundJournal.id;
    } else if (creditNote?.journalId) {
      refundJournal = byId(state.ledgerJournals, creditNote.journalId);
    }
  }

  if (refundJournal) refundJournal.refundId = refund.id;
  refund.journalId = refundJournal?.id ?? null;
  refund.invoiceAdjustmentId = invoiceAdjustment?.id ?? null;
  refund.creditNoteId = creditNote?.id ?? null;

  return { refund, plan, invoiceAdjustment, creditNote, refundJournal };
}

/**
 * A Mode 2 assessment remains invoiceable while any net commission remains,
 * including after a partial refund (`PARTIALLY_REVERSED`). Fully reversed,
 * already-invoiced, Mode 1, and zero-remaining assessments are excluded.
 */
export function isAssessmentInvoiceable(state, assessment, businessId = null) {
  if (!assessment) return false;
  if (assessment.invoiceId) return false;
  if (businessId && assessment.businessId !== businessId) return false;
  const payment = state.payments.find((p) => p.id === assessment.paymentId);
  if (payment?.paymentMode !== 'MODE_2_DIRECT') return false;
  if (!['ACCRUED', 'PARTIALLY_REVERSED'].includes(assessment.commissionStatus)) return false;
  const summary = getAssessmentCommissionSummary(state, assessment);
  if (summary.fullyReversed) return false;
  if (moneyToBigInt(summary.remainingCommissionMinor) <= 0n) return false;
  return true;
}

function addMerchantCreditNote(state, {
  businessId, invoiceId, assessmentId, refundId, amountMinor, reason, now,
}) {
  if (!Array.isArray(state.merchantCreditNotes)) state.merchantCreditNotes = [];
  const amount = moneyToBigInt(amountMinor);
  if (amount <= 0n) return null;
  const creditNote = {
    id: nextId(state.merchantCreditNotes, 'credit'),
    businessId,
    invoiceId,
    assessmentId,
    refundId,
    amountMinor: amount.toString(),
    remainingAmountMinor: amount.toString(),
    appliedMinor: '0',
    status: 'OPEN',
    reason,
    createdAt: now,
  };
  state.merchantCreditNotes.push(creditNote);
  makeJournal(
    state,
    creditNote.id,
    'Merchant commission credit note — simulated credit balance',
    { account: 'Void Commission Revenue (reversal)', amountMinor: amount.toString() },
    [{ account: 'Merchant Credit Balance (simulated)', amountMinor: amount.toString() }],
  );
  creditNote.journalId = state.ledgerJournals[state.ledgerJournals.length - 1].id;
  return creditNote;
}

function applyMerchantCreditsToInvoice(state, invoice, amountMinor) {
  let remaining = moneyToBigInt(amountMinor);
  if (remaining <= 0n) return 0n;
  const notes = (state.merchantCreditNotes ?? []).filter(
    (note) => note.businessId === invoice.businessId && note.status === 'OPEN',
  );
  let applied = 0n;
  for (const note of notes) {
    if (remaining <= 0n) break;
    const available = moneyToBigInt(note.remainingAmountMinor ?? note.amountMinor ?? '0');
    if (available <= 0n) {
      note.status = 'APPLIED';
      continue;
    }
    const used = available < remaining ? available : remaining;
    note.remainingAmountMinor = (available - used).toString();
    note.appliedMinor = (moneyToBigInt(note.appliedMinor ?? '0') + used).toString();
    note.appliedToInvoiceId = invoice.id;
    if (moneyToBigInt(note.remainingAmountMinor) === 0n) note.status = 'APPLIED';
    applied += used;
    remaining -= used;
  }
  if (applied > 0n) {
    makeJournal(
      state,
      invoice.id,
      'Merchant credit applied to Mode 2 invoice — simulated',
      { account: 'Merchant Credit Balance (simulated)', amountMinor: applied.toString() },
      [{ account: 'Merchant Commission Receivable', amountMinor: applied.toString() }],
    );
  }
  return applied;
}

/**
 * When a refund reduces commission already covered by an invoice:
 *  - unpaid invoice: add a credit adjustment and reduce the amount due while
 *    preserving the original billed total for audit.
 *  - paid invoice: never mutate the historical invoice; create an open merchant
 *    credit note backed by a balanced simulated journal.
 */
export function recordInvoiceRefundAdjustment(state, {
  assessment, invoice, reversedMinor, refundId, now = new Date().toISOString(),
}) {
  const reversed = moneyToBigInt(reversedMinor);
  if (!assessment || !invoice || reversed <= 0n) return { adjustment: null, creditNote: null };
  if (!Array.isArray(state.invoiceAdjustments)) state.invoiceAdjustments = [];

  if (invoice.invoiceStatus === 'PAID') {
    const creditNote = addMerchantCreditNote(state, {
      businessId: assessment.businessId,
      invoiceId: invoice.id,
      assessmentId: assessment.id,
      refundId,
      amountMinor: reversed,
      reason: 'Commission reversed after invoice payment',
      now,
    });
    return { adjustment: null, creditNote };
  }

  const due = moneyToBigInt(invoice.amountDueMinor ?? invoice.totalCommissionMinor);
  const adjustmentAmount = reversed < due ? reversed : due;
  let adjustment = null;
  if (adjustmentAmount > 0n) {
    invoice.adjustmentsMinor = (
      moneyToBigInt(invoice.adjustmentsMinor ?? '0') + adjustmentAmount
    ).toString();
    invoice.amountDueMinor = (due - adjustmentAmount).toString();
    invoice.invoiceStatus = 'ADJUSTED';
    adjustment = {
      id: nextId(state.invoiceAdjustments, 'adj'),
      invoiceId: invoice.id,
      assessmentId: assessment.id,
      refundId,
      amountMinor: adjustmentAmount.toString(),
      reason: 'Commission reversed after invoice issue',
      createdAt: now,
    };
    state.invoiceAdjustments.push(adjustment);
  }

  // If prior credits already reduced the invoice below the reversed amount,
  // the excess becomes an open merchant credit balance rather than a negative
  // amount due.
  const excess = reversed - adjustmentAmount;
  const creditNote = excess > 0n
    ? addMerchantCreditNote(state, {
      businessId: assessment.businessId,
      invoiceId: invoice.id,
      assessmentId: assessment.id,
      refundId,
      amountMinor: excess,
      reason: 'Commission reversal exceeded invoice amount due',
      now,
    })
    : null;

  return { adjustment, creditNote };
}

export function generateInvoice(state, businessId, assessmentIds) {
  if (!assessmentIds.length) throw new Error('Select at least one assessment');
  if (new Set(assessmentIds).size !== assessmentIds.length) {
    throw new Error('Duplicate assessment selected for invoice');
  }
  const assessments = assessmentIds.map((id) => byId(state.commissionAssessments, id));
  if (assessments.some((a) => !a)) throw new Error('Unknown assessment selected');
  if (assessments.some((a) => a.businessId !== businessId)) {
    throw new Error('Assessment belongs to a different business');
  }
  const invalid = assessments.find((a) => !isAssessmentInvoiceable(state, a, businessId));
  if (invalid) {
    const payment = state.payments.find((p) => p.id === invalid.paymentId);
    if (payment?.paymentMode !== 'MODE_2_DIRECT') {
      throw new Error('Mode 1 split assessments cannot be invoiced as merchant receivables');
    }
    if (invalid.invoiceId) throw new Error('Assessment has already been invoiced');
    const summary = getAssessmentCommissionSummary(state, invalid);
    if (summary.fullyReversed) {
      throw new Error('Fully reversed assessments cannot be invoiced');
    }
    if (!['ACCRUED', 'PARTIALLY_REVERSED'].includes(invalid.commissionStatus)) {
      throw new Error(`Only accrued or partially reversed assessments can be invoiced (found ${invalid.commissionStatus})`);
    }
    throw new Error('Assessment is not available for invoicing');
  }

  const totalCommissionMinor = sumMoney(
    assessments.map((a) => getAssessmentCommissionSummary(state, a).remainingCommissionMinor),
  );
  const invoice = {
    id: nextId(state.merchantInvoices, 'invoice'),
    businessId,
    invoiceNumber: `INV-${String(state.merchantInvoices.length + 1).padStart(5, '0')}`,
    assessmentIds: [...assessmentIds],
    totalCommissionMinor,
    adjustmentsMinor: '0',
    creditAppliedMinor: '0',
    amountDueMinor: totalCommissionMinor,
    invoiceStatus: 'ISSUED',
    createdAt: new Date().toISOString(),
  };
  state.merchantInvoices.push(invoice);

  const creditApplied = applyMerchantCreditsToInvoice(state, invoice, totalCommissionMinor);
  if (creditApplied > 0n) {
    invoice.creditAppliedMinor = creditApplied.toString();
    invoice.amountDueMinor = (moneyToBigInt(totalCommissionMinor) - creditApplied).toString();
    if (moneyToBigInt(invoice.amountDueMinor) === 0n) invoice.invoiceStatus = 'CREDITED';
  }

  assessments.forEach((assessment) => {
    assessment.invoiceId = invoice.id;
    assessment.commissionStatus = 'INVOICED';
  });
  return invoice;
}

export function markInvoicePaid(state, invoiceId) {
  const invoice = byId(state.merchantInvoices, invoiceId);
  if (!invoice) throw new Error('Invoice not found');
  if (invoice.invoiceStatus === 'PAID') {
    throw new Error('Invoice is already PAID; duplicate payment posting prevented');
  }
  if (invoice.invoiceStatus === 'CREDITED') {
    throw new Error('Invoice has no amount due after credit application');
  }
  const amountDue = moneyToBigInt(invoice.amountDueMinor ?? invoice.totalCommissionMinor);
  if (amountDue <= 0n) {
    throw new Error('Invoice has no amount due after adjustments; original gross cannot be collected');
  }
  const alreadyPosted = state.ledgerJournals.some(
    (journal) => journal.orderId === invoice.id && journal.memo.includes('invoice payment'),
  );
  if (alreadyPosted) throw new Error('Invoice payment journal already posted; duplicate prevented');

  invoice.invoiceStatus = 'PAID';
  invoice.paidAt = new Date().toISOString();
  invoice.paidAmountMinor = amountDue.toString();
  invoice.assessmentIds.forEach((id) => {
    const assessment = byId(state.commissionAssessments, id);
    // A refund can move a billed assessment to PARTIALLY_REVERSED while its
    // adjusted invoice is still open. Settling that invoice collects the
    // remaining balance, so the parent assessment becomes PAID. Historical
    // reversal amounts stay on the assessment lines and are never rewritten.
    if (assessment && ['INVOICED', 'ACCRUED', 'PARTIALLY_REVERSED'].includes(assessment.commissionStatus)) {
      assessment.commissionStatus = 'PAID';
    }
  });

  makeJournal(
    state,
    invoice.id,
    'Mode 2 invoice payment — simulated bank receipt',
    { account: 'Simulated Bank / Cash', amountMinor: amountDue.toString() },
    [{ account: 'Merchant Commission Receivable', amountMinor: amountDue.toString() }],
  );
  invoice.paymentJournalId = state.ledgerJournals[state.ledgerJournals.length - 1].id;
  return invoice;
}

/* ------------------------------------------------------------------ */
/* Metrics (BigInt only)                                                */
/* ------------------------------------------------------------------ */

export function computeAdminMetrics(state) {
  const activeMemberships = state.memberships.filter((m) => m.status === 'ACTIVE').length;
  const approvedPartners = state.businesses.filter((b) => b.status === 'APPROVED').length;
  const pendingApplications = state.businesses.filter((b) => b.status === 'PENDING').length;
  const paidOrders = state.orders.filter((o) => o.orderStatus === 'PAID');
  const gmv = sumMoney(paidOrders.map((o) => o.customerPayableMinor));
  const assessments = state.commissionAssessments;
  // Merchant commission receivables are Mode 2 direct-payment assessments only.
  // Mode 1 split allocation exceptions are reported in awaitingSplit and
  // reconciliationCount, never as merchant commission receivables.
  const mode2PaymentIds = new Set(
    state.payments.filter((p) => p.paymentMode === 'MODE_2_DIRECT').map((p) => p.id),
  );
  const mode2Assessments = assessments.filter((a) => mode2PaymentIds.has(a.paymentId));
  // Uninvoiced accrued commission includes both never-refunded and partially
  // reversed assessments, always at the remaining net commission. Already
  // invoiced or paid amounts are excluded.
  const uninvoicedAssessments = mode2Assessments.filter(
    (a) => !a.invoiceId && ['ACCRUED', 'PARTIALLY_REVERSED'].includes(a.commissionStatus),
  );
  const accrued = sumMoney(
    uninvoicedAssessments.map(
      (a) => getAssessmentCommissionSummary(state, a).remainingCommissionMinor,
    ),
  );
  const awaitingSplit = sumMoney(
    state.paymentAllocations.filter((a) => a.allocationStatus !== 'SETTLED' && a.beneficiaryType === 'VOID').map((a) => a.expectedAmountMinor),
  );
  const invoices = state.merchantInvoices ?? [];
  const openInvoices = invoices.filter((invoice) => ['ISSUED', 'ADJUSTED'].includes(invoice.invoiceStatus));
  // Gross and net receivables are calculated per business. A merchant credit
  // can only offset that same merchant's debt, never another partner's.
  const receivableBusinessIds = new Set([
    ...uninvoicedAssessments.map((a) => a.businessId),
    ...openInvoices.map((invoice) => invoice.businessId),
  ]);
  let grossReceivable = 0n;
  let netReceivable = 0n;
  for (const businessId of receivableBusinessIds) {
    const uninvoiced = sumMoney(
      uninvoicedAssessments
        .filter((a) => a.businessId === businessId)
        .map((a) => getAssessmentCommissionSummary(state, a).remainingCommissionMinor),
    );
    const invoiceDue = sumMoney(
      openInvoices
        .filter((invoice) => invoice.businessId === businessId)
        .map((invoice) => invoice.amountDueMinor ?? invoice.totalCommissionMinor),
    );
    const businessGross = moneyToBigInt(uninvoiced) + moneyToBigInt(invoiceDue);
    const businessCredit = moneyToBigInt(getOpenMerchantCreditBalance(state, businessId));
    grossReceivable += businessGross;
    netReceivable += businessGross > businessCredit ? businessGross - businessCredit : 0n;
  }
  const openCreditBalance = getOpenMerchantCreditBalance(state);
  const receivables = netReceivable.toString();

  // Collected and reversed commission stay separately visible. Paid invoices
  // retain their historical paid amount even if a later refund creates a
  // merchant credit note.
  const paidInvoices = (state.merchantInvoices ?? []).filter((invoice) => invoice.invoiceStatus === 'PAID');
  const receivedFromInvoices = sumMoney(
    paidInvoices.map((invoice) => invoice.paidAmountMinor ?? invoice.amountDueMinor ?? invoice.totalCommissionMinor),
  );
  const receivedMode1 = sumMoney(
    assessments
      .filter((a) => a.commissionStatus === 'PAID' && !mode2PaymentIds.has(a.paymentId))
      .map((a) => a.commissionMinor),
  );
  const receivedMode2Uninvoiced = sumMoney(
    mode2Assessments
      .filter((a) => a.commissionStatus === 'PAID' && !a.invoiceId)
      .map((a) => a.commissionMinor),
  );
  const received = (
    moneyToBigInt(receivedFromInvoices)
    + moneyToBigInt(receivedMode1)
    + moneyToBigInt(receivedMode2Uninvoiced)
  ).toString();
  const commissionReversed = sumMoney(
    state.commissionAssessmentLines
      .filter((line) => mode2Assessments.some((a) => a.id === line.assessmentId))
      .map((line) => line.cumulativeCommissionReversedMinor ?? '0'),
  );
  const reconciliation = state.paymentAllocations.filter(
    (a) => a.allocationStatus === 'RECONCILIATION_REQUIRED',
  ).length;
  return {
    totalMembers: state.members.length,
    activeMemberships,
    approvedPartners,
    pendingApplications,
    gmv,
    commissionAccrued: accrued,
    commissionReceived: received,
    commissionReversed,
    merchantCreditBalance: openCreditBalance,
    commissionAwaitingSplit: awaitingSplit,
    grossReceivables: grossReceivable.toString(),
    outstandingReceivables: receivables,
    reconciliationCount: reconciliation,
  };
}

export function computePartnerMetrics(state, businessId) {
  const orders = state.orders.filter((o) => o.businessId === businessId);
  const paid = orders.filter((o) => o.orderStatus === 'PAID');
  const payments = state.payments.filter((p) => paid.some((o) => o.id === p.orderId));
  const mode1Payments = payments.filter((p) => p.paymentMode === 'MODE_1_SPLIT');
  const mode2Payments = payments.filter((p) => p.paymentMode === 'MODE_2_DIRECT');
  const assessments = state.commissionAssessments.filter((a) => a.businessId === businessId);
  const allocations = state.paymentAllocations.filter((a) =>
    mode1Payments.some((p) => p.id === a.paymentId),
  );
  const mode1MerchantAllocations = allocations.filter((a) => a.beneficiaryType === 'MERCHANT');
  // Partner invoiced reporting is derived from the linked invoice records, not
  // from assessment status. A refund can move an assessment to
  // PARTIALLY_REVERSED while its invoice remains open and adjusted.
  const businessInvoices = (state.merchantInvoices ?? []).filter(
    (invoice) => invoice.businessId === businessId,
  );
  return {
    transactionCount: paid.length,
    grossVolume: sumMoney(paid.map((o) => o.customerPayableMinor)),
    mode1SettledMerchantNet: sumMoney(
      mode1MerchantAllocations.filter((a) => a.allocationStatus === 'SETTLED').map((a) => a.actualAmountMinor),
    ),
    mode1PendingAllocations: sumMoney(
      allocations.filter((a) => a.allocationStatus !== 'SETTLED').map((a) => a.expectedAmountMinor),
    ),
    mode2Accrued: sumMoney(
      assessments
        .filter((a) => ['ACCRUED', 'PARTIALLY_REVERSED'].includes(a.commissionStatus) && !a.invoiceId && mode2Payments.some((p) => p.id === a.paymentId))
        .map((a) => getAssessmentCommissionSummary(state, a).remainingCommissionMinor),
    ),
    mode2Invoiced: sumMoney(
      businessInvoices
        .filter((invoice) => ['ISSUED', 'ADJUSTED', 'PAID', 'CREDITED'].includes(invoice.invoiceStatus))
        .map((invoice) => (invoice.invoiceStatus === 'PAID'
          ? (invoice.paidAmountMinor ?? invoice.amountDueMinor ?? invoice.totalCommissionMinor)
          : (invoice.amountDueMinor ?? invoice.totalCommissionMinor))),
    ),
    mode1Count: mode1Payments.length,
    mode2Count: mode2Payments.length,
  };
}

/** Rate snapshot resolver used by every order-entry view. */
export function resolveRateForLine(state, { businessId, commissionCategoryId }) {
  const business = getBusiness(state, businessId);
  const category = getCommissionCategory(state, commissionCategoryId);
  return resolveCommissionRate({
    partnerOverrideBps: business?.customCommissionRateBps ?? null,
    categoryRateBps: category?.defaultCommissionRateBps ?? null,
    globalDefaultBps: state.config.globalDefaultRateBps,
  });
}

/** Provider fee is informational only and never changes the 90/10 split. */
export function informationalProviderFee(amountMinor, rateBps = '190') {
  return calculateCommission(amountMinor, rateBps).commissionMinor;
}

export { createIdempotencyKey, RATE_SOURCE };
