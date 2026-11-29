import { bind, bindChange, esc, fieldValue } from '../../components/dom.js';
import { statusBadge } from '../../components/status-badges.js';
import {
  byId,
  getBusiness,
  reviewBusiness,
  updateBusiness,
} from '../../state.js';
import { money, pageHead } from '../shared.js';

let tab = 'PENDING';

function rows(ctx) {
  const { state } = ctx;
  return state.businesses.filter((b) => tab === 'ALL' || b.status === tab);
}

function tableMarkup(ctx) {
  const { state } = ctx;
  const businesses = rows(ctx);
  if (!businesses.length) return '<p class="muted">No businesses in this view.</p>';
  return `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Business</th><th>Status</th><th>Directory category</th><th>Commission category / override</th><th>Catalog</th><th>Actions</th></tr></thead>
        <tbody>
          ${businesses.map((b) => {
            const items = state.catalogItems.filter((i) => i.businessId === b.id);
            const commissionBusiness = getBusiness(state, b.id);
            return `
              <tr>
                <td>
                  <div class="list-item__title">${esc(b.name)}</div>
                  <div class="muted" style="font-size:10px">${esc(b.locations?.[0] ?? '—')} · applied ${esc(b.appliedAt?.slice(0, 10) ?? '—')}</div>
                </td>
                <td>${statusBadge(b.status)}</td>
                <td>
                  <select class="select" data-action="directory-category" data-id="${esc(b.id)}" aria-label="Directory category for ${esc(b.name)}" style="max-width:160px">
                    ${state.businessCategories.map((c) => `<option value="${esc(c.id)}" ${c.id === b.businessCategoryId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
                  </select>
                </td>
                <td>
                  <div class="row" style="gap:6px">
                    <select class="select" data-action="commission-rate" data-id="${esc(b.id)}" aria-label="Partner override for ${esc(b.name)}" style="max-width:170px">
                      <option value="">Global / item category</option>
                      ${[800, 1000, 1200, 1500, 2000].map((rate) => `<option value="${rate}" ${String(rate) === commissionBusiness?.customCommissionRateBps ? 'selected' : ''}>${rate} bps override</option>`).join('')}
                    </select>
                    <span class="mini-label">Item cats: ${esc([...new Set(items.map((i) => i.commissionCategoryId))].join(', ') || '—')}</span>
                  </div>
                </td>
                <td class="tabular">${items.length} · ${items.map((i) => money(state, i.priceMinor)).slice(0, 2).join(' / ')}</td>
                <td>
                  <div class="row" style="gap:5px">
                    ${b.status === 'PENDING' ? `
                      <button class="button button--small" type="button" data-action="approve" data-id="${esc(b.id)}">Approve</button>
                      <button class="button button--small button--danger" type="button" data-action="reject" data-id="${esc(b.id)}">Reject</button>
                    ` : ''}
                    ${b.status === 'APPROVED' ? `<button class="button button--small button--danger" type="button" data-action="suspend" data-id="${esc(b.id)}">Suspend</button>` : ''}
                    ${b.status === 'SUSPENDED' || b.status === 'REJECTED' ? `<button class="button button--small" type="button" data-action="approve" data-id="${esc(b.id)}">${b.status === 'REJECTED' ? 'Approve' : 'Reactivate'}</button>` : ''}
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

export function render(ctx) {
  return `
    <section class="page">
      ${pageHead('Business management', 'Review applications, classify partners in the directory, configure commission overrides, and suspend access without deleting history.')}
      <div class="row" style="margin-bottom:14px">
        <div class="segmented" role="group" aria-label="Business status filter">
          ${['PENDING', 'APPROVED', 'SUSPENDED', 'REJECTED', 'ALL'].map((t) => `<button class="${tab === t ? 'is-active' : ''}" type="button" data-action="tab" data-value="${t}">${t}</button>`).join('')}
        </div>
      </div>
      <div class="panel"><div class="panel__body panel__body--tight" id="business-table">${tableMarkup(ctx)}</div></div>
      <p class="hint" style="margin-top:10px">Suspending a partner immediately removes it from Member Explore while historical transactions remain intact.</p>
    </section>
  `;
}

export function mount(ctx, root) {
  const refresh = () => {
    const host = root.querySelector('#business-table');
    if (host) host.innerHTML = tableMarkup(ctx);
  };
  bind(root, 'tab', (_event, target) => {
    tab = target.dataset.value;
    root.querySelectorAll('[data-action="tab"]').forEach((b) => b.classList.toggle('is-active', b.dataset.value === tab));
    refresh();
  });
  bind(root, 'approve', (_event, target) => ctx.commit((state) => reviewBusiness(state, target.dataset.id, 'APPROVED'), 'Business approved', 'success'));
  bind(root, 'reject', (_event, target) => ctx.commit((state) => reviewBusiness(state, target.dataset.id, 'REJECTED'), 'Application rejected', 'warning'));
  bind(root, 'suspend', (_event, target) => ctx.commit((state) => updateBusiness(state, target.dataset.id, { status: 'SUSPENDED' }), 'Business suspended; history retained', 'warning'));
  bindChange(root, 'directory-category', (event) => {
    ctx.commit((state) => updateBusiness(state, event.target.dataset.id, { businessCategoryId: event.target.value }), 'Directory category updated');
  });
  bindChange(root, 'commission-rate', (event) => {
    ctx.commit((state) => updateBusiness(state, event.target.dataset.id, { customCommissionRateBps: event.target.value || null }), 'Partner override updated (future transactions)');
  });
}
