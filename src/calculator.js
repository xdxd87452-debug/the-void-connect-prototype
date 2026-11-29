/**
 * THE VOID CONNECT — financial calculation engine (single source of truth)
 * ------------------------------------------------------------------------
 * Pure functions. No DOM, no state, no side effects.
 *
 * Rules enforced here:
 *  - All monetary inputs/outputs are integer minor-unit decimal strings.
 *  - All arithmetic is performed with BigInt. Monetary values are never
 *    converted to JavaScript Number (unsafe above Number.MAX_SAFE_INTEGER).
 *  - Display formatting is BigInt-safe manual grouping (no Intl/Number).
 *  - Basis-point math floors by BigInt integer division; the identity
 *    commission + merchantNet === commissionBase always holds.
 *
 * Business policies represented here are PROVISIONAL DEMO ASSUMPTIONS:
 *  - commissionBase = subtotal - memberDiscount (taxes/tips excluded)
 *  - global default rate = 1000 bps (10%)
 * Neither is an approved contractual or tax policy.
 */

export const DEFAULT_CURRENCY = Object.freeze({
  code: 'VND',
  symbol: '₫',
  fractionDigits: 0,
});

export const GLOBAL_DEFAULT_RATE_BPS = 1000n;
export const BPS_DENOMINATOR = 10000n;

export const RATE_SOURCE = Object.freeze({
  PARTNER_OVERRIDE: 'PARTNER_OVERRIDE',
  CATEGORY_RATE: 'CATEGORY_RATE',
  GLOBAL_DEFAULT: 'GLOBAL_DEFAULT',
});

/* ------------------------------------------------------------------ */
/* Money primitives                                                     */
/* ------------------------------------------------------------------ */

/** Normalize a minor-unit value to BigInt. Strings are the canonical form. */
export function moneyToBigInt(value, label = 'amount') {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new TypeError(`${label}: unsafe Number monetary value ${value}; pass an integer string`);
    }
    return BigInt(value);
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  throw new TypeError(`${label}: expected an integer minor-unit string, received ${String(value)}`);
}

/** Canonical serialization used everywhere in state and LocalStorage. */
export function minorString(value, label = 'amount') {
  return moneyToBigInt(value, label).toString();
}

/**
 * BigInt-safe display formatting. Grouping is done by string manipulation of
 * the BigInt's decimal representation — no Number(...) conversion, no
 * exponent notation, no precision loss for very large values.
 */
export function formatMoney(value, currency = DEFAULT_CURRENCY) {
  const amount = moneyToBigInt(value, 'formatMoney');
  const negative = amount < 0n;
  const digits = (negative ? -amount : amount).toString();
  const fractionDigits = Number.isInteger(currency?.fractionDigits) ? currency.fractionDigits : 0;
  const symbol = currency?.symbol ?? '';
  const spacer = symbol && /[A-Za-z]$/.test(symbol) ? ' ' : '';

  let integerDigits = digits;
  let fraction = '';
  if (fractionDigits > 0) {
    const padded = digits.padStart(fractionDigits + 1, '0');
    integerDigits = padded.slice(0, padded.length - fractionDigits);
    fraction = `.${padded.slice(padded.length - fractionDigits)}`;
  }

  let grouped = '';
  for (let i = 0; i < integerDigits.length; i += 1) {
    if (i > 0 && (integerDigits.length - i) % 3 === 0) grouped += ',';
    grouped += integerDigits[i];
  }
  return `${negative ? '-' : ''}${symbol}${spacer}${grouped}${fraction}`;
}

/** Sum minor-unit strings without ever leaving BigInt. */
export function sumMoney(values, label = 'sum') {
  let total = 0n;
  for (const value of values) total += moneyToBigInt(value, label);
  return total.toString();
}

/** BigInt-safe bps label (bps values are small integers, not monetary data). */
export function formatRate(rateBps) {
  const bps = moneyToBigInt(rateBps, 'rateBps');
  if (bps % 100n === 0n) return `${bps / 100n}%`;
  return `${bps} bps`;
}

