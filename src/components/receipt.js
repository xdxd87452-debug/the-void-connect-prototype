import { formatMoney } from '../calculator.js';
import {
  byId,
  getAssessmentForOrder,
  getAssessmentLines,
  getBusiness,
  getJournalsForOrder,
  getOrder,
  getOrderItems,
  getPaymentForOrder,
  getRefundLineAllocations,
  getRefundsForPayment,
  getAllocationsForPayment,
} from '../state.js';
import { esc } from './dom.js';
import { statusBadge } from './status-badges.js';
import { openModal } from './modal.js';

const getMemberForOrder = (state, order) => (order?.memberId ? byId(state.members, order.memberId) : null);

const getAllocationStatusLabel = (allocation) =>
  `${allocation.beneficiaryType} · expected ${allocation.expectedAmountMinor} · actual ${allocation.actualAmountMinor} · ${allocation.allocationStatus}`;

export function receiptMarkup(state, orderId) {
  const order = getOrder(state, orderId);
  if (!order) return '<p>Order not found.</p>';
  const money = (v) => formatMoney(v, state.config.currency);
  const payment = getPaymentForOrder(state, order.id);
  const items = getOrderItems(state, order.id);
  const assessment = getAssessmentForOrder(state, order.id);
  const lines = assessment ? getAssessmentLines(state, assessment.id) : [];
  const allocations = payment ? getAllocationsForPayment(state, payment.id) : [];
  const refunds = payment ? getRefundsForPayment(state, payment.id) : [];
  const business = getBusiness(state, order.businessId);
  const member = getMemberForOrder(state, order);
  const journals = getJournalsForOrder(state, order.id);

  return `
    <div class="receipt">
      <div class="receipt__head">
        <div>
          <p class="eyebrow">Transaction receipt</p>
          <h3 class="tabular">${esc(order.displayId)}</h3>
          <p class="muted">${esc(new Date(order.createdAt).toLocaleString())}</p>
        </div>
        ${statusBadge(order.orderStatus)}
      </div>
      <dl class="receipt__meta">
        <div><dt>Partner</dt><dd>${esc(business?.name ?? '—')}</dd></div>
        <div><dt>Member</dt><dd>${esc(member?.memberNumber ?? 'Guest / none')}${member ? ` · ${esc(member.name)}` : ''}</dd></div>
        <div><dt>Order kind</dt><dd>${esc(order.orderKind)}</dd></div>
        <div><dt>Description</dt><dd>${esc(order.description || '—')}</dd></div>
      </dl>
      <table class="data-table receipt__items">
        <thead><tr><th>Line</th><th class="num">Qty</th><th class="num">Unit</th><th class="num">Base</th></tr></thead>
        <tbody>
          ${items.map((item) => `
            <tr>
              <td>${esc(item.itemNameSnapshot)}</td>
              <td class="num tabular">${esc(item.quantity)}</td>
              <td class="num tabular">${money(item.unitPriceMinor)}</td>
              <td class="num tabular">${money(item.lineCommissionBaseMinor)}</td>
            </tr>
          `).join('') || '<tr><td colspan="4" class="muted">No line items</td></tr>'}
        </tbody>
      </table>
      <div class="receipt__totals">
        <div><span>Subtotal</span><strong class="tabular">${money(order.subtotalMinor)}</strong></div>
        <div><span>Member offer discount</span><strong class="tabular">−${money(order.memberDiscountMinor)}</strong></div>
        <div class="receipt__total"><span>Customer payable</span><strong class="tabular">${money(order.customerPayableMinor)}</strong></div>
        <div><span>Commission base <em>(provisional)</em></span><strong class="tabular">${money(order.commissionBaseMinor)}</strong></div>
      </div>
      ${payment ? `
        <div class="receipt__block">
          <h4>Payment</h4>
          <div class="badge-row">
            ${statusBadge(payment.paymentMode)}
            ${statusBadge(payment.paymentStatus)}
            ${statusBadge(payment.verificationLevel)}
            ${statusBadge(payment.providerFeeBearer, `Fee bearer: ${payment.providerFeeBearer}`)}
          </div>
          <p class="muted">Captured ${money(payment.amountMinor)} · Provider fee ${money(payment.providerFeeMinor)} (tracked separately, does not alter the split). Verification <strong>${esc(payment.verificationLevel)}</strong>.</p>
        </div>
      ` : '<div class="receipt__block"><h4>Payment</h4><p class="muted">No payment captured yet.</p></div>'}
      ${allocations.length ? `
        <div class="receipt__block">
          <h4>Beneficiary allocations</h4>
          ${allocations.map((a) => `
            <div class="receipt__allocation">
              ${statusBadge(a.allocationStatus, getAllocationStatusLabel(a))}
              ${a.failureReason ? `<p class="text-danger">${esc(a.failureReason)}</p>` : ''}
            </div>
          `).join('')}
        </div>
      ` : ''}
      ${assessment ? `
        <div class="receipt__block">
          <h4>Commission assessment</h4>
          <div class="receipt__totals">
            <div><span>Void commission</span><strong class="tabular">${money(assessment.commissionMinor)}</strong></div>
            <div><span>Merchant allocation</span><strong class="tabular">${money(assessment.merchantNetMinor)}</strong></div>
          </div>
          ${statusBadge(assessment.commissionStatus, `Commission: ${assessment.commissionStatus}`)}
          <ul class="detail-list">
            ${lines.map((l) => `<li class="tabular">${esc(l.rateSource)} · ${esc(l.rateBpsSnapshot)} bps · base ${money(l.commissionBaseMinor)} → commission ${money(l.commissionMinor)} · reversed ${money(l.cumulativeCommissionReversedMinor)}</li>`).join('')}
          </ul>
        </div>
      ` : ''}
      ${refunds.length ? `
        <div class="receipt__block">
          <h4>Refunds</h4>
          ${refunds.map((r) => {
            const allocationsForRefund = getRefundLineAllocations(state, r.id);
            return `
              <p class="muted tabular">${esc(new Date(r.createdAt).toLocaleString())} · cash ${money(r.cashRefundMinor)} · commission reversed ${money(r.totalCommissionReversedMinor)} · remaining refundable ${money(r.remainingRefundableMinor)}</p>
              <ul class="detail-list">
                ${allocationsForRefund.map((a) => `<li class="tabular">Line ${esc(a.commissionAssessmentLineId)} · cash ${money(a.cashRefundMinor)} · base ${money(a.commissionableBaseRefundMinor)} · reversed ${money(a.incrementalCommissionReversedMinor)}</li>`).join('')}
              </ul>
            `;
          }).join('')}
        </div>
      ` : ''}
      ${journals.length ? `
        <div class="receipt__block">
          <h4>Simulated ledger</h4>
          ${journals.map((j) => `
            <p class="muted">${esc(j.mem)} · <span class="demo-tag">${esc(j.mark)}</span></p>
            <ul class="detail-list tabular">
              ${j.postings.map((p) => `<li>${esc(p.side)} ${esc(p.account)} — ${money(p.amountMinor)}</li>`).join('')}
            </ul>
          `).join('')}
        </div>
      ` : ''}
      <p class="receipt__disclaimer">Prototype receipt. No real payment, settlement, or bank verification occurred.</p>
    </div>
  `;
}

export function openReceipt(ctx, orderId) {
  return openModal({
    title: 'Receipt details',
    eyebrow: 'Read-only inspection',
    size: 'lg',
    body: receiptMarkup(ctx.state, orderId),
    actions: [{ label: 'Done', value: null, primary: true }],
  });
}
