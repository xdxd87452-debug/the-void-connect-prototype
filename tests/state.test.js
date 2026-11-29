import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateCommission,
  quoteCartLine,
  resolveCommissionRate,
  resolveOfferDiscount,
  sumMoney,
} from '../src/calculator.js';
import { createSeedState } from '../src/mock-data.js';
import {
  byId,
  computeAdminMetrics,
  createDraftOrder,
  executeRefund,
  generateInvoice,
  getAssessmentLines,
  getMembershipForMember,
  getOrderItems,
  getPaymentForOrder,
  isAssessmentInvoiceable,
  isMemberEntitled,
  markInvoicePaid,
  reconcileAllocation,
  recordFailedAttempt,
  regenerateQrToken,
  revokeCard,
  setGlobalDefaultRate,
  submitTransaction,
  updateBusiness,
  updateCommissionCategory,
  updateOffer,
  verificationSnapshot,
} from '../src/state.js';

function createMode2Transaction(state, {
  intentKey,
  amountMinor = '100000',
  rateBps = '1000',
  businessId = 'biz-kanso',
} = {}) {
  const lines = [
    quoteCartLine({
      itemNameSnapshot: 'Mode 2 test item',
      quantity: '1',
      unitPriceMinor: amountMinor,
      rateBpsSnapshot: rateBps,
      rateSourceSnapshot: 'GLOBAL_DEFAULT',
    }),
  ];
  return submitTransaction(state, {
    intentKey,
    orderKind: 'CART',
    memberId: 'mem-alex',
    businessId,
    mode: 'MODE_2_DIRECT',
    lines,
    description: 'Mode 2 invoice/refund test',
  });
}

function refundLine(state, paymentId, cashRefundMinor) {
  const payment = byId(state.payments, paymentId);
  const assessment = state.commissionAssessments.find((a) => a.orderId === payment.orderId);
  const line = getAssessmentLines(state, assessment.id)[0];
  return executeRefund(state, {
    paymentId,
    cashRefundMinor,
    lineSelections: [{
      commissionAssessmentLineId: line.id,
      cashRefundMinor,
      commissionableBaseRefundMinor: cashRefundMinor,
    }],
  });
}

/* ------------------------------------------------------------------ */
/* 1. Membership entitlement                                            */
/* ------------------------------------------------------------------ */

test('expired membership with active card/QR grants no benefits', () => {
  const state = createSeedState();
  const snapshot = verificationSnapshot(state, 'mem-jordan');
  assert.equal(snapshot.membership.status, 'EXPIRED');
  assert.equal(snapshot.card.status, 'ACTIVE');
  assert.equal(snapshot.token.status, 'ACTIVE');
  assert.equal(isMemberEntitled(state, 'mem-jordan'), false);
  assert.equal(isMemberEntitled(state, 'mem-jordan', { requirePosVerification: true }), false);
  assert.equal(snapshot.canTransact, false);
  assert.ok(snapshot.reasons.includes('membership not active'));
});

test('membership validity dates are enforced even when status says ACTIVE', () => {
  const state = createSeedState();
  const membership = getMembershipForMember(state, 'mem-maya');
  membership.status = 'ACTIVE';
  membership.validFrom = '2030-01-01';
  membership.validUntil = '2099-12-31';
  assert.equal(isMemberEntitled(state, 'mem-maya'), false, 'future validFrom blocks benefits');

  membership.validFrom = '2020-01-01';
  membership.validUntil = '2021-12-31';
  assert.equal(isMemberEntitled(state, 'mem-maya'), false, 'past validUntil blocks benefits');

  membership.validUntil = '2099-12-31';
  assert.equal(isMemberEntitled(state, 'mem-maya'), true, 'valid active membership grants benefits');
});

