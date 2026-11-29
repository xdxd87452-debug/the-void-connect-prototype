import test from 'node:test';
import assert from 'node:assert/strict';

import {
  aggregateAssessment,
  buildAssessmentLine,
  calculateCommission,
  createIdempotencyKey,
  DEFAULT_CURRENCY,
  deriveCommissionStatus,
  findApplicableOffer,
  formatMoney,
  GLOBAL_DEFAULT_RATE_BPS,
  moneyToBigInt,
  planRefund,
  quoteCart,
  quoteQuickCharge,
  RATE_SOURCE,
  resolveCommissionRate,
  resolveOfferDiscount,
  sumMoney,
} from '../src/calculator.js';

test('100000 at 10% → 10000 commission / 90000 merchant', () => {
  const result = calculateCommission('100000', '1000');
  assert.equal(result.commissionMinor, '10000');
  assert.equal(result.merchantNetMinor, '90000');
  assert.equal(
    moneyToBigInt(result.commissionMinor) + moneyToBigInt(result.merchantNetMinor),
    100000n,
  );
});

test('33333 at 10% → 3333 commission / 30000 merchant', () => {
  const result = calculateCommission('33333', '1000');
  assert.equal(result.commissionMinor, '3333');
  assert.equal(result.merchantNetMinor, '30000');
});

test('99999 at 10% → 9999 commission / 90000 merchant', () => {
  const result = calculateCommission('99999', '1000');
  assert.equal(result.commissionMinor, '9999');
  assert.equal(result.merchantNetMinor, '90000');
});

test('125500 at 10% → 12550 commission / 112950 merchant', () => {
  const result = calculateCommission('125500', '1000');
  assert.equal(result.commissionMinor, '12550');
  assert.equal(result.merchantNetMinor, '112950');
});

test('values above Number.MAX_SAFE_INTEGER stay exact BigInt strings', () => {
  const huge = '900719925474099300';
  assert.ok(moneyToBigInt(huge) > BigInt(Number.MAX_SAFE_INTEGER));
  const result = calculateCommission(huge, '1000');
  assert.equal(result.commissionMinor, '90071992547409930');
  assert.equal(result.merchantNetMinor, '810647932926689370');

  const formatted = formatMoney(huge, DEFAULT_CURRENCY);
  assert.equal(formatted, '₫900,719,925,474,099,300');
  assert.ok(!formatted.includes('e'));
  assert.ok(!formatted.includes('+'));
  assert.equal(formatMoney(result.merchantNetMinor, DEFAULT_CURRENCY), '₫810,647,932,926,689,370');
  assert.equal(sumMoney([huge, '1']), '900719925474099301');
});

test('rate precedence: partner override > category rate > global default', () => {
  assert.deepEqual(
    resolveCommissionRate({ partnerOverrideBps: '1500', categoryRateBps: '1200', globalDefaultBps: '1000' }),
    { rateBps: '1500', rateSource: RATE_SOURCE.PARTNER_OVERRIDE },
  );
  assert.deepEqual(
    resolveCommissionRate({ partnerOverrideBps: null, categoryRateBps: '1200', globalDefaultBps: '1000' }),
    { rateBps: '1200', rateSource: RATE_SOURCE.CATEGORY_RATE },
  );
  assert.deepEqual(
    resolveCommissionRate({ partnerOverrideBps: '', categoryRateBps: null }),
    { rateBps: GLOBAL_DEFAULT_RATE_BPS.toString(), rateSource: RATE_SOURCE.GLOBAL_DEFAULT },
  );
});

test('mixed-category cart aggregates per-line floored commissions', () => {
  const quote = quoteCart({
    lines: [
      {
        id: 'l1',
        catalogItemId: 'item-a',
        itemNameSnapshot: 'A',
        quantity: 2,
        unitPriceMinor: '33333',
        lineDiscountMinor: '0',
        rateBps: '1000',
        rateSource: 'CATEGORY_RATE',
        commissionCategoryIdSnapshot: 'cc-a',
      },
      {
        id: 'l2',
        catalogItemId: 'item-b',
        itemNameSnapshot: 'B',
        quantity: 1,
        unitPriceMinor: '100000',
        lineDiscountMinor: '5000',
        rateBps: '1500',
        rateSource: 'PARTNER_OVERRIDE',
        commissionCategoryIdSnapshot: 'cc-b',
      },
    ],
  });

  assert.equal(quote.subtotalMinor, '166666');
  assert.equal(quote.memberDiscountMinor, '5000');
  assert.equal(quote.commissionBaseMinor, '161666');
  assert.equal(quote.customerPayableMinor, '161666');
  assert.equal(quote.lines[0].lineCommissionMinor, '6666'); // 66666 * 10% floored
  assert.equal(quote.lines[1].lineCommissionMinor, '14250'); // 95000 * 15%
  assert.equal(quote.commissionMinor, '20916');
  assert.equal(quote.merchantNetMinor, '140750');
  assert.equal(
    moneyToBigInt(quote.commissionMinor) + moneyToBigInt(quote.merchantNetMinor),
    moneyToBigInt(quote.commissionBaseMinor),
  );

  const lines = quote.lines.map((line, index) =>
    buildAssessmentLine({
      id: `line-${index}`,
      assessmentId: 'assessment-1',
      commissionBaseMinor: line.lineCommissionBaseMinor,
      rateBpsSnapshot: line.rateBpsSnapshot,
      rateSource: line.rateSourceSnapshot,
      commissionCategoryIdSnapshot: line.commissionCategoryIdSnapshot,
    }),
  );
  const aggregate = aggregateAssessment(lines);
  assert.equal(aggregate.commissionMinor, quote.commissionMinor);
  assert.equal(aggregate.merchantNetMinor, quote.merchantNetMinor);
});