/* ------------------------------------------------------------------ */
/* Commission math                                                      */
/* ------------------------------------------------------------------ */

/**
 * Validate an integer basis-point rate. 10000 bps == 100%, so a commission
 * can never exceed the commission base and merchant net can never be negative.
 */
export function assertRateBps(value, label = 'rateBps') {
  const rate = moneyToBigInt(value, label);
  if (rate < 0n || rate > BPS_DENOMINATOR) {
    throw new RangeError(`${label} must be an integer between 0 and 10000 bps (received ${rate})`);
  }
  return rate;
}

/**
 * Floor-rounded basis-point split. Guarantees commission + merchantNet === base.
 */
export function calculateCommission(commissionBaseMinor, rateBps) {
  const base = moneyToBigInt(commissionBaseMinor, 'commissionBaseMinor');
  const rate = assertRateBps(rateBps, 'rateBps');
  if (base < 0n) throw new RangeError('commissionBaseMinor must not be negative');
  const commission = (base * rate) / BPS_DENOMINATOR;
  const merchantNet = base - commission;
  return {
    commissionMinor: commission.toString(),
    merchantNetMinor: merchantNet.toString(),
  };
}

/**
 * Deterministic rate resolution: Partner override > Category rate > Global default.
 * `null` / undefined means "not configured" and falls through.
 */
export function resolveCommissionRate({
  partnerOverrideBps = null,
  categoryRateBps = null,
  globalDefaultBps = GLOBAL_DEFAULT_RATE_BPS,
} = {}) {
  const globalRate = assertRateBps(globalDefaultBps, 'globalDefaultBps');
  if (partnerOverrideBps !== null && partnerOverrideBps !== undefined && partnerOverrideBps !== '') {
    return {
      rateBps: assertRateBps(partnerOverrideBps, 'partnerOverrideBps').toString(),
      rateSource: RATE_SOURCE.PARTNER_OVERRIDE,
    };
  }
  if (categoryRateBps !== null && categoryRateBps !== undefined && categoryRateBps !== '') {
    return {
      rateBps: assertRateBps(categoryRateBps, 'categoryRateBps').toString(),
      rateSource: RATE_SOURCE.CATEGORY_RATE,
    };
  }
  return { rateBps: globalRate.toString(), rateSource: RATE_SOURCE.GLOBAL_DEFAULT };
}

/**
 * Quote one cart line. Line commission base = lineSubtotal - lineDiscount.
 * Taxes and tips are intentionally excluded (provisional demo policy).
 */
export function quoteCartLine({
  id = null,
  orderItemId = null,
  catalogItemId = null,
  itemNameSnapshot = '',
  quantity = 1,
  unitPriceMinor = '0',
  lineDiscountMinor = '0',
  rateBps = null,
  rateSource = null,
  rateBpsSnapshot = null,
  rateSourceSnapshot = null,
  commissionCategoryIdSnapshot = null,
} = {}) {
  // Pre-quoted lines carry snapshot fields; re-quoting must preserve them so a
  // rate change cannot silently alter an in-flight transaction.
  const effectiveRateBps = rateBpsSnapshot ?? rateBps ?? GLOBAL_DEFAULT_RATE_BPS;
  const effectiveRateSource = rateSourceSnapshot ?? rateSource ?? RATE_SOURCE.GLOBAL_DEFAULT;
  const qty = moneyToBigInt(quantity, 'quantity');
  if (qty <= 0n) throw new RangeError('quantity must be positive');
  const unit = moneyToBigInt(unitPriceMinor, 'unitPriceMinor');
  if (unit < 0n) throw new RangeError('unitPriceMinor must not be negative');
  const discount = moneyToBigInt(lineDiscountMinor, 'lineDiscountMinor');
  if (discount < 0n) throw new RangeError('lineDiscountMinor must not be negative');

  const lineSubtotal = unit * qty;
  if (discount > lineSubtotal) throw new RangeError('lineDiscountMinor exceeds line subtotal');
  const commissionBase = lineSubtotal - discount;
  const split = calculateCommission(commissionBase, effectiveRateBps);

  return {
    id,
    orderItemId,
    catalogItemId,
    itemNameSnapshot,
    quantity: qty.toString(),
    unitPriceMinor: unit.toString(),
    lineSubtotalMinor: lineSubtotal.toString(),
    lineDiscountMinor: discount.toString(),
    lineCommissionBaseMinor: commissionBase.toString(),
    rateBpsSnapshot: moneyToBigInt(effectiveRateBps, 'rateBps').toString(),
    rateSourceSnapshot: effectiveRateSource,
    commissionCategoryIdSnapshot,
    lineCommissionMinor: split.commissionMinor,
    lineMerchantNetMinor: split.merchantNetMinor,
  };
}