test('POS entitlement additionally requires active card and QR token', () => {
  const state = createSeedState();
  assert.equal(isMemberEntitled(state, 'mem-alex', { requirePosVerification: true }), true);
  revokeCard(state, 'card-alex');
  assert.equal(isMemberEntitled(state, 'mem-alex'), true, 'checkout tier benefit survives card revocation');
  assert.equal(isMemberEntitled(state, 'mem-alex', { requirePosVerification: true }), false);
  assert.throws(() => regenerateQrToken(state, 'card-alex'), /revoked card/);
});

/* ------------------------------------------------------------------ */
/* 2. Commission rate bounds                                            */
/* ------------------------------------------------------------------ */

test('commission rates are integers between 0 and 10000 bps', () => {
  const state = createSeedState();
  assert.deepEqual(calculateCommission('100000', '10000'), {
    commissionMinor: '100000',
    merchantNetMinor: '0',
  }, '100% commission leaves zero merchant allocation');
  assert.deepEqual(calculateCommission('100000', '0'), {
    commissionMinor: '0',
    merchantNetMinor: '100000',
  });
  assert.throws(() => calculateCommission('100000', '10001'), /between 0 and 10000/);
  assert.throws(() => calculateCommission('100000', '-1'), /between 0 and 10000/);
  assert.throws(() => resolveCommissionRate({ partnerOverrideBps: '12000' }), /partnerOverrideBps/);
  assert.throws(() => resolveCommissionRate({ globalDefaultBps: '12000' }), /globalDefaultBps/);
  assert.throws(
    () => resolveOfferDiscount({
      offer: {
        businessId: 'biz-kanso', catalogItemId: null, tierId: 'tier-plus',
        discountType: 'PERCENT', discountBps: '12000', quickChargeEligible: false,
      },
      tierId: 'tier-plus', amountMinor: '100000',
    }),
    /discountBps|rateBps/,
  );

  assert.throws(() => setGlobalDefaultRate(state, '10001'), /global default rate/);
  assert.equal(state.config.globalDefaultRateBps, '1000', 'invalid global rate did not mutate state');
  setGlobalDefaultRate(state, '10000');
  assert.equal(state.config.globalDefaultRateBps, '10000');

  assert.throws(() => updateCommissionCategory(state, 'cc-beverages', '10001'), /category rate/);
  assert.throws(() => updateBusiness(state, 'biz-kanso', { customCommissionRateBps: '10001' }), /partner override/);
  assert.throws(
    () => updateOffer(state, 'offer-kanso-plus', { discountType: 'PERCENT', discountBps: '10001' }),
    /percentage discount/,
  );
  updateCommissionCategory(state, 'cc-beverages', '10000');
  updateBusiness(state, 'biz-kanso', { customCommissionRateBps: '0' });
  updateOffer(state, 'offer-kanso-plus', { discountType: 'PERCENT', discountBps: '10000' });
});

/* ------------------------------------------------------------------ */
/* 3. Allocation reconciliation                                         */
/* ------------------------------------------------------------------ */

test('allocation can only be SETTLED at exactly the expected amount', () => {
  const state = createSeedState();
  const allocation = byId(state.paymentAllocations, 'alloc-243-merchant');
  assert.equal(allocation.expectedAmountMinor, '450000');
  assert.equal(allocation.allocationStatus, 'RECONCILIATION_REQUIRED');

  assert.throws(() => reconcileAllocation(state, allocation.id, '100000'), /actual equals expected/);
  assert.throws(() => reconcileAllocation(state, allocation.id, '-1'), /negative/);
  assert.throws(() => reconcileAllocation(state, allocation.id, '450001'), /exceeds/);
  assert.equal(allocation.allocationStatus, 'RECONCILIATION_REQUIRED', 'partial amount never settled');

  reconcileAllocation(state, allocation.id, '450000');
  assert.equal(allocation.allocationStatus, 'SETTLED');
  assert.equal(allocation.actualAmountMinor, '450000');
  assert.equal(allocation.failureReason, null);
});

/* ------------------------------------------------------------------ */
/* 4. Invoice lifecycle + ledger                                        */
/* ------------------------------------------------------------------ */

