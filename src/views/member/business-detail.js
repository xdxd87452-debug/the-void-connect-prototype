import { bind, esc, emptyState } from '../../components/dom.js';
import { statusBadge } from '../../components/status-badges.js';
import { addToCart, byId, getActiveMember } from '../../state.js';
import { money, offerSummary, pageHead, rateBadge } from '../shared.js';
import { resolveRateForLine } from '../../state.js';

export function render(ctx) {
  const { state, route } = ctx;
  const business = byId(state.businesses, route.params[0]);
  if (!business) {
    return `<section class="page">${pageHead('Partner not found', 'This partner is not in the directory.')}${emptyState('No such partner')}</section>`;
  }
  const member = getActiveMember(state);
  const category = byId(state.businessCategories, business.businessCategoryId);
  const items = state.catalogItems.filter((i) => i.businessId === business.id);
  const offers = state.memberOffers.filter(
    (o) => o.businessId === business.id && o.tierId === member?.tierId,
  );

  return `
    <section class="page">
      ${pageHead(business.name, business.description ?? '', `<a class="button button--ghost" href="#/member/explore">← Back to explore</a>`)}
      <div class="stack">
        <div class="hero">
          <div class="spread">
            <div>
              <p class="eyebrow">${esc(category?.name ?? 'Directory category')}</p>
              <h2 class="hero__title">${esc(business.name)}</h2>
              <p class="hero__desc">${esc(business.description ?? '')}</p>
              <div class="location-list">
                ${(business.locations ?? []).map((loc) => `<span class="chip">⌖ ${esc(loc)}</span>`).join('')}
              </div>
            </div>
            ${statusBadge(business.status)}
          </div>
        </div>

        <div class="grid grid--sidebar">
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">Products & services</h2><span class="muted" style="font-size:11px">Void commission shown separately from member offers</span></div>
            <div class="panel__body panel__body--tight">
              ${items.map((item) => {
                const rate = resolveRateForLine(state, { businessId: business.id, commissionCategoryId: item.commissionCategoryId });
                return `
                  <div class="list-item">
                    <div class="list-item__main">
                      <div class="list-item__title">${esc(item.name)} <span class="mini-label">${esc(item.itemKind)}</span></div>
                      <div class="list-item__meta">${esc(item.description ?? '')}</div>
                      <div class="row" style="margin-top:6px;gap:6px">
                        <strong class="tabular">${money(state, item.priceMinor)}</strong>
                        ${rateBadge(rate.rateSource, rate.rateBps)}
                      </div>
                    </div>
                    <button class="button button--small" type="button" data-action="add-item" data-id="${esc(item.id)}">＋ Add to cart</button>
                  </div>
                `;
              }).join('') || '<p class="muted">No catalog items listed.</p>'}
            </div>
          </div>

          <div class="stack">
            <div class="panel">
              <div class="panel__head"><h2 class="panel__title">Member offers</h2></div>
              <div class="panel__body panel__body--tight">
                ${offers.length ? offers.map((offer) => `
                  <div class="notice notice--info" style="margin-bottom:8px">
                    <strong>${esc(offer.label)}</strong>
                    <span>${offerSummary(state, offer)}</span>
                  </div>
                `).join('') : '<p class="muted">No offer is configured for your tier at this partner.</p>'}
                <p class="hint" style="margin-top:10px">Member offers are a separate benefit from The Void's commission on the transaction.</p>
              </div>
            </div>
            <div class="panel">
              <div class="panel__head"><h2 class="panel__title">Locations</h2></div>
              <div class="panel__body panel__body--tight">
                ${(business.locations ?? []).map((loc) => `<p class="list-item__title">⌖ ${esc(loc)}</p>`).join('') || '<p class="muted">Location shared after booking.</p>'}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  `;
}

export function mount(ctx, root) {
  bind(root, 'add-item', (_event, target) => {
    try {
      ctx.commit((state) => addToCart(state, target.dataset.id, 1), 'Added to cart', 'success');
    } catch (error) {
      ctx.toast(error.message, 'error');
    }
  });
}