/**
 * Aggregate quoted lines into an order-level provisional summary.
 * Commission is the SUM of independently floored line commissions — never a
 * single floored multiplication of the order base (that would lose minors).
 */
export function quoteCart({ lines = [] } = {}) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new RangeError('quoteCart requires at least one line');
  }
  const quotedLines = lines.map(quoteCartLine);
  const subtotal = sumMoney(quotedLines.map((l) => l.lineSubtotalMinor), 'subtotal');
  const memberDiscount = sumMoney(quotedLines.map((l) => l.lineDiscountMinor), 'discount');
  const commissionBase = sumMoney(quotedLines.map((l) => l.lineCommissionBaseMinor), 'commissionBase');
  const commission = sumMoney(quotedLines.map((l) => l.lineCommissionMinor), 'commission');
  const merchantNet = sumMoney(quotedLines.map((l) => l.lineMerchantNetMinor), 'merchantNet');
  return {
    lines: quotedLines,
    subtotalMinor: subtotal,
    memberDiscountMinor: memberDiscount,
    customerPayableMinor: (moneyToBigInt(subtotal) - moneyToBigInt(memberDiscount)).toString(),
    commissionBaseMinor: commissionBase,
    commissionMinor: commission,
    merchantNetMinor: merchantNet,
  };
}

/** Quick Charge quote: one ad-hoc line, no catalog item required. */
export function quoteQuickCharge({
  amountMinor = '0',
  discountMinor = '0',
  rateBps = GLOBAL_DEFAULT_RATE_BPS,
  rateSource = RATE_SOURCE.GLOBAL_DEFAULT,
  commissionCategoryIdSnapshot = null,
} = {}) {
  const line = quoteCartLine({
    id: 'qc-line',
    itemNameSnapshot: 'Quick Charge (ad-hoc)',
    quantity: 1,
    unitPriceMinor: amountMinor,
    lineDiscountMinor: discountMinor,
    rateBps,
    rateSource,
    commissionCategoryIdSnapshot,
  });
  return {
    line,
    subtotalMinor: line.lineSubtotalMinor,
    memberDiscountMinor: line.lineDiscountMinor,
    customerPayableMinor: (
      moneyToBigInt(line.lineSubtotalMinor) - moneyToBigInt(line.lineDiscountMinor)
    ).toString(),
    commissionBaseMinor: line.lineCommissionBaseMinor,
    commissionMinor: line.lineCommissionMinor,
    merchantNetMinor: line.lineMerchantNetMinor,
  };
}

/* ------------------------------------------------------------------ */
/* Member offer gating                                                  */
/* ------------------------------------------------------------------ */

/**
 * Resolve a member offer discount. Product-specific offers never leak to
 * unrelated products or Quick Charges. Quick Charge perks require BOTH the
 * tier's quickChargeEligible flag and an explicit user selection.
 */