test('quickChargeEligible gates Quick Charge perks; product offers never leak', () => {
  const businessOffer = {
    id: 'offer-1',
    businessId: 'biz-1',
    catalogItemId: null,
    tierId: 'tier-plus',
    discountType: 'FIXED',
    discountValueMinor: '50000',
    quickChargeEligible: true,
  };
  const productOffer = { ...businessOffer, id: 'offer-2', catalogItemId: 'item-1' };

  assert.equal(
    resolveOfferDiscount({ offer: businessOffer, tierId: 'tier-plus', context: 'QUICK_CHARGE', quickChargePerkSelected: true, amountMinor: '500000' }),
    '50000',
  );
  assert.equal(
    resolveOfferDiscount({ offer: businessOffer, tierId: 'tier-plus', context: 'QUICK_CHARGE', quickChargePerkSelected: false, amountMinor: '500000' }),
    '0',
  );
  assert.equal(
    resolveOfferDiscount({ offer: productOffer, tierId: 'tier-plus', context: 'QUICK_CHARGE', quickChargePerkSelected: true, amountMinor: '500000' }),
    '0',
  );
  assert.equal(
    resolveOfferDiscount({ offer: businessOffer, tierId: 'tier-core', context: 'QUICK_CHARGE', quickChargePerkSelected: true, amountMinor: '500000' }),
    '0',
  );
  assert.equal(
    resolveOfferDiscount({ offer: productOffer, tierId: 'tier-plus', context: 'CART', catalogItemId: 'item-2', amountMinor: '500000' }),
    '0',
  );
  assert.equal(
    resolveOfferDiscount({ offer: productOffer, tierId: 'tier-plus', context: 'CART', catalogItemId: 'item-1', amountMinor: '500000' }),
    '50000',
  );
  assert.equal(
    findApplicableOffer({ offers: [productOffer, businessOffer], businessId: 'biz-1', tierId: 'tier-plus', catalogItemId: 'item-1' })?.id,
    'offer-2',
  );
  assert.equal(
    findApplicableOffer({ offers: [productOffer, businessOffer], businessId: 'biz-1', tierId: 'tier-core' }),
    null,
  );
});

test('Quick Charge uses resolved rate and optional eligible discount', () => {
  const quote = quoteQuickCharge({
    amountMinor: '33333',
    discountMinor: '0',
    rateBps: '1000',
    rateSource: 'MERCHANT_CONFIRMED_DEMO',
  });
  assert.equal(quote.commissionMinor, '3333');
  assert.equal(quote.merchantNetMinor, '30000');
  assert.equal(quote.customerPayableMinor, '33333');
});

