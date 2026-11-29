import { esc } from '../../components/dom.js';
import { statusBadge } from '../../components/status-badges.js';
import { byId, computePartnerMetrics, getBusiness } from '../../state.js';
import { metric, money, pageHead } from '../shared.js';

export function render(ctx) {
  const { state } = ctx;
  const business = getBusiness(state, state.activeBusinessId);
  const m = computePartnerMetrics(state, business?.id);
  const recent = state.orders.filter((o) => o.businessId === business?.id).slice(-5).reverse();

  return `
    <section class="page">
      ${pageHead('Partner dashboard', `Operating as ${business?.name ?? '—'}. Gross volume, merchant net, and receivables are deliberately reported as separate figures.`)}

      <div class="grid grid--4" style="margin-bottom:16px">
        ${metric('Transaction count', String(m.transactionCount), 'Paid orders only')}
        ${metric('Gross volume (GMV)', money(state, m.grossVolume), 'Customer payable, not net revenue', 'accent')}
        ${metric('Mode 1 settled merchant net', money(state, m.mode1SettledMerchantNet), 'Actual merchant allocation amounts', 'success')}
        ${metric('Mode 1 pending / reconciliation', money(state, m.mode1PendingAllocations), 'Expected amounts not yet settled', 'warning')}
      </div>
      <div class="grid grid--3" style="margin-bottom:16px">
        ${metric('Mode 2 commission accrued', money(state, m.mode2Accrued), 'Merchant-confirmed, uninvoiced receivable')}
        ${metric('Mode 2 commission invoiced / owed', money(state, m.mode2Invoiced), 'Open amount due + collected invoices')}
        ${metric('Payment modes', `${m.mode1Count} split / ${m.mode2Count} direct`, 'Both modes support CART and Quick Charge')}
      </div>

      <div class="grid grid--sidebar">
        <div class="panel">
          <div class="panel__head"><h2 class="panel__title">Recent transactions</h2><a class="button button--ghost button--small" href="#/partner/transactions">Full ledger →</a></div>
          <div class="panel__body panel__body--tight">
            ${recent.map((order) => `
              <div class="list-item">
                <div class="list-item__main">
                  <div class="list-item__title tabular">${esc(order.displayId)} <span class="mini-label">${esc(order.orderKind.replace('_', ' '))}</span></div>
                  <div class="list-item__meta tabular">${money(state, order.customerPayableMinor)} · ${esc(new Date(order.createdAt).toLocaleDateString())}</div>
                </div>
                ${statusBadge(order.orderStatus)}
              </div>
            `).join('') || '<p class="muted">No transactions for this business.</p>'}
          </div>
        </div>
        <div class="stack">
          <div class="notice notice--info">
            <strong>Operator framing</strong>
            Mode 1 payment settlement and Mode 2 commission receivables are different financial entities. Do not add GMV and receivables together.
          </div>
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">Directory classification</h2></div>
            <div class="panel__body panel__body--tight">
              <div class="badge-pair"><span class="badge-pair__label">Directory category</span><span>${esc(state.businessCategories.find((c) => c.id === business?.businessCategoryId)?.name ?? '—')}</span></div>
              <div class="badge-pair"><span class="badge-pair__label">Partner override</span><span class="tabular">${business?.customCommissionRateBps ?? 'None'}</span></div>
              <div class="badge-pair"><span class="badge-pair__label">Status</span>${statusBadge(business?.status ?? 'UNKNOWN')}</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  `;
}