export function resolveOfferDiscount({
  offer = null,
  tierId = null,
  context = 'CART',
  quickChargePerkSelected = false,
  amountMinor = '0',
  catalogItemId = null,
} = {}) {
  if (!offer) return '0';
  if (tierId && offer.tierId !== tierId) return '0';

  const base = moneyToBigInt(amountMinor, 'offerAmountMinor');
  if (base <= 0n) return '0';

  if (offer.catalogItemId) {
    if (catalogItemId !== offer.catalogItemId) return '0';
  }

  if (context === 'QUICK_CHARGE') {
    // Only business-wide offers (no product binding) can ever be used at POS,
    // and only when explicitly eligible AND explicitly selected.
    if (offer.catalogItemId) return '0';
    if (offer.quickChargeEligible !== true || quickChargePerkSelected !== true) return '0';
  }

  let discount;
  if (offer.discountType === 'PERCENT') {
    discount = moneyToBigInt(calculateCommission(base, offer.discountBps).commissionMinor);
  } else if (offer.discountType === 'FIXED') {
    discount = moneyToBigInt(offer.discountValueMinor ?? '0', 'discountValueMinor');
    if (discount > base) discount = base;
  } else {
    return '0';
  }
  return (discount < 0n ? 0n : discount).toString();
}

/** Find the best applicable offer from a collection (deterministic ties: first). */
export function findApplicableOffer({
  offers = [],
  businessId,
  tierId,
  catalogItemId = null,
} = {}) {
  return (
    offers.find(
      (offer) =>
        offer.businessId === businessId &&
        offer.tierId === tierId &&
        (offer.catalogItemId === null || offer.catalogItemId === catalogItemId),
    ) ?? null
  );
}

/* ------------------------------------------------------------------ */
/* Commission assessment lines                                          */
/* ------------------------------------------------------------------ */

/** Build a stored assessment line with all refund-tracking fields initialized. */
export function buildAssessmentLine({
  id,
  assessmentId,
  orderItemId = null,
  commissionCategoryIdSnapshot = null,
  rateBpsSnapshot = GLOBAL_DEFAULT_RATE_BPS,
  rateSource = RATE_SOURCE.GLOBAL_DEFAULT,
  commissionBaseMinor = '0',
} = {}) {
  const base = moneyToBigInt(commissionBaseMinor, 'commissionBaseMinor');
  const split = calculateCommission(base, rateBpsSnapshot);
  const commission = moneyToBigInt(split.commissionMinor);
  return {
    id,
    assessmentId,
    orderItemId,
    commissionCategoryIdSnapshot,
    rateBpsSnapshot: moneyToBigInt(rateBpsSnapshot).toString(),
    rateSource,
    commissionBaseMinor: base.toString(),
    commissionMinor: commission.toString(),
    merchantNetMinor: split.merchantNetMinor,
    originalCommissionBaseMinor: base.toString(),
    originalCommissionMinor: commission.toString(),
    cumulativeRefundedCommissionBaseMinor: '0',
    remainingCommissionBaseRefundableMinor: base.toString(),
    cumulativeCommissionReversedMinor: '0',
    remainingCommissionMinor: commission.toString(),
  };
}

/** Parent assessment totals must equal the sum of their child lines. */
export function aggregateAssessment(lines = []) {
  return {
    commissionBaseMinor: sumMoney(lines.map((l) => l.commissionBaseMinor), 'assessmentBase'),
    commissionMinor: sumMoney(lines.map((l) => l.commissionMinor), 'assessmentCommission'),
    merchantNetMinor: sumMoney(lines.map((l) => l.merchantNetMinor), 'assessmentNet'),
    cumulativeRefundedCommissionBaseMinor: sumMoney(
      lines.map((l) => l.cumulativeRefundedCommissionBaseMinor ?? '0'),
      'refundedBase',
    ),
    cumulativeCommissionReversedMinor: sumMoney(
      lines.map((l) => l.cumulativeCommissionReversedMinor ?? '0'),
      'reversedCommission',
    ),
  };
}