test('multi-step partial refunds track cash and per-line base, absorbing final rounding remainder', () => {
  const line = buildAssessmentLine({
    id: 'line-1',
    assessmentId: 'a1',
    commissionBaseMinor: '100000',
    rateBpsSnapshot: '3333',
    rateSource: RATE_SOURCE.PARTNER_OVERRIDE,
  });
  assert.equal(line.commissionMinor, '33330');

  const payment = {
    originalRefundableMinor: '100000',
    cumulativeRefundedMinor: '0',
    remainingRefundableMinor: '100000',
  };

  const step1 = planRefund({
    payment,
    lines: [line],
    cashRefundMinor: '33333',
    lineSelections: [
      { commissionAssessmentLineId: 'line-1', cashRefundMinor: '33333', commissionableBaseRefundMinor: '33333' },
    ],
  });
  assert.equal(step1.lineUpdates[0].incrementalCommissionReversedMinor, '11109');
  assert.equal(step1.cash.newRemainingRefundableMinor, '66667');

  const after1 = {
    ...line,
    cumulativeRefundedCommissionBaseMinor: step1.lineUpdates[0].newCumulativeRefundedBaseMinor,
    remainingCommissionBaseRefundableMinor: step1.lineUpdates[0].newRemainingCommissionBaseRefundableMinor,
    cumulativeCommissionReversedMinor: step1.lineUpdates[0].newCumulativeCommissionReversedMinor,
  };
  const applyCash = (previous, cash) => ({
    originalRefundableMinor: cash.originalRefundableMinor,
    cumulativeRefundedMinor: cash.newCumulativeRefundedMinor,
    remainingRefundableMinor: cash.newRemainingRefundableMinor,
  });
  const payment2 = applyCash(payment, step1.cash);

  const step2 = planRefund({
    payment: payment2,
    lines: [after1],
    cashRefundMinor: '33333',
    lineSelections: [
      { commissionAssessmentLineId: 'line-1', cashRefundMinor: '33333', commissionableBaseRefundMinor: '33333' },
    ],
  });
  assert.equal(step2.lineUpdates[0].incrementalCommissionReversedMinor, '11110');
  assert.equal(step2.cash.newRemainingRefundableMinor, '33334');

  const after2 = {
    ...after1,
    cumulativeRefundedCommissionBaseMinor: step2.lineUpdates[0].newCumulativeRefundedBaseMinor,
    remainingCommissionBaseRefundableMinor: step2.lineUpdates[0].newRemainingCommissionBaseRefundableMinor,
    cumulativeCommissionReversedMinor: step2.lineUpdates[0].newCumulativeCommissionReversedMinor,
  };
  const payment3 = applyCash(payment, step2.cash);

  const step3 = planRefund({
    payment: payment3,
    lines: [after2],
    cashRefundMinor: '33334',
    lineSelections: [
      { commissionAssessmentLineId: 'line-1', cashRefundMinor: '33334', commissionableBaseRefundMinor: '33334' },
    ],
  });
  // Full base refund reverses the entire original commission: no stranded minors.
  assert.equal(step3.lineUpdates[0].newCumulativeCommissionReversedMinor, '33330');
  assert.equal(step3.lineUpdates[0].newRemainingCommissionBaseRefundableMinor, '0');
  assert.equal(step3.lineUpdates[0].newRemainingCommissionMinor, '0');
  assert.equal(step3.cash.newRemainingRefundableMinor, '0');
  assert.equal(step3.cash.fullyRefunded, true);
  assert.equal(deriveCommissionStatus([{ ...after2, ...{ cumulativeCommissionReversedMinor: '33330', remainingCommissionBaseRefundableMinor: '0' } }]), 'REVERSED');
});

test('refund validation rejects invalid cash and per-line base amounts', () => {
  const line = buildAssessmentLine({
    id: 'line-1',
    assessmentId: 'a1',
    commissionBaseMinor: '500000',
    rateBpsSnapshot: '1000',
  });
  const payment = {
    originalRefundableMinor: '500000',
    cumulativeRefundedMinor: '0',
    remainingRefundableMinor: '500000',
  };
  const base = { payment, lines: [line] };

  assert.throws(() => planRefund({ ...base, cashRefundMinor: '0' }), /greater than zero/);
  assert.throws(() => planRefund({ ...base, cashRefundMinor: '-1' }), /greater than zero/);
  assert.throws(() => planRefund({ ...base, cashRefundMinor: '500001' }), /exceeds remaining refundable/);
  assert.throws(
    () => planRefund({
      ...base,
      cashRefundMinor: '100000',
      lineSelections: [
        { commissionAssessmentLineId: 'line-1', cashRefundMinor: '99999', commissionableBaseRefundMinor: '100000' },
      ],
    }),
    /must reconcile/,
  );
  assert.throws(
    () => planRefund({
      ...base,
      cashRefundMinor: '100000',
      lineSelections: [
        { commissionAssessmentLineId: 'line-1', cashRefundMinor: '100000', commissionableBaseRefundMinor: '500001' },
      ],
    }),
    /exceeds remaining refundable base/,
  );
});

test('refunds can target different assessment lines independently', () => {
  const lines = [
    buildAssessmentLine({ id: 'l1', assessmentId: 'a1', commissionBaseMinor: '200000', rateBpsSnapshot: '1000' }),
    buildAssessmentLine({ id: 'l2', assessmentId: 'a1', commissionBaseMinor: '300000', rateBpsSnapshot: '1500' }),
  ];
  const plan = planRefund({
    payment: {
      originalRefundableMinor: '500000',
      cumulativeRefundedMinor: '0',
      remainingRefundableMinor: '500000',
    },
    lines,
    cashRefundMinor: '200000',
    lineSelections: [
      { commissionAssessmentLineId: 'l1', cashRefundMinor: '100000', commissionableBaseRefundMinor: '100000' },
      { commissionAssessmentLineId: 'l2', cashRefundMinor: '100000', commissionableBaseRefundMinor: '100000' },
    ],
  });
  assert.equal(plan.lineUpdates.length, 2);
  assert.equal(plan.lineUpdates[0].incrementalCommissionReversedMinor, '10000');
  assert.equal(plan.lineUpdates[1].incrementalCommissionReversedMinor, '15000');
  assert.equal(plan.totalCommissionReversedMinor, '25000');
});

test('idempotency keys are unique per intent', () => {
  const a = createIdempotencyKey('checkout');
  const b = createIdempotencyKey('quick-charge');
  assert.notEqual(a, b);
  assert.match(a, /^checkout-/);
  assert.match(b, /^quick-charge-/);
});