test('invoices accept uninvoiced Mode 2 assessments with remaining commission', () => {
  const state = createSeedState();
  assert.equal(isAssessmentInvoiceable(state, byId(state.commissionAssessments, 'assessment-242')), true);
  assert.equal(isAssessmentInvoiceable(state, byId(state.commissionAssessments, 'assessment-241')), false);
  assert.equal(isAssessmentInvoiceable(state, byId(state.commissionAssessments, 'assessment-243')), false);

  assert.throws(
    () => generateInvoice(state, 'biz-kanso', ['assessment-241']),
    /Mode 1 split assessments cannot be invoiced/,
  );
  assert.throws(
    () => generateInvoice(state, 'biz-northstar', ['assessment-243']),
    /Mode 1 split assessments cannot be invoiced/,
  );

  const invoice = generateInvoice(state, 'biz-northstar', ['assessment-242']);
  assert.equal(invoice.invoiceStatus, 'ISSUED');
  assert.throws(
    () => generateInvoice(state, 'biz-northstar', ['assessment-242']),
    /already been invoiced/,
  );
  assert.throws(
    () => generateInvoice(state, 'biz-northstar', ['assessment-242', 'assessment-242']),
    /Duplicate assessment/,
  );

  // A partially reversed assessment remains invoiceable for its remaining net
  // commission, not its original gross commission.
  const partiallyReversed = createSeedState();
  const line = getAssessmentLines(partiallyReversed, 'assessment-242')[0];
  line.cumulativeCommissionReversedMinor = '1000';
  line.remainingCommissionMinor = '2333';
  const assessment = byId(partiallyReversed.commissionAssessments, 'assessment-242');
  assessment.commissionStatus = 'PARTIALLY_REVERSED';
  assert.equal(isAssessmentInvoiceable(partiallyReversed, assessment), true);
  const partialInvoice = generateInvoice(partiallyReversed, 'biz-northstar', ['assessment-242']);
  assert.equal(partialInvoice.totalCommissionMinor, '2333');
  assert.equal(partialInvoice.amountDueMinor, '2333');
});

test('invoice payment posts one balanced simulated journal', () => {
  const state = createSeedState();
  const invoice = generateInvoice(state, 'biz-northstar', ['assessment-242']);
  markInvoicePaid(state, invoice.id);

  assert.equal(invoice.invoiceStatus, 'PAID');
  assert.equal(byId(state.commissionAssessments, 'assessment-242').commissionStatus, 'PAID');
  const journals = state.ledgerJournals.filter((j) => j.orderId === invoice.id);
  assert.equal(journals.length, 1);
  const journal = journals[0];
  assert.equal(journal.mark, 'SIMULATED_DEMO_ONLY');
  const debits = sumMoney(journal.postings.filter((p) => p.side === 'DEBIT').map((p) => p.amountMinor));
  const credits = sumMoney(journal.postings.filter((p) => p.side === 'CREDIT').map((p) => p.amountMinor));
  assert.equal(debits, invoice.totalCommissionMinor);
  assert.equal(credits, invoice.totalCommissionMinor);
  assert.ok(journal.postings.some((p) => p.side === 'DEBIT' && p.account.includes('Simulated Bank')));
  assert.ok(journal.postings.some((p) => p.side === 'CREDIT' && p.account.includes('Merchant Commission Receivable')));

  assert.throws(() => markInvoicePaid(state, invoice.id), /already PAID/);
  assert.equal(state.ledgerJournals.filter((j) => j.orderId === invoice.id).length, 1);
});

/* ------------------------------------------------------------------ */
/* 5. Invoice/refund accounting sequences                               */
/* ------------------------------------------------------------------ */

