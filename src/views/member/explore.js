import { bind, bindChange, bindInput, esc, fieldValue, emptyState } from '../../components/dom.js';
import { statusBadge } from '../../components/status-badges.js';
import { addToCart } from '../../state.js';
import { money, pageHead } from '../shared.js';

const filters = { search: '', category: 'ALL', kind: 'ALL', sort: 'name' };

function matches(state, business) {
  const haystack = [
    business.name,
    business.description ?? '',
    ...state.catalogItems.filter((i) => i.businessId === business.id).map((i) => i.name),
  ].join(' ').toLowerCase();
  const search = filters.search.trim().toLowerCase();
  if (search && !haystack.includes(search)) return false;
  if (filters.category !== 'ALL' && business.businessCategoryId !== filters.category) return false;
  if (filters.kind !== 'ALL') {
    if (!state.catalogItems.some((i) => i.businessId === business.id && i.itemKind === filters.kind)) return false;
  }
  return true;
}

function resultsMarkup(ctx) {
  const { state } = ctx;
  let businesses = state.businesses.filter((b) => b.status === 'APPROVED' && matches(state, b));
  businesses = [...businesses].sort((a, b) => {
    if (filters.sort === 'offeringCount') {
      const count = (id) => state.catalogItems.filter((i) => i.businessId === id).length;
      return count(b.id) - count(a.id);
    }
    return a.name.localeCompare(b.name);
  });

  if (!businesses.length) {
    return emptyState('No approved partners match', 'Try a different search term, category, or offering type.');
  }

  return `<div class="grid grid--2">${businesses.map((business) => {
    const category = state.businessCategories.find((c) => c.id === business.businessCategoryId);
    const items = state.catalogItems.filter((i) => i.businessId === business.id);
    return `
      <article class="panel">
        <div class="panel__body">
          <div class="spread">
            <div>
              <span class="mini-label">${esc(category?.name ?? 'Partner')}</span>
              <h3 style="font-family:var(--font-serif);font-size:19px;margin:4px 0">${esc(business.name)}</h3>
            </div>
            ${statusBadge(business.status)}
          </div>
          <p class="muted" style="font-size:12px;margin:8px 0">${esc(business.description ?? '')}</p>
          <div class="divider"></div>
          <div class="stack" style="gap:6px">
            ${items.filter((i) => filters.kind === 'ALL' || i.itemKind === filters.kind).map((item) => `
              <div class="spread" style="gap:10px">
                <div class="list-item__main">
                  <div class="list-item__title">${esc(item.name)} <span class="mini-label">${esc(item.itemKind)}</span></div>
                  <div class="list-item__meta tabular">${money(state, item.priceMinor)}</div>
                </div>
                <button class="button button--small" type="button" data-action="add-to-cart" data-id="${esc(item.id)}">＋ Cart</button>
              </div>
            `).join('')}
          </div>
          <div style="margin-top:14px">
            <a class="button button--ghost button--small" href="#/member/business-detail/${esc(business.id)}">Business details →</a>
          </div>
        </div>
      </article>
    `;
  }).join('')}</div>`;
}

export function render(ctx) {
  const { state } = ctx;
  return `
    <section class="page">
      ${pageHead('Explore the network', 'Search by business or offering, filter by directory category and offering type, then add items to your cart.', `<a class="button button--ghost" href="#/member/checkout">View cart (${state.cart.length})</a>`)}
      <div class="panel" style="margin-bottom:16px">
        <div class="panel__body panel__body--tight">
          <div class="form-grid" style="gap:10px">
            <input class="input" type="search" name="search" placeholder="Search businesses or offerings…" value="${esc(filters.search)}" data-action="filter-search" aria-label="Search" />
            <div class="row">
              <div class="chip-row" role="group" aria-label="Directory category">
                <button class="chip ${filters.category === 'ALL' ? 'chip--active' : ''}" type="button" data-action="filter-category" data-value="ALL">All categories</button>
                ${state.businessCategories.map((c) => `
                  <button class="chip ${filters.category === c.id ? 'chip--active' : ''}" type="button" data-action="filter-category" data-value="${esc(c.id)}">${esc(c.name)}</button>
                `).join('')}
              </div>
              <div class="segmented" role="group" aria-label="Offering type">
                <button class="${filters.kind === 'ALL' ? 'is-active' : ''}" type="button" data-action="filter-kind" data-value="ALL">All types</button>
                <button class="${filters.kind === 'PRODUCT' ? 'is-active' : ''}" type="button" data-action="filter-kind" data-value="PRODUCT">Product</button>
                <button class="${filters.kind === 'SERVICE' ? 'is-active' : ''}" type="button" data-action="filter-kind" data-value="SERVICE">Service</button>
              </div>
              <select class="select" name="sort" data-action="filter-sort" aria-label="Sort partners" style="max-width:180px">
                <option value="name" ${filters.sort === 'name' ? 'selected' : ''}>Sort: Name</option>
                <option value="offeringCount" ${filters.sort === 'offeringCount' ? 'selected' : ''}>Sort: Most offerings</option>
              </select>
            </div>
          </div>
        </div>
      </div>
      <div id="explore-results">${resultsMarkup(ctx)}</div>
    </section>
  `;
}

export function mount(ctx, root) {
  const refresh = () => {
    const host = root.querySelector('#explore-results');
    if (host) host.innerHTML = resultsMarkup(ctx);
    root.querySelectorAll('[data-action="filter-category"]').forEach((chip) => {
      chip.classList.toggle('chip--active', chip.dataset.value === filters.category);
    });
    root.querySelectorAll('[data-action="filter-kind"]').forEach((chip) => {
      chip.classList.toggle('is-active', chip.dataset.value === filters.kind);
    });
  };

  bindInput(root, 'filter-search', (event) => {
    filters.search = event.target.value;
    refresh();
  });
  bind(root, 'filter-category', (_event, target) => {
    filters.category = target.dataset.value;
    refresh();
  });
  bind(root, 'filter-kind', (_event, target) => {
    filters.kind = target.dataset.value;
    refresh();
  });
  bindChange(root, 'filter-sort', (event) => {
    filters.sort = fieldValue(root, 'sort');
    refresh();
  });
  bind(root, 'add-to-cart', (_event, target) => {
    try {
      ctx.commit((state) => addToCart(state, target.dataset.id, 1), 'Added to cart', 'success');
    } catch (error) {
      ctx.toast(error.message, 'error');
    }
  });
}
