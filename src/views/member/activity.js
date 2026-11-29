import { bind, esc, emptyState } from '../../components/dom.js';
import { statusBadge } from '../../components/status-badges.js';
import {
  getAssessmentForOrder,
  getAllocationsForPayment,
  getBusiness,
  getPaymentForOrder,
  getActiveMember,
} from '../../state.js';
import { money, pageHead } from '../shared.js';

const filter = { kind: 'ALL' };

const getAllocationStatusLabel = (a) =>
  `${a.beneficiaryType} · expected ${a.expectedAmountMinor} · actual ${a.actualAmountMinor} · ${a.allocationStatus}`;

function rows(ctx) {
  const { state } = ctx;
  const member = getActiveMember(state);
  return state.orders
    .filter((o) => o.memberId === member?.id)
    .filter((o) => filter.kind === 'ALL' || o.orderKind === filter.kind)
    .slice()
    .reverse();
}

function tableMarkup(ctx) {
  const { state } = ctx;
  const orders = rows(ctx);
  if (!orders.length) return emptyState('No matching activity', 'Orders and Quick Charges for the active member appear here.');
  return `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr><th>Order</th><th>Partner</th><th class="num">Payable</th><th>Order</th><th>Payment / verification</th><th>Allocations</th><th>Commission</th><th></th></tr>
        </thead>
        <tbody>
          ${orders.map((order) => {
            const payment = getPaymentForOrder(state, order.id);
            const assessment = getAssessmentForOrder(state, order.id);
            const allocations = payment ? getAllocationsForPayment(state, payment.id) : [];
            return `
              <tr>
                <td>
                  <div class="tabular">${esc(order.displayId)}</div>
                  <div class="mini-label">${esc(order.orderKind.replace('_', ' '))}</div>
                  <div class="muted" style="font-size:10px">${esc(new Date(order.createdAt).toLocaleDateString())}</div>
                </td>
                <td>${esc(getBusiness(state, order.businessId)?.name ?? '—')}<div class="muted" style="font-size:10px">${esc(order.description ?? '')}</div></td>
                <td class="num tabular">${money(state, order.customerPayableMinor)}</td>
                <td>${statusBadge(order.orderStatus)}</td>
                <td>
                  ${payment ? `
                    <div class="row" style="gap:4px">${statusBadge(payment.paymentStatus)}${statusBadge(payment.verificationLevel)}</div>
                    <div class="muted" style="font-size:10px">${esc(payment.paymentMode.replace('_', ' '))} · fee ${money(state, payment.providerFeeMinor)} (${esc(payment.providerFeeBearer)})</div>
                  ` : '<span class="muted">No payment</span>'}
                </td>
                <td>
                  ${allocations.length ? allocations.map((a) => `<div style="margin-bottom:3px">${statusBadge(a.allocationStatus, getAllocationStatusLabel(a))}</div>`).join('') : '<span class="muted">No provider split rows</span>'}
                </td>
                <td>${assessment ? statusBadge(assessment.commissionStatus) : '<span class="muted">Not assessed</span>'}</td>
                <td><button class="button button--ghost button--small" type="button" data-action="receipt" data-id="${esc(order.id)}">Receipt</button></td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

export function render(ctx) {
  return `
    <section class="page">
      ${pageHead('Activity', 'Order and Quick Charge history. Order, payment, allocation, and commission statuses are tracked independently.')}
      <div class="row" style="margin-bottom:14px">
        <div class="segmented" role="group" aria-label="Order kind">
          <button class="${filter.kind === 'ALL' ? 'is-active' : ''}" type="button" data-action="kind" data-value="ALL">All</button>
          <button class="${filter.kind === 'CART' ? 'is-active' : ''}" type="button" data-action="kind" data-value="CART">Cart orders</button>
          <button class="${filter.kind === 'QUICK_CHARGE' ? 'is-active' : ''}" type="button" data-action="kind" data-value="QUICK_CHARGE">Quick Charges</button>
        </div>
      </div>
      <div class="panel"><div class="panel__body panel__body--tight" id="activity-table">${tableMarkup(ctx)}</div></div>
    </section>
  `;
}

export function mount(ctx, root) {
  const refresh = () => {
    const host = root.querySelector('#activity-table');
    if (host) host.innerHTML = tableMarkup(ctx);
  };
  bind(root, 'kind', (_event, target) => {
    filter.kind = target.dataset.value;
    root.querySelectorAll('[data-action="kind"]').forEach((b) => b.classList.toggle('is-active', b.dataset.value === filter.kind));
    refresh();
  });
  bind(root, 'receipt', (_event, target) => ctx.openReceipt(target.dataset.id));
}