test('A. partial refund before invoice bills only the remaining Mode 2 commission', () => {
  const state = createSeedState();
  const { assessment, payment } = createMode2Transaction(state, {
    intentKey: 'mode2-refund-before-invoice',
  });
  assert.equal(assessment.commissionMinor, '10000');
  assert.equal(isAssessmentInvoiceable(state, assessment), true);

  const result = refundLine(state, payment.id, '40000');
  assert.equal(result.refund.totalCommissionReversedMinor, '4000');
  assert.equal(assessment.commissionStatus, 'PARTIALLY_REVERSED');
  assert.equal(isAssessmentInvoiceable(state, assessment), true);

  // Seed Mode 2 assessment-242 (3,333) + this assessment's remaining 6,000.
  assert.equal(computeAdminMetrics(state).outstandingReceivables, '9333');

  const invoice = generateInvoice(state, 'biz-kanso', [assessment.id]);
  assert.equal(invoice.totalCommissionMinor, '6000', 'invoice uses remaining, not original gross');
  assert.equal(invoice.amountDueMinor, '6000');
  assert.equal(assessment.commissionStatus, 'INVOICED');

  markInvoicePaid(state, invoice.id);
  assert.equal(invoice.paidAmountMinor, '6000');
  const journal = state.ledgerJournals.find(
    (j) => j.orderId === invoice.id && j.memo.includes('invoice payment'),
  );
  assert.equal(sumMoney(journal.postings.filter((p) => p.side === 'DEBIT').map((p) => p.amountMinor)), '6000');
  assert.equal(sumMoney(journal.postings.filter((p) => p.side === 'CREDIT').map((p) => p.amountMinor)), '6000');
});

test('B. refund after invoice issue creates an adjustment and reduces amount due', () => {
  const state = createSeedState();
  const { assessment, payment } = createMode2Transaction(state, {
    intentKey: 'mode2-refund-after-issue',
  });
  const invoice = generateInvoice(state, 'biz-kanso', [assessment.id]);
  assert.equal(invoice.totalCommissionMinor, '10000');
  assert.equal(invoice.amountDueMinor, '10000');

  const result = refundLine(state, payment.id, '30000');
  assert.equal(result.refund.totalCommissionReversedMinor, '3000');
  assert.ok(result.invoiceAdjustment, 'an invoice adjustment/credit note is created');
  assert.equal(result.invoiceAdjustment.amountMinor, '3000');
  assert.equal(state.invoiceAdjustments.length, 1);

  assert.equal(invoice.totalCommissionMinor, '10000', 'original billed total is preserved for audit');
  assert.equal(invoice.adjustmentsMinor, '3000');
  assert.equal(invoice.amountDueMinor, '7000');
  assert.equal(invoice.invoiceStatus, 'ADJUSTED');

  markInvoicePaid(state, invoice.id);
  assert.equal(invoice.paidAmountMinor, '7000', 'only the reduced amount is collected');
  const journal = state.ledgerJournals.find(
    (j) => j.orderId === invoice.id && j.memo.includes('invoice payment'),
  );
  assert.equal(sumMoney(journal.postings.filter((p) => p.side === 'DEBIT').map((p) => p.amountMinor)), '7000');
  assert.equal(sumMoney(journal.postings.filter((p) => p.side === 'CREDIT').map((p) => p.amountMinor)), '7000');
  assert.throws(() => markInvoicePaid(state, invoice.id), /already PAID/);
});

