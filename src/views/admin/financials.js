import { bind, bindChange, bindInput, checked, esc, fieldValue } from '../../components/dom.js';
import { formatMoney, moneyToBigInt, sumMoney } from '../../calculator.js';
import { statusBadge } from '../../components/status-badges.js';
import {
  byId,
  executeRefund,
  flagDispute,
  getAssessmentCommissionSummary,
  getAssessmentForOrder,
  getAssessmentLines,
  getBusiness,
  getOrder,
  getPaymentForOrder,
  reconcileAllocation,
} from '../../state.js';
import { money, pageHead } from '../shared.js';

let tab = 'ORDERS';
let refundPaymentId = null;
let refundRequestedCash = null;

const getAllocationStatusLabel = (a) =>
  `${a.beneficiaryType} · expected ${a.expectedAmountMinor} · actual ${a.actualAmountMinor}`;

function ordersMarkup(ctx) {
  const { state } = ctx;
  return `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Order</th><th>Partner</th><th class="num">Payable</th><th>Order</th><th>Payment / verification</th><th>Commission</th><th>Actions</th></tr></thead>
        <tbody>
          ${state.orders.slice().reverse().map((order) => {
            const payment = getPaymentForOrder(state, order.id);
            const assessment = getAssessmentForOrder(state, order.id);
            const summary = assessment ? getAssessmentCommissionSummary(state, assessment) : null;
            return `
              <tr>
                <td class="tabular">${esc(order.displayId)}<div class="mini-label">${esc(order.orderKind.replace('_', ' '))}</div></td>
                <td>${esc(getBusiness(state, order.businessId)?.name ?? '—')}</td>
                <td class="num tabular">${money(state, order.customerPayableMinor)}</td>
                <td>${statusBadge(order.orderStatus)}</td>
                <td>${payment ? `<div class="row" style="gap:4px">${statusBadge(payment.paymentStatus)}${statusBadge(payment.verificationLevel)}</div><div class="mini-label">fee ${money(state, payment.providerFeeMinor)} · ${esc(payment.providerFeeBearer)}</div>` : '—'}</td>
                <td>${assessment ? `${statusBadge(assessment.commissionStatus)}<div class="mini-label tabular">remaining ${money(state, summary.remainingCommissionMinor)}</div>${moneyToBigInt(summary.reversedCommissionMinor) > 0n ? `<div class="mini-label tabular">reversed ${money(state, summary.reversedCommissionMinor)}</div>` : ''}` : '—'}</td>
                <td>
                  <div class="row" style="gap:5px">
                    <button class="button button--ghost button--small" type="button" data-action="receipt" data-id="${esc(order.id)}">Receipt</button>
                    ${payment ? `<button class="button button--ghost button--small" type="button" data-action="refund-for" data-id="${esc(payment.id)}">Refund</button>` : ''}
                    ${order.orderStatus !== 'DISPUTED' && order.orderStatus !== 'AWAITING_PAYMENT' ? `<button class="button button--small button--danger" type="button" data-action="dispute" data-id="${esc(order.id)}">Flag dispute</button>` : ''}
                  </div>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function allocationsMarkup(ctx) {
  const { state } = ctx;
  return `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Payment</th><th>Beneficiary</th><th class="num">Expected</th><th class="num">Actual</th><th>Status</th><th>Failure reason</th><th>Reconcile</th></tr></thead>
        <tbody>
          ${state.paymentAllocations.map((a) => {
            const payment = state.payments.find((p) => p.id === a.paymentId);
            const order = state.orders.find((o) => o.id === payment?.orderId);
            return `
              <tr>
                <td class="tabular">${esc(order?.displayId ?? a.paymentId)}<div class="mini-label">${esc(a.paymentId)}</div></td>
                <td>${esc(a.beneficiaryType)}</td>
                <td class="num tabular">${money(state, a.expectedAmountMinor)}</td>
                <td class="num tabular">${money(state, a.actualAmountMinor)}</td>
                <td>${statusBadge(a.allocationStatus)}</td>
                <td class="${a.failureReason ? 'text-danger' : 'muted'}">${esc(a.failureReason ?? '—')}</td>
                <td>
                  ${a.allocationStatus === 'RECONCILIATION_REQUIRED' ? `
                    <div class="row" style="gap:5px">
                      <input class="input tabular" name="confirmed-${esc(a.id)}" value="${esc(a.expectedAmountMinor)}" style="max-width:110px" aria-label="Confirmed amount for ${esc(a.id)}" />
                      <button class="button button--small" type="button" data-action="resolve" data-id="${esc(a.id)}">Resolve</button>
                    </div>
                  ` : '<span class="muted">—</span>'}
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function disputesMarkup(ctx) {
  const { state } = ctx;
  const disputed = state.orders.filter((o) => o.orderStatus === 'DISPUTED' || state.payments.some((p) => p.orderId === o.id && p.paymentStatus === 'DISPUTED'));
  if (!disputed.length) return '<p class="muted">No disputes flagged.</p>';
  return `<div class="stack">${disputed.map((order) => {
    const payment = getPaymentForOrder(state, order.id);
    return `
      <div class="notice notice--danger">
        <strong class="tabular">${esc(order.displayId)} · ${esc(getBusiness(state, order.businessId)?.name ?? '—')}</strong>
        <span>${money(state, order.customerPayableMinor)} · order ${esc(order.orderStatus)} · payment ${esc(payment?.paymentStatus ?? '—')}</span>
        <div class="row" style="margin-top:8px"><button class="button button--small button--ghost" type="button" data-action="receipt" data-id="${esc(order.id)}">Inspect receipt</button></div>
      </div>
    `;
  }).join('')}</div>`;
}

function ledgerMarkup(ctx) {
  const { state } = ctx;
  if (!state.ledgerJournals.length) return '<p class="muted">No simulated journal entries yet.</p>';
  return `<div class="stack">${state.ledgerJournals.slice().reverse().map((j) => {
    const debits = sumMoney(j.postings.filter((p) => p.side === 'DEBIT').map((p) => p.amountMinor));
    const credits = sumMoney(j.postings.filter((p) => p.side === 'CREDIT').map((p) => p.amountMinor));
    const balanced = debits === credits;
    const order = getOrder(state, j.orderId);
    return `
      <div class="panel">
        <div class="panel__head">
          <div><h3 class="panel__title">${esc(j.memo)}</h3><p class="mini-label tabular">${esc(order?.displayId ?? j.orderId)} · ${esc(new Date(j.createdAt).toLocaleString())}</p></div>
          <div class="row">${statusBadge(balanced ? 'SETTLED' : 'RECONCILIATION_REQUIRED', balanced ? 'BALANCED' : 'UNBALANCED')}<span class="demo-tag">${esc(j.mark)}</span></div>
        </div>
        <div class="panel__body panel__body--tight">
          <ul class="detail-list tabular" style="font-size:12px">
            ${j.postings.map((p) => `<li>${esc(p.side)} · ${esc(p.account)} — ${money(state, p.amountMinor)}</li>`).join('')}
          </ul>
          <p class="hint tabular" style="margin-top:8px">Debits ${money(state, debits)} · Credits ${money(state, credits)}</p>
        </div>
      </div>
    `;
  }).join('')}</div>`;
}

function refundFormMarkup(ctx) {
  const { state } = ctx;
  const payments = state.payments.filter((p) => p.paymentStatus !== 'FAILED' && p.paymentStatus !== 'CANCELLED');
  const payment = byId(state.payments, refundPaymentId) ?? null;
  return `
    <div class="panel">
      <div class="panel__head"><h2 class="panel__title">Execute refund (BigInt engine)</h2></div>
      <div class="panel__body">
        <div class="field" style="margin-bottom:14px">
          <label class="field__label" for="refund-payment">Payment</label>
          <select class="select" id="refund-payment" name="refundPaymentId" data-action="refund-payment">
            <option value="">Select a payment…</option>
            ${payments.map((p) => {
              const order = getOrder(state, p.orderId);
              return `<option value="${esc(p.id)}" ${p.id === refundPaymentId ? 'selected' : ''}>${esc(order?.displayId ?? p.id)} · ${esc(p.paymentMode)} · remaining ${esc(p.remainingRefundableMinor)}</option>`;
            }).join('')}
          </select>
        </div>
        ${payment ? refundLinesMarkup(ctx, payment) : '<p class="muted">Select a payment to plan a cash refund and per-line commissionable base reversal.</p>'}
      </div>
    </div>
  `;
}

const lineRemainingBase = (line) => moneyToBigInt(line?.remainingCommissionBaseRefundableMinor ?? '0');

function eligibleRefundLines(state, payment) {
  const assessment = getAssessmentForOrder(state, payment.orderId);
  if (!assessment) return [];
  return getAssessmentLines(state, assessment.id).filter((line) => lineRemainingBase(line) > 0n);
}

/**
 * Distribute a cash refund across selected lines, capped by each line's
 * remaining commissionable base. Under the tax-free/tip-free policy cash and
 * base reversal are the same number, so totals always reconcile.
 */
function distributeRefund(lines, requestedCash, selectedIds = null) {
  const eligible = lines.filter((line) =>
    lineRemainingBase(line) > 0n && (!selectedIds || selectedIds.has(line.id)),
  );
  const totalCapacity = eligible.reduce((acc, line) => acc + lineRemainingBase(line), 0n);
  let target = moneyToBigInt(requestedCash ?? '0');
  if (target < 0n) target = 0n;
  if (target > totalCapacity) target = totalCapacity;

  const allocations = new Map(eligible.map((line) => [line.id, 0n]));
  let remaining = target;
  let capacity = totalCapacity;
  let guard = 0;
  while (remaining > 0n && capacity > 0n && guard < 12) {
    guard += 1;
    let assignedThisPass = 0n;
    for (const line of eligible) {
      const cap = lineRemainingBase(line);
      const current = allocations.get(line.id);
      if (current >= cap) continue;
      const share = (remaining * cap) / capacity;
      const give = share > cap - current ? cap - current : share;
      allocations.set(line.id, current + give);
      assignedThisPass += give;
    }
    remaining -= assignedThisPass;
    if (assignedThisPass === 0n) break;
    capacity = eligible.reduce((acc, line) => acc + (lineRemainingBase(line) - allocations.get(line.id)), 0n);
  }
  // Place any sub-unit rounding remainder on lines that still have capacity so
  // the distributed total exactly matches the requested cash amount.
  for (const line of eligible) {
    if (remaining <= 0n) break;
    const cap = lineRemainingBase(line);
    const current = allocations.get(line.id);
    if (current < cap) {
      allocations.set(line.id, current + 1n);
      remaining -= 1n;
    }
  }

  const cash = eligible.reduce((acc, line) => acc + allocations.get(line.id), 0n);
  return { cash, allocations };
}

function refundLinesMarkup(ctx, payment) {
  const { state } = ctx;
  const assessment = getAssessmentForOrder(state, payment.orderId);
  const allLines = assessment ? getAssessmentLines(state, assessment.id) : [];
  if (!allLines.length) return '<p class="text-danger">No commission assessment lines available for this payment.</p>';

  const eligible = allLines.filter((line) => lineRemainingBase(line) > 0n);
  const exhausted = allLines.filter((line) => lineRemainingBase(line) === 0n);
  const requested = refundRequestedCash ?? payment.remainingRefundableMinor ?? '0';
  const distribution = distributeRefund(eligible, requested);

  return `
    <div class="notice notice--warning" style="margin-bottom:12px">
      <strong>Remaining cash refundable: ${money(state, payment.remainingRefundableMinor)}</strong>
      Cash and commissionable base are equal on every line under the tax-free/tip-free demo policy. Line values are capped at each line's remaining refundable base.
    </div>
    <div class="form-grid">
      <div class="field">
        <label class="field__label" for="cash-total">Total cash refund (minor units)</label>
        <input class="input tabular" id="cash-total" name="cashTotal" value="${esc(distribution.cash.toString())}" max="${esc(payment.remainingRefundableMinor)}" data-action="refund-cash-total" />
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Select</th><th>Line</th><th class="num">Remaining base</th><th class="num">Cumulative reversed</th><th class="num">Cash allocation</th><th class="num">Base reversal</th></tr></thead>
          <tbody>
            ${eligible.map((line) => `
              <tr>
                <td><input type="checkbox" name="select-${esc(line.id)}" data-action="refund-line-select" data-id="${esc(line.id)}" checked aria-label="Select line ${esc(line.id)}" /></td>
                <td class="mini-label">${esc(line.id)}</td>
                <td class="num tabular">${money(state, line.remainingCommissionBaseRefundableMinor)}</td>
                <td class="num tabular">${money(state, line.cumulativeCommissionReversedMinor)}</td>
                <td><input class="input tabular" name="cash-${esc(line.id)}" value="${esc((distribution.allocations.get(line.id) ?? 0n).toString())}" max="${esc(line.remainingCommissionBaseRefundableMinor)}" style="max-width:120px" data-action="refund-line-cash" data-id="${esc(line.id)}" aria-label="Cash refund for ${esc(line.id)}" /></td>
                <td><input class="input tabular" name="base-${esc(line.id)}" value="${esc((distribution.allocations.get(line.id) ?? 0n).toString())}" style="max-width:120px" readonly aria-label="Commissionable base refund for ${esc(line.id)}" /></td>
              </tr>
            `).join('')}
            ${exhausted.map((line) => `
              <tr style="opacity:0.55">
                <td><input type="checkbox" disabled aria-label="Line ${esc(line.id)} fully refunded" /></td>
                <td class="mini-label">${esc(line.id)}</td>
                <td class="num tabular">0</td>
                <td class="num tabular">${money(state, line.cumulativeCommissionReversedMinor)}</td>
                <td class="num muted">fully refunded</td>
                <td class="num muted">0</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div class="field">
        <label class="field__label" for="refund-note">Note</label>
        <input class="input" id="refund-note" name="refundNote" placeholder="e.g. Customer cancellation" />
      </div>
      <div><button class="button button--primary" type="button" data-action="execute-refund">Execute refund</button></div>
    </div>
  `;
}

function refundsMarkup(ctx) {
  const { state } = ctx;
  const refunds = state.refunds.slice().reverse();
  return `
    <div class="grid grid--sidebar">
      ${refundFormMarkup(ctx)}
      <div class="stack">
        <div class="panel">
          <div class="panel__head"><h2 class="panel__title">Refund history</h2></div>
          <div class="panel__body panel__body--tight">
            ${refunds.map((r) => {
              const allocations = state.refundLineAllocations.filter((a) => a.refundId === r.id);
              const order = getOrder(state, r.orderId);
              return `
                <div class="list-item">
                  <div class="list-item__main">
                    <div class="list-item__title tabular">${esc(order?.displayId ?? r.orderId)}</div>
                    <div class="list-item__meta tabular">cash ${money(state, r.cashRefundMinor)} · reversed ${money(state, r.totalCommissionReversedMinor)} · remaining ${money(state, r.remainingRefundableMinor)}</div>
                    <div class="mini-label">${allocations.length} line allocation(s) · ${esc(r.note || 'no note')}</div>
                  </div>
                </div>
              `;
            }).join('') || '<p class="muted">No refunds executed yet.</p>'}
          </div>
        </div>
      </div>
    </div>
  `;
}

function contentMarkup(ctx) {
  if (tab === 'ORDERS') return ordersMarkup(ctx);
  if (tab === 'ALLOCATIONS') return allocationsMarkup(ctx);
  if (tab === 'DISPUTES') return disputesMarkup(ctx);
  if (tab === 'LEDGER') return ledgerMarkup(ctx);
  return refundsMarkup(ctx);
}

export function render(ctx) {
  return `
    <section class="page">
      ${pageHead('Financial monitoring & refunds', 'Inspect orders, independent beneficiary allocations, disputes, simulated journals, and execute partial or full refunds.')}
      <div class="row" style="margin-bottom:14px">
        <div class="segmented" role="group" aria-label="Financial view">
          ${['ORDERS', 'ALLOCATIONS', 'DISPUTES', 'LEDGER', 'REFUNDS'].map((t) => `<button class="${tab === t ? 'is-active' : ''}" type="button" data-action="tab" data-value="${t}">${t}</button>`).join('')}
        </div>
      </div>
      <div class="panel"><div class="panel__body panel__body--tight" id="financial-content">${contentMarkup(ctx)}</div></div>
    </section>
  `;
}

export function mount(ctx, root) {
  const refresh = () => {
    const host = root.querySelector('#financial-content');
    if (host) host.innerHTML = contentMarkup(ctx);
  };
  bind(root, 'tab', (_event, target) => {
    tab = target.dataset.value;
    root.querySelectorAll('[data-action="tab"]').forEach((b) => b.classList.toggle('is-active', b.dataset.value === tab));
    refresh();
  });
  bind(root, 'receipt', (_event, target) => ctx.openReceipt(target.dataset.id));
  bind(root, 'dispute', (_event, target) => {
    ctx.commit((state) => flagDispute(state, target.dataset.id), 'Order flagged as disputed', 'warning');
  });
  bind(root, 'refund-for', (_event, target) => {
    refundPaymentId = target.dataset.id;
    tab = 'REFUNDS';
    ctx.rerender();
  });
  bind(root, 'resolve', (_event, target) => {
    const input = root.querySelector(`[name="confirmed-${target.dataset.id}"]`);
    try {
      ctx.commit((state) => reconcileAllocation(state, target.dataset.id, input?.value ?? '0'), 'Allocation resolved to SETTLED', 'success');
    } catch (error) { ctx.toast(error.message, 'error'); }
  });
  const currentRefundPayment = () => byId(ctx.state.payments, refundPaymentId);
  const safeBigInt = (value) => {
    try { return moneyToBigInt(value); } catch { return null; }
  };
  const selectedLineIds = () => {
    const ids = new Set();
    root.querySelectorAll('[data-action="refund-line-select"]').forEach((box) => {
      if (box.checked) ids.add(box.dataset.id);
    });
    return ids;
  };
  const applyDistribution = () => {
    const payment = currentRefundPayment();
    if (!payment) return;
    const lines = eligibleRefundLines(ctx.state, payment);
    const requested = safeBigInt(refundRequestedCash ?? fieldValue(root, 'cashTotal'));
    const distribution = distributeRefund(lines, requested ?? '0', selectedLineIds());
    const totalInput = root.querySelector('[name="cashTotal"]');
    if (totalInput) totalInput.value = distribution.cash.toString();
    lines.forEach((line) => {
      const value = (distribution.allocations.get(line.id) ?? 0n).toString();
      const cashInput = root.querySelector(`[name="cash-${line.id}"]`);
      const baseInput = root.querySelector(`[name="base-${line.id}"]`);
      if (cashInput) cashInput.value = value;
      if (baseInput) baseInput.value = value;
    });
  };

  bindChange(root, 'refund-payment', (event) => {
    refundPaymentId = event.target.value || null;
    refundRequestedCash = currentRefundPayment()?.remainingRefundableMinor ?? null;
    refresh();
  });
  bindInput(root, 'refund-cash-total', () => {
    const raw = fieldValue(root, 'cashTotal');
    if (safeBigInt(raw) === null) return;
    refundRequestedCash = raw;
    applyDistribution();
  });
  bindChange(root, 'refund-line-select', applyDistribution);
  bindInput(root, 'refund-line-cash', (event) => {
    const line = getAssessmentLines(
      ctx.state,
      getAssessmentForOrder(ctx.state, currentRefundPayment()?.orderId)?.id,
    ).find((item) => item.id === event.target.dataset.id);
    const entered = safeBigInt(event.target.value);
    if (!line || entered === null) return;
    const cap = lineRemainingBase(line);
    const capped = entered < 0n ? 0n : entered > cap ? cap : entered;
    event.target.value = capped.toString();
    const baseInput = root.querySelector(`[name="base-${event.target.dataset.id}"]`);
    if (baseInput) baseInput.value = capped.toString();
    const ids = selectedLineIds();
    const total = sumMoney(
      [...ids].map((id) => root.querySelector(`[name="cash-${id}"]`)?.value ?? '0'),
    );
    refundRequestedCash = total;
    const totalInput = root.querySelector('[name="cashTotal"]');
    if (totalInput) totalInput.value = total;
  });
  bind(root, 'execute-refund', () => {
    try {
      const payment = currentRefundPayment();
      if (!payment) throw new Error('Select a payment first');
      const lineSelections = eligibleRefundLines(ctx.state, payment)
        .filter((line) => checked(root, `select-${line.id}`))
        .map((line) => ({
          commissionAssessmentLineId: line.id,
          cashRefundMinor: fieldValue(root, `cash-${line.id}`),
          commissionableBaseRefundMinor: fieldValue(root, `base-${line.id}`),
        }));
      if (!lineSelections.length) throw new Error('Select at least one refundable line');
      const cashRefundMinor = sumMoney(lineSelections.map((line) => line.cashRefundMinor));
      const result = ctx.mutate((state) => executeRefund(state, {
        paymentId: payment.id,
        cashRefundMinor,
        lineSelections,
        note: fieldValue(root, 'refundNote'),
      }));
      ctx.toast(`Refund executed: ${formatMoney(result.refund.cashRefundMinor, ctx.state.config.currency)} cash, ${formatMoney(result.refund.totalCommissionReversedMinor, ctx.state.config.currency)} commission reversed`, 'success');
      refundRequestedCash = null;
      ctx.rerender();
    } catch (error) {
      ctx.toast(error.message, 'error');
    }
  });
}
