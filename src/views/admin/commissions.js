import { bind, bindChange, checked, esc, fieldValue } from '../../components/dom.js';
import { statusBadge } from '../../components/status-badges.js';
import {
  byId,
  generateInvoice,
  getAssessmentCommissionSummary,
  getBusiness,
  getOpenMerchantCreditBalance,
  isAssessmentInvoiceable,
  markInvoicePaid,
  setGlobalDefaultRate,
  updateBusiness,
  updateCommissionCategory,
} from '../../state.js';
import { money, pageHead, rateBadge } from '../shared.js';
import { moneyToBigInt, resolveCommissionRate } from '../../calculator.js';

let invoiceBusinessId = null;

export function render(ctx) {
  const { state } = ctx;
  if (!invoiceBusinessId) invoiceBusinessId = state.activeBusinessId ?? state.businesses[0]?.id ?? null;
  // Invoice eligibility is shared with generateInvoice(): Mode 2 with any net
  // commission remaining (ACCRUED or PARTIALLY_REVERSED), uninvoiced. No
  // already-invoiced or Mode 1 assessment can be selected twice.
  const invoiceable = state.commissionAssessments.filter(
    (a) => a.businessId === invoiceBusinessId && isAssessmentInvoiceable(state, a, invoiceBusinessId),
  );
  const openCreditBalance = getOpenMerchantCreditBalance(state, invoiceBusinessId);

  return `
    <section class="page">
      ${pageHead('Commission & invoice management', 'Configure rates for future transactions only. Snapshots on existing assessment lines never change. Mode 2 receivables can be invoiced and marked paid.')}

      <div class="grid grid--2">
        <div class="panel">
          <div class="panel__head"><h2 class="panel__title">Global default rate</h2>${rateBadge('GLOBAL_DEFAULT', state.config.globalDefaultRateBps)}</div>
          <div class="panel__body">
            <div class="inline-form">
              <div class="field">
                <label class="field__label" for="global-rate">Basis points (default 1000 = 10%)</label>
                <input class="input tabular" id="global-rate" name="globalRate" type="number" min="0" max="10000" step="1" value="${esc(state.config.globalDefaultRateBps)}" />
              </div>
              <button class="button" type="button" data-action="save-global">Save</button>
            </div>
            <p class="policy-note" style="margin-top:12px">${esc(state.config.policyNote)}</p>
          </div>
        </div>
        <div class="panel">
          <div class="panel__head"><h2 class="panel__title">Rate precedence</h2></div>
          <div class="panel__body panel__body--tight">
            <div class="badge-pair"><span class="badge-pair__label">1 · Partner override</span>${statusBadge('PARTNER_OVERRIDE')}</div>
            <div class="badge-pair"><span class="badge-pair__label">2 · Commission category</span>${statusBadge('CATEGORY_RATE')}</div>
            <div class="badge-pair"><span class="badge-pair__label">3 · Global default</span>${statusBadge('GLOBAL_DEFAULT')}</div>
            <p class="hint" style="margin-top:10px">Resolved per line and snapshotted at transaction creation.</p>
          </div>
        </div>
      </div>

      <div class="panel" style="margin-top:16px">
        <div class="panel__head"><h2 class="panel__title">Commission category rates</h2><span class="muted" style="font-size:11px">Blank = fall through to global default</span></div>
        <div class="panel__body panel__body--tight">
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Category</th><th>Default rate (bps)</th><th>Resolved example</th><th></th></tr></thead>
              <tbody>
                ${state.commissionCategories.map((c) => {
                  const resolved = resolveCommissionRate({ categoryRateBps: c.defaultCommissionRateBps, globalDefaultBps: state.config.globalDefaultRateBps });
                  return `
                    <tr>
                      <td>${esc(c.name)}</td>
                      <td><input class="input tabular" name="cat-${esc(c.id)}" type="number" min="0" max="10000" step="1" value="${esc(c.defaultCommissionRateBps ?? '')}" placeholder="global" style="max-width:120px" aria-label="Rate for ${esc(c.name)}" /></td>
                      <td>${rateBadge(resolved.rateSource, resolved.rateBps)}</td>
                      <td><button class="button button--small" type="button" data-action="save-category" data-id="${esc(c.id)}">Save</button></td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="panel" style="margin-top:16px">
        <div class="panel__head"><h2 class="panel__title">Partner overrides</h2></div>
        <div class="panel__body panel__body--tight">
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Business</th><th>Override (bps)</th><th>Effective source</th><th></th></tr></thead>
              <tbody>
                ${state.businesses.map((b) => {
                  const resolved = resolveCommissionRate({
                    partnerOverrideBps: b.customCommissionRateBps,
                    globalDefaultBps: state.config.globalDefaultRateBps,
                  });
                  return `
                    <tr>
                      <td>${esc(b.name)}</td>
                      <td><input class="input tabular" name="partner-${esc(b.id)}" type="number" min="0" max="10000" step="1" value="${esc(b.customCommissionRateBps ?? '')}" placeholder="none" style="max-width:120px" aria-label="Override for ${esc(b.name)}" /></td>
                      <td>${rateBadge(resolved.rateSource, resolved.rateBps)}</td>
                      <td><button class="button button--small" type="button" data-action="save-partner" data-id="${esc(b.id)}">Save</button></td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="panel" style="margin-top:16px">
        <div class="panel__head">
          <h2 class="panel__title">Mode 2 merchant commission invoices</h2>
          <select class="select" name="invoiceBusiness" data-action="invoice-business" aria-label="Business for invoice" style="max-width:220px">
            ${state.businesses.map((b) => `<option value="${esc(b.id)}" ${b.id === invoiceBusinessId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}
          </select>
        </div>
        <div class="panel__body">
          <div class="stack">
            ${openCreditBalance !== '0' ? `
              <div class="notice notice--info">
                <strong>Merchant credit available: ${money(state, openCreditBalance)}</strong>
                <span>Open credit notes are applied automatically to the next invoice for this business.</span>
              </div>
            ` : ''}
            ${invoiceable.length ? `
              <div class="table-wrap">
                <table class="data-table">
                  <thead><tr><th>Select</th><th>Order</th><th>Source</th><th>Remaining commission</th><th>Status</th></tr></thead>
                  <tbody>
                    ${invoiceable.map((a) => {
                      const order = state.orders.find((o) => o.id === a.orderId);
                      const payment = state.payments.find((p) => p.id === a.paymentId);
                      const summary = getAssessmentCommissionSummary(state, a);
                      return `
                        <tr>
                          <td><label class="checkbox"><input type="checkbox" name="assessment-${esc(a.id)}" checked /><span class="mini-label">select</span></label></td>
                          <td class="tabular">${esc(order?.displayId ?? a.orderId)}</td>
                          <td>${payment ? statusBadge(payment.paymentMode) : '—'}</td>
                          <td class="num tabular">${money(state, summary.remainingCommissionMinor)}${moneyToBigInt(summary.reversedCommissionMinor) > 0n ? `<div class="mini-label">reversed ${money(state, summary.reversedCommissionMinor)}</div>` : ''}</td>
                          <td>${statusBadge(a.commissionStatus)}</td>
                        </tr>
                      `;
                    }).join('')}
                  </tbody>
                </table>
              </div>
              <div><button class="button button--primary" type="button" data-action="generate-invoice">Generate invoice</button></div>
            ` : '<p class="muted">No invoiceable assessments for this business.</p>'}
            <div class="divider"></div>
            <h3 class="panel__title">Issued invoices</h3>
            ${state.merchantInvoices.length ? `
              <div class="table-wrap">
                <table class="data-table">
                  <thead><tr><th>Invoice</th><th>Business</th><th class="num">Billed</th><th class="num">Adjustments</th><th class="num">Amount due</th><th>Status</th><th></th></tr></thead>
                  <tbody>
                    ${state.merchantInvoices.map((inv) => {
                      const adjustments = moneyToBigInt(inv.adjustmentsMinor ?? '0');
                      const creditApplied = moneyToBigInt(inv.creditAppliedMinor ?? '0');
                      const amountDue = moneyToBigInt(inv.amountDueMinor ?? inv.totalCommissionMinor);
                      const payable = ['ISSUED', 'ADJUSTED'].includes(inv.invoiceStatus) && amountDue > 0n;
                      return `
                        <tr>
                          <td class="tabular">${esc(inv.invoiceNumber)}</td>
                          <td>${esc(getBusiness(state, inv.businessId)?.name ?? '—')}</td>
                          <td class="num tabular">${money(state, inv.totalCommissionMinor)}</td>
                          <td class="num tabular">${adjustments + creditApplied > 0n ? money(state, (adjustments + creditApplied).toString()) : '—'}</td>
                          <td class="num tabular">${money(state, amountDue.toString())}</td>
                          <td>${statusBadge(inv.invoiceStatus)}</td>
                          <td>${payable ? `<button class="button button--small" type="button" data-action="pay-invoice" data-id="${esc(inv.id)}">Mark paid</button>` : ''}</td>
                        </tr>
                      `;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            ` : '<p class="muted">No invoices generated.</p>'}
            ${(state.merchantCreditNotes ?? []).length ? `
              <div class="divider"></div>
              <h3 class="panel__title">Merchant credit notes</h3>
              <div class="table-wrap">
                <table class="data-table">
                  <thead><tr><th>Credit</th><th>Invoice</th><th class="num">Amount</th><th class="num">Remaining</th><th>Status</th></tr></thead>
                  <tbody>
                    ${state.merchantCreditNotes.map((note) => `
                      <tr>
                        <td class="tabular">${esc(note.id)}</td>
                        <td class="tabular">${esc(byId(state.merchantInvoices, note.invoiceId)?.invoiceNumber ?? note.invoiceId)}</td>
                        <td class="num tabular">${money(state, note.amountMinor)}</td>
                        <td class="num tabular">${money(state, note.remainingAmountMinor)}</td>
                        <td>${statusBadge(note.status)}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            ` : ''}
          </div>
        </div>
      </div>
    </section>
  `;
}

export function mount(ctx, root) {
  bind(root, 'save-global', () => {
    ctx.commit((state) => setGlobalDefaultRate(state, fieldValue(root, 'globalRate')), 'Global default rate saved for future transactions', 'success');
  });
  bind(root, 'save-category', (_event, target) => {
    ctx.commit((state) => updateCommissionCategory(state, target.dataset.id, fieldValue(root, `cat-${target.dataset.id}`)), 'Category rate saved', 'success');
  });
  bind(root, 'save-partner', (_event, target) => {
    ctx.commit((state) => updateBusiness(state, target.dataset.id, { customCommissionRateBps: fieldValue(root, `partner-${target.dataset.id}`) || null }), 'Partner override saved', 'success');
  });
  bindChange(root, 'invoice-business', (event) => {
    invoiceBusinessId = event.target.value;
    ctx.rerender();
  });
  bind(root, 'generate-invoice', () => {
    try {
      const ids = ctx.state.commissionAssessments
        .filter((a) => a.businessId === invoiceBusinessId && root.querySelector(`[name="assessment-${a.id}"]`)?.checked)
        .map((a) => a.id);
      const invoice = ctx.mutate((state) => generateInvoice(state, invoiceBusinessId, ids));
      ctx.toast(`Invoice ${invoice.invoiceNumber} issued`, 'success');
      ctx.rerender();
    } catch (error) { ctx.toast(error.message, 'error'); }
  });
  bind(root, 'pay-invoice', (_event, target) => {
    ctx.commit((state) => markInvoicePaid(state, target.dataset.id), 'Invoice marked PAID', 'success');
  });
}
