import { bind, esc, emptyState, fieldValue } from '../../components/dom.js';
import { statusBadge } from '../../components/status-badges.js';
import {
  getAssessmentForOrder,
  getBusiness,
  getPaymentForOrder,
} from '../../state.js';
import { money, pageHead } from '../shared.js';

const filters = { mode: 'ALL', status: 'ALL' };

const getAllocationStatusLabel = (a) =>
  `${a.beneficiaryType} · expected ${a.expectedAmountMinor} · actual ${a.actualAmountMinor} · ${a.allocationStatus}`;

function list(ctx) {
  const { state } = ctx;
  return state.orders
    .filter((o) => o.businessId === state.activeBusinessId)
    .filter((o) => {
      const payment = getPaymentForOrder(state, o.id);
      return filters.mode === 'ALL' || payment?.paymentMode === filters.mode;
    })
    .filter((o) => filters.status === 'ALL' || o.orderStatus === filters.status)
    .slice()
    .reverse();
}

function tableMarkup(ctx) {
  const orders = list(ctx);
  if (!orders.length) return emptyState('No matching transactions', 'Adjust the filters or execute a Quick Charge.');
  const { state } = ctx;
  return `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Order</th><th>Kind</th><th class="num">Payable</th><th>Order status</th><th>Payment / verification</th><th>Allocations</th><th>Commission / invoice</th><th></th></tr></thead>
        <tbody>
          ${orders.map((order) => {
            const payment = getPaymentForOrder(state, order.id);
            const assessment = getAssessmentForOrder(state, order.id);
            const allocations = state.paymentAllocations.filter((a) => a.paymentId === payment?.id);
            const invoice = assessment?.invoiceId ? state.merchantInvoices.find((i) => i.id === assessment.invoiceId) : null;
            return `
              <tr>
                <td class="tabular">${esc(order.displayId)}<div class="muted" style="font-size:10px">${esc(new Date(order.createdAt).toLocaleDateString())}</div></td>
                <td><span class="mini-label">${esc(order.orderKind.replace('_', ' '))}</span></td>
                <td class="num tabular">${money(state, order.customerPayableMinor)}</td>
                <td>${statusBadge(order.orderStatus)}</td>
                <td>${payment ? `<div class="row" style="gap:4px">${statusBadge(payment.paymentStatus)}${statusBadge(payment.verificationLevel)}</div><div class="mini-label">${esc(payment.paymentMode.replace('_', ' '))}</div>` : '<span class="muted">No payment</span>'}</td>
                <td>${allocations.length ? allocations.map((a) => `<div style="margin-bottom:3px">${statusBadge(a.allocationStatus, getAllocationStatusLabel(a))}</div>`).join('') : '<span class="muted">No provider split rows</span>'}</td>
                <td>${assessment ? `${statusBadge(assessment.commissionStatus)}${invoice ? `<div class="mini-label">${esc(invoice.invoiceNumber)} · ${esc(invoice.invoiceStatus)}</div>` : ''}` : '<span class="muted">Not assessed</span>'}</td>
                <td><button class="button button--ghost button--small" type="button" data-action="tx-receipt" data-id="${esc(order.id)}">Receipt</button></td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

export function render(ctx) {
  const { state } = ctx;
  return `
    <section class="page">
      ${pageHead('Transactions & commissions', `Partner ledger for ${getBusiness(state, state.activeBusinessId)?.name ?? '—'}. Each status column is an independent state model.`)}
      <div class="row" style="margin-bottom:14px">
        <select class="select" name="mode" data-action="tx-mode" aria-label="Filter payment mode" style="max-width:190px">
          <option value="ALL">All payment modes</option>
          <option value="MODE_1_SPLIT">Mode 1 · Split</option>
          <option value="MODE_2_DIRECT">Mode 2 · Direct</option>
        </select>
        <select class="select" name="status" data-action="tx-status" aria-label="Filter order status" style="max-width:190px">
          <option value="ALL">All order statuses</option>
          ${['PAID', 'AWAITING_PAYMENT', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED', 'CANCELLED', 'EXPIRED'].map((s) => `<option value="${s}">${s}</option>`).join('')}
        </select>
      </div>
      <div class="panel"><div class="panel__body panel__body--tight" id="tx-table">${tableMarkup(ctx)}</div></div>
    </section>
  `;
}

export function mount(ctx, root) {
  const refresh = () => {
    const host = root.querySelector('#tx-table');
    if (host) host.innerHTML = tableMarkup(ctx);
  };
  bind(root, 'tx-mode', () => { filters.mode = fieldValue(root, 'mode'); refresh(); });
  bind(root, 'tx-status', () => { filters.status = fieldValue(root, 'status'); refresh(); });
  bind(root, 'tx-receipt', (_event, target) => ctx.openReceipt(target.dataset.id));
}