test('C. refund after invoice payment creates a merchant credit note and balanced journal', () => {
  const state = createSeedState();
  const first = createMode2Transaction(state, { intentKey: 'mode2-refund-after-payment' });
  const invoice = generateInvoice(state, 'biz-kanso', [first.assessment.id]);
  markInvoicePaid(state, invoice.id);
  assert.equal(invoice.paidAmountMinor, '10000');

  const result = refundLine(state, first.payment.id, '30000');
  assert.equal(result.refund.totalCommissionReversedMinor, '3000');
  assert.ok(result.creditNote, 'a merchant credit note is created');
  assert.equal(result.creditNote.amountMinor, '3000');
  assert.equal(result.creditNote.remainingAmountMinor, '3000');
  assert.equal(result.creditNote.status, 'OPEN');

  // The historical paid invoice is not mutated.
  assert.equal(invoice.totalCommissionMinor, '10000');
  assert.equal(invoice.invoiceStatus, 'PAID');
  assert.equal(invoice.paidAmountMinor, '10000');

  const creditJournal = state.ledgerJournals.find((j) => j.orderId === result.creditNote.id);
  assert.equal(creditJournal.mark, 'SIMULATED_DEMO_ONLY');
  const debits = sumMoney(creditJournal.postings.filter((p) => p.side === 'DEBIT').map((p) => p.amountMinor));
  const credits = sumMoney(creditJournal.postings.filter((p) => p.side === 'CREDIT').map((p) => p.amountMinor));
  assert.equal(debits, '3000');
  assert.equal(credits, '3000');
  assert.ok(creditJournal.postings.some((p) => p.side === 'DEBIT' && p.account.includes('Void Commission Income')));
  assert.ok(creditJournal.postings.some((p) => p.side === 'CREDIT' && p.account.includes('Merchant Credit Balance')));

  const metrics = computeAdminMetrics(state);
  assert.equal(metrics.commissionReversed, '3000');
  assert.equal(metrics.merchantCreditBalance, '3000');

  // The credit is reflected in the next invoice: 5,000 billed − 3,000 credit.
  const second = createMode2Transaction(state, {
    intentKey: 'mode2-next-invoice-after-credit',
    amountMinor: '50000',
  });
  const secondInvoice = generateInvoice(state, 'biz-kanso', [second.assessment.id]);
  assert.equal(secondInvoice.totalCommissionMinor, '5000');
  assert.equal(secondInvoice.creditAppliedMinor, '3000');
  assert.equal(secondInvoice.amountDueMinor, '2000');
  assert.equal(result.creditNote.status, 'APPLIED');
  assert.equal(result.creditNote.remainingAmountMinor, '0');

  markInvoicePaid(state, secondInvoice.id);
  assert.equal(secondInvoice.paidAmountMinor, '2000');
});

/* ------------------------------------------------------------------ */
/* 6. Refund reconciliation across differently rated lines              */
/* ------------------------------------------------------------------ */

test('multi-line partial refund reconciles cash and commissionable base per line', () => {
  const state = createSeedState();
  const lines = [
    quoteCartLine({
      itemNameSnapshot: 'Line A', quantity: '1', unitPriceMinor: '100000',
      rateBpsSnapshot: '1000', rateSourceSnapshot: 'GLOBAL_DEFAULT',
    }),
    quoteCartLine({
      itemNameSnapshot: 'Line B', quantity: '1', unitPriceMinor: '100000',
      rateBpsSnapshot: '1500', rateSourceSnapshot: 'PARTNER_OVERRIDE',
    }),
  ];
  const result = submitTransaction(state, {
    intentKey: 'test-multiline-refund',
    orderKind: 'CART',
    memberId: 'mem-alex',
    businessId: 'biz-kanso',
    mode: 'MODE_1_SPLIT',
    lines,
    description: 'multi-line refund test',
  });
  const assessment = byId(state.commissionAssessments, result.assessment.id);
  const assessmentLines = getAssessmentLines(state, assessment.id);
  assert.equal(assessmentLines.length, 2);
  assert.equal(assessmentLines[0].rateBpsSnapshot, '1000');
  assert.equal(assessmentLines[1].rateBpsSnapshot, '1500');

  assert.throws(() => executeRefund(state, {
    paymentId: result.payment.id,
    cashRefundMinor: '30000',
    lineSelections: [
      { commissionAssessmentLineId: assessmentLines[0].id, cashRefundMinor: '10000', commissionableBaseRefundMinor: '10000' },
      { commissionAssessmentLineId: assessmentLines[1].id, cashRefundMinor: '20000', commissionableBaseRefundMinor: '15000' },
    ],
  }), /must equal commissionable base refund/);

  const refundResult = executeRefund(state, {
    paymentId: result.payment.id,
    cashRefundMinor: '30000',
    lineSelections: [
      { commissionAssessmentLineId: assessmentLines[0].id, cashRefundMinor: '10000', commissionableBaseRefundMinor: '10000' },
      { commissionAssessmentLineId: assessmentLines[1].id, cashRefundMinor: '20000', commissionableBaseRefundMinor: '20000' },
    ],
    note: 'partial across two rates',
  });
  const allocations = state.refundLineAllocations.filter((a) => a.refundId === refundResult.refund.id);
  assert.equal(allocations.length, 2);
  assert.equal(sumMoney(allocations.map((a) => a.cashRefundMinor)), '30000');
  for (const allocation of allocations) {
    assert.equal(allocation.cashRefundMinor, allocation.commissionableBaseRefundMinor);
  }
  assert.equal(result.payment.remainingRefundableMinor, '170000');
  assert.equal(result.payment.paymentStatus, 'PARTIALLY_REFUNDED');
  assert.equal(assessment.commissionStatus, 'PARTIALLY_REVERSED');
  assert.equal(sumMoney(assessmentLines.map((l) => l.cumulativeCommissionReversedMinor)), '4000');
});

