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
  state.ledgerJournals.push({
    id: nextId(state.ledgerJournals, 'journal'),
    orderId,
    memo,
    createdAt: new Date().toISOString(),
    mark: 'SIMULATED_DEMO_ONLY',
    postings,
  });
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
      [{ account: 'Void Commission Accrued', amountMinor: quote.commissionMinor }],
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
  const refund = {
    id: nextId(state.refunds, 'refund'),
    paymentId,
    orderId: payment.orderId,
    cashRefundMinor: plan.cash.refundMinor,
    originalRefundableMinor: plan.cash.originalRefundableMinor,
    cumulativeRefundedMinor: plan.cash.newCumulativeRefundedMinor,
    remainingRefundableMinor: plan.cash.newRemainingRefundableMinor,
    totalCommissionReversedMinor: plan.totalCommissionReversedMinor,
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

  makeJournal(
    state,
    order.id,
    'Simulated refund and commission reversal',
    { account: 'Refund Payable (simulated)', amountMinor: plan.cash.refundMinor },
    [
      { account: 'Payment Clearing (simulated)', amountMinor: plan.cash.refundMinor },
      { account: 'Void Commission Accrued (reversal)', amountMinor: plan.totalCommissionReversedMinor },
    ],
  );
  // Debit side must match credits: add the commission reversal debit posting.
  state.ledgerJournals[state.ledgerJournals.length - 1].postings.push({
    account: 'Void Commission Income (reversal)',
    side: 'DEBIT',
    amountMinor: plan.totalCommissionReversedMinor,
  });

  return { refund, plan };
}

/**
 * Only Mode 2 assessments in ACCRUED status, with no invoice and no commission
 * reversal, can be invoiced. Mode 1 split exceptions belong to the allocation
 * reconciliation flow, not merchant commission receivables.
 */
export function isAssessmentInvoiceable(state, assessment) {
  if (!assessment) return false;
  if (assessment.commissionStatus !== 'ACCRUED' || assessment.invoiceId) return false;
  const payment = state.payments.find((p) => p.id === assessment.paymentId);
  if (payment?.paymentMode !== 'MODE_2_DIRECT') return false;
  const reversed = getAssessmentLines(state, assessment.id).some(
    (line) => moneyToBigInt(line.cumulativeCommissionReversedMinor ?? '0') > 0n,
  );
  return !reversed;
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
  const invalid = assessments.find((a) => !isAssessmentInvoiceable(state, a));
  if (invalid) {
    const payment = state.payments.find((p) => p.id === invalid.paymentId);
    if (payment?.paymentMode !== 'MODE_2_DIRECT') {
      throw new Error('Mode 1 split assessments cannot be invoiced as merchant receivables');
    }
    if (invalid.invoiceId) throw new Error('Assessment has already been invoiced');
    if (invalid.commissionStatus !== 'ACCRUED') {
      throw new Error(`Only ACCRUED assessments can be invoiced (found ${invalid.commissionStatus})`);
    }
    throw new Error('Reversed assessments are not available for invoicing until the adjustment is resolved');
  }

  const invoice = {
    id: nextId(state.merchantInvoices, 'invoice'),
    businessId,
    invoiceNumber: `INV-${String(state.merchantInvoices.length + 1).padStart(5, '0')}`,
    assessmentIds: [...assessmentIds],
    totalCommissionMinor: sumMoney(assessments.map((a) => a.commissionMinor)),
    invoiceStatus: 'ISSUED',
    createdAt: new Date().toISOString(),
  };
  state.merchantInvoices.push(invoice);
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
  const alreadyPosted = state.ledgerJournals.some(
    (journal) => journal.orderId === invoice.id && journal.memo.includes('invoice payment'),
  );
  if (alreadyPosted) throw new Error('Invoice payment journal already posted; duplicate prevented');

  invoice.invoiceStatus = 'PAID';
  invoice.paidAt = new Date().toISOString();
  invoice.assessmentIds.forEach((id) => {
    const assessment = byId(state.commissionAssessments, id);
    if (assessment && ['INVOICED', 'ACCRUED'].includes(assessment.commissionStatus)) {
      assessment.commissionStatus = 'PAID';
    }
  });

  makeJournal(
    state,
    invoice.id,
    'Mode 2 invoice payment — simulated bank receipt',
    { account: 'Simulated Bank / Cash', amountMinor: invoice.totalCommissionMinor },
    [{ account: 'Merchant Commission Receivable', amountMinor: invoice.totalCommissionMinor }],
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
  const accrued = sumMoney(
    assessments.filter((a) => a.commissionStatus === 'ACCRUED').map((a) => a.commissionMinor),
  );
  const received = sumMoney(
    assessments.filter((a) => a.commissionStatus === 'PAID').map((a) => a.commissionMinor),
  );
  const awaitingSplit = sumMoney(
    state.paymentAllocations.filter((a) => a.allocationStatus !== 'SETTLED' && a.beneficiaryType === 'VOID').map((a) => a.expectedAmountMinor),
  );
  // Merchant commission receivables are Mode 2 direct-payment assessments only.
  // Mode 1 split allocation exceptions are reported in awaitingSplit and
  // reconciliationCount, never as merchant commission receivables.
  const mode2PaymentIds = new Set(
    state.payments.filter((p) => p.paymentMode === 'MODE_2_DIRECT').map((p) => p.id),
  );
  const receivables = sumMoney(
    state.commissionAssessments
      .filter((a) => ['ACCRUED', 'INVOICED'].includes(a.commissionStatus) && mode2PaymentIds.has(a.paymentId))
      .map((a) => a.commissionMinor),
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
    commissionAwaitingSplit: awaitingSplit,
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
        .filter((a) => a.commissionStatus === 'ACCRUED' && mode2Payments.some((p) => p.id === a.paymentId))
        .map((a) => a.commissionMinor),
    ),
    mode2Invoiced: sumMoney(
      assessments
        .filter((a) => ['INVOICED', 'PAID'].includes(a.commissionStatus) && mode2Payments.some((p) => p.id === a.paymentId))
        .map((a) => a.commissionMinor),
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