/** Derive a commission status from line-level reversal progress. */
export function deriveCommissionStatus(lines = [], fallback = 'ACCRUED') {
  if (!lines.length) return fallback;
  const reversed = lines.every(
    (line) => moneyToBigInt(line.remainingCommissionBaseRefundableMinor) === 0n,
  );
  const partial = lines.some(
    (line) => moneyToBigInt(line.cumulativeCommissionReversedMinor) > 0n,
  );
  if (reversed) return 'REVERSED';
  if (partial) return 'PARTIALLY_REVERSED';
  return fallback;
}

/* ------------------------------------------------------------------ */
/* Refund engine                                                        */
/* ------------------------------------------------------------------ */

/**
 * Plan a multi-line refund. Validates cash reconciliation and per-line
 * commissionable base limits BEFORE anything is applied.
 *
 * Proportional reversal is computed independently per targeted line:
 *   targetReversed = (lineCommission * newCumulativeRefundedBase) / lineBase
 * On full refund of a line's commissionable base, the full original
 * commission is reversed so rounding remainders cannot be stranded.
 */
export function planRefund({
  payment = {},
  lines = [],
  cashRefundMinor = '0',
  lineSelections = [],
} = {}) {
  const cash = moneyToBigInt(cashRefundMinor, 'cashRefundMinor');
  if (cash <= 0n) throw new RangeError('Cash refund must be greater than zero');

  const originalRefundable = moneyToBigInt(payment.originalRefundableMinor ?? '0', 'originalRefundableMinor');
  const cumulativeRefunded = moneyToBigInt(payment.cumulativeRefundedMinor ?? '0', 'cumulativeRefundedMinor');
  const remainingRefundable = moneyToBigInt(
    payment.remainingRefundableMinor ?? originalRefundable - cumulativeRefunded,
    'remainingRefundableMinor',
  );
  if (cash > remainingRefundable) {
    throw new RangeError(`Cash refund ${cash} exceeds remaining refundable ${remainingRefundable}`);
  }
  if (cumulativeRefunded + cash > originalRefundable) {
    throw new RangeError('Cash refund would exceed the original refundable amount');
  }

  if (!Array.isArray(lineSelections) || lineSelections.length === 0) {
    throw new RangeError('At least one commission assessment line must be selected');
  }

  const lineMap = new Map(lines.map((line) => [line.id, line]));
  const selectedCashTotal = sumMoney(
    lineSelections.map((s) => s.cashRefundMinor ?? '0'),
    'lineCashRefundMinor',
  );
  if (moneyToBigInt(selectedCashTotal) !== cash) {
    throw new RangeError(
      `Line cash allocations (${selectedCashTotal}) must reconcile with payment cash refund (${cash})`,
    );
  }

  const seen = new Set();
  const lineUpdates = [];
  let totalCommissionReversed = 0n;

  for (const selection of lineSelections) {
    const line = lineMap.get(selection.commissionAssessmentLineId);
    if (!line) {
      throw new RangeError(`Unknown commission assessment line: ${selection.commissionAssessmentLineId}`);
    }
    if (seen.has(line.id)) throw new RangeError(`Duplicate line selection: ${line.id}`);
    seen.add(line.id);

    const selectionCash = moneyToBigInt(selection.cashRefundMinor ?? '0', 'selection.cashRefundMinor');
    if (selectionCash <= 0n) throw new RangeError('Line cash refund must be greater than zero');

    const base = moneyToBigInt(line.commissionBaseMinor, 'line.commissionBaseMinor');
    const commission = moneyToBigInt(line.commissionMinor, 'line.commissionMinor');
    const previousRefundedBase = moneyToBigInt(
      line.cumulativeRefundedCommissionBaseMinor ?? '0',
      'line.cumulativeRefundedCommissionBaseMinor',
    );
    const remainingBase = moneyToBigInt(
      line.remainingCommissionBaseRefundableMinor ?? base - previousRefundedBase,
      'line.remainingCommissionBaseRefundableMinor',
    );
    const baseRefund = moneyToBigInt(
      selection.commissionableBaseRefundMinor ?? '0',
      'commissionableBaseRefundMinor',
    );
    if (baseRefund <= 0n) {
      throw new RangeError('Commissionable base refund must be greater than zero for each line');
    }
    if (baseRefund > remainingBase) {
      throw new RangeError(
        `Commissionable base refund ${baseRefund} exceeds remaining refundable base ${remainingBase} on line ${line.id}`,
      );
    }
    // Under the provisional tax-free/tip-free policy, cash refunded on a line
    // must equal the commissionable base reversed on that line. This keeps
    // payment-level cash and line-level refund allocations reconciled.
    if (selectionCash !== baseRefund) {
      throw new RangeError(
        `Line cash refund ${selectionCash} must equal commissionable base refund ${baseRefund} on line ${line.id}`,
      );
    }

    const newRefundedBase = previousRefundedBase + baseRefund;
    if (newRefundedBase > base) throw new RangeError('Line commissionable base over-refund');

    let targetCumulativeReversed = (commission * newRefundedBase) / base;
    if (newRefundedBase === base) targetCumulativeReversed = commission;
    if (targetCumulativeReversed > commission) targetCumulativeReversed = commission;

    const previousReversed = moneyToBigInt(line.cumulativeCommissionReversedMinor ?? '0');
    const incremental = targetCumulativeReversed - previousReversed;
    if (incremental < 0n) throw new RangeError('Commission reversal must not be negative');

    const newRemainingBase = base - newRefundedBase;
    const newRemainingCommission = commission - targetCumulativeReversed;

    lineUpdates.push({
      commissionAssessmentLineId: line.id,
      cashRefundMinor: selectionCash.toString(),
      commissionableBaseRefundMinor: baseRefund.toString(),
      previousCumulativeRefundedBaseMinor: previousRefundedBase.toString(),
      newCumulativeRefundedBaseMinor: newRefundedBase.toString(),
      newRemainingCommissionBaseRefundableMinor: newRemainingBase.toString(),
      previousCumulativeCommissionReversedMinor: previousReversed.toString(),
      targetCumulativeCommissionReversedMinor: targetCumulativeReversed.toString(),
      incrementalCommissionReversedMinor: incremental.toString(),
      newCumulativeCommissionReversedMinor: targetCumulativeReversed.toString(),
      newRemainingCommissionMinor: newRemainingCommission.toString(),
    });
    totalCommissionReversed += incremental;
  }

  const newCumulativeRefunded = cumulativeRefunded + cash;
  const newRemainingRefundable = originalRefundable - newCumulativeRefunded;

  return {
    cash: {
      refundMinor: cash.toString(),
      originalRefundableMinor: originalRefundable.toString(),
      previousCumulativeRefundedMinor: cumulativeRefunded.toString(),
      newCumulativeRefundedMinor: newCumulativeRefunded.toString(),
      newRemainingRefundableMinor: newRemainingRefundable.toString(),
      fullyRefunded: newRemainingRefundable === 0n,
    },
    lineUpdates,
    totalCommissionReversedMinor: totalCommissionReversed.toString(),
  };
}

/* ------------------------------------------------------------------ */
/* Idempotency intent                                                   */
/* ------------------------------------------------------------------ */

/**
 * Create a unique intent key. Call ONCE per logical checkout / Quick Charge
 * intent; reuse it for retries. This is a local duplicate-click guard only,
 * NOT distributed/webhook idempotency.
 */
export function createIdempotencyKey(prefix = 'intent') {
  const time = Date.now().toString(36);
  const random = Math.floor(Math.random() * 0xffffffff).toString(36);
  return `${prefix}-${time}-${random}`;
}