/* ------------------------------------------------------------------ */
/* 7. Draft retry preservation                                          */
/* ------------------------------------------------------------------ */

test('retry reuses the frozen draft quote and validates business/member', () => {
  const state = createSeedState();
  const originalLines = [
    {
      catalogItemId: null, itemNameSnapshot: 'Frozen item', quantity: '2',
      unitPriceMinor: '100000', lineDiscountMinor: '5000',
      rateBpsSnapshot: '1000', rateSourceSnapshot: 'GLOBAL_DEFAULT',
    },
  ];
  const draft = createDraftOrder(state, {
    orderKind: 'CART', memberId: 'mem-alex', businessId: 'biz-kanso',
    lines: originalLines, description: 'draft retry test',
  });
  recordFailedAttempt(state, { orderId: draft.id });
  const originalPayable = draft.customerPayableMinor;

  assert.throws(() => submitTransaction(state, {
    intentKey: 'retry-wrong-business', existingOrderId: draft.id,
    businessId: 'biz-atlas', memberId: 'mem-alex', lines: originalLines,
  }), /business\/member does not match/);
  assert.throws(() => submitTransaction(state, {
    intentKey: 'retry-wrong-member', existingOrderId: draft.id,
    businessId: 'biz-kanso', memberId: 'mem-maya', lines: originalLines,
  }), /business\/member does not match/);

  const changedLines = [{ ...originalLines[0], unitPriceMinor: '999999', quantity: '7' }];
  const retried = submitTransaction(state, {
    intentKey: 'retry-valid', existingOrderId: draft.id,
    businessId: 'biz-kanso', memberId: 'mem-alex', lines: changedLines,
    mode: 'MODE_1_SPLIT',
  });
  assert.equal(retried.order.id, draft.id);
  assert.equal(retried.order.customerPayableMinor, originalPayable);
  const storedItems = getOrderItems(state, draft.id);
  assert.equal(storedItems.length, 1);
  assert.equal(storedItems[0].unitPriceMinor, '100000');
  assert.equal(storedItems[0].quantity, '2');
  assert.equal(storedItems[0].lineDiscountMinor, '5000');
  assert.equal(getPaymentForOrder(state, draft.id).amountMinor, originalPayable);
  assert.equal(state.orders.filter((o) => o.id === draft.id).length, 1);
});

/* ------------------------------------------------------------------ */
/* 8. Admin receivables and seed consistency                            */
/* ------------------------------------------------------------------ */

test('admin receivables are Mode 2 only; Mode 1 exceptions stay in split metrics', () => {
  const state = createSeedState();
  assert.equal(byId(state.commissionAssessments, 'assessment-243').commissionStatus, 'PAID');
  const metrics = computeAdminMetrics(state);
  assert.equal(metrics.outstandingReceivables, '3333', 'only Mode 2 VC-000242 accrued commission');
  assert.equal(metrics.commissionAwaitingSplit, '10800', 'unsettled VOID split allocation remains visible');
  assert.equal(metrics.reconciliationCount, 1, 'merchant allocation exception remains in reconciliation queue');
});
