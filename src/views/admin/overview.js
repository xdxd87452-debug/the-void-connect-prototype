import { esc } from '../../components/dom.js';
import { statusBadge } from '../../components/status-badges.js';
import { computeAdminMetrics, getBusiness } from '../../state.js';
import { metric, money, pageHead } from '../shared.js';

export function render(ctx) {
  const { state } = ctx;
  const m = computeAdminMetrics(state);
  const pending = state.businesses.filter((b) => b.status === 'PENDING');
  const reconciliation = state.paymentAllocations.filter((a) => a.allocationStatus === 'RECONCILIATION_REQUIRED');

  return `
    <section class="page">
      ${pageHead('Admin overview', 'Platform-level governance and finance metrics. Each figure is derived from its own independent entity collection.')}

      <div class="grid grid--4" style="margin-bottom:16px">
        ${metric('Total members', String(m.totalMembers), 'Identity records')}
        ${metric('Active memberships', String(m.activeMemberships), 'Membership lifecycle only')}
        ${metric('Approved partners', String(m.approvedPartners), 'Directory visible to members')}
        ${metric('Pending applications', String(m.pendingApplications), 'Awaiting review', 'warning')}
      </div>
      <div class="grid grid--4" style="margin-bottom:16px">
        ${metric('Gross volume (GMV)', money(state, m.gmv), 'Paid customer payable', 'accent')}
        ${metric('Commission accrued', money(state, m.commissionAccrued), 'Receivable, not yet collected')}
        ${metric('Commission received (PAID)', money(state, m.commissionReceived), 'Void actually collected', 'success')}
        ${metric('Awaiting split settlement', money(state, m.commissionAwaitingSplit), 'VOID allocations not settled', 'warning')}
      </div>
      <div class="grid grid--3" style="margin-bottom:16px">
        ${metric('Gross merchant receivables', money(state, m.grossReceivables), 'Before applying merchant credits')}
        ${metric('Open merchant credit balances', money(state, m.merchantCreditBalance), 'Same-business credit only', m.merchantCreditBalance !== '0' ? 'warning' : '')}
        ${metric('Commission reversed', money(state, m.commissionReversed), 'Mode 2 refunds to date', m.commissionReversed !== '0' ? 'warning' : '')}
      </div>
      <div class="grid grid--3">
        ${metric('Outstanding merchant receivables', money(state, m.outstandingReceivables), 'Net per business, after credits')}
        ${metric('Allocations requiring reconciliation', String(m.reconciliationCount), 'Failed or ambiguous splits', m.reconciliationCount ? 'warning' : '')}
        ${metric('Simulated ledger journals', String(state.ledgerJournals.length), 'All marked SIMULATED_DEMO_ONLY', 'accent')}
      </div>

      <div class="grid grid--sidebar" style="margin-top:16px">
        <div class="panel">
          <div class="panel__head"><h2 class="panel__title">Pending partner applications</h2><a class="button button--ghost button--small" href="#/admin/businesses">Review →</a></div>
          <div class="panel__body panel__body--tight">
            ${pending.map((b) => `
              <div class="list-item">
                <div class="list-item__main">
                  <div class="list-item__title">${esc(b.name)}</div>
                  <div class="list-item__meta">${esc(state.businessCategories.find((c) => c.id === b.businessCategoryId)?.name ?? '—')} · applied ${esc(b.appliedAt?.slice(0, 10) ?? '—')}</div>
                </div>
                ${statusBadge(b.status)}
              </div>
            `).join('') || '<p class="muted">No pending applications.</p>'}
          </div>
        </div>
        <div class="panel">
          <div class="panel__head"><h2 class="panel__title">Reconciliation queue</h2><a class="button button--ghost button--small" href="#/admin/financials">Resolve →</a></div>
          <div class="panel__body panel__body--tight">
            ${reconciliation.map((a) => {
              const payment = state.payments.find((p) => p.id === a.paymentId);
              const order = state.orders.find((o) => o.id === payment?.orderId);
              return `
                <div class="list-item">
                  <div class="list-item__main">
                    <div class="list-item__title tabular">${esc(order?.displayId ?? a.paymentId)} · ${esc(a.beneficiaryType)}</div>
                    <div class="list-item__meta">${esc(getBusiness(state, order?.businessId)?.name ?? '—')}</div>
                    <div class="list-item__meta tabular">expected ${money(state, a.expectedAmountMinor)} · actual ${money(state, a.actualAmountMinor)}</div>
                  </div>
                  ${statusBadge(a.allocationStatus)}
                </div>
              `;
            }).join('') || '<p class="muted">No allocations require reconciliation.</p>'}
          </div>
        </div>
      </div>
    </section>
  `;
}
