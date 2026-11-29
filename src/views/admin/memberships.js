import { bind, checked, esc, fieldValue } from '../../components/dom.js';
import { statusBadge } from '../../components/status-badges.js';
import {
  byId,
  getCardForMember,
  getMembershipForMember,
  reactivateCard,
  regenerateQrToken,
  revokeCard,
  setMembershipStatus,
  updateOffer,
  updateTier,
} from '../../state.js';
import { formatRate } from '../../calculator.js';
import { money, pageHead } from '../shared.js';

export function render(ctx) {
  const { state } = ctx;
  return `
    <section class="page">
      ${pageHead('Membership management', 'Configure demo Core and Plus benefits and offers, then toggle member, card, or QR token statuses without mutating historical transactions.')}

      <div class="grid grid--2">
        ${state.membershipTiers.map((tier) => `
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">${esc(tier.name)} tier</h2>${statusBadge('ACTIVE', `rank ${tier.rank}`)}</div>
            <div class="panel__body">
              <div class="form-grid">
                <div class="field">
                  <label class="field__label" for="benefits-${esc(tier.id)}">Benefits (one per line)</label>
                  <textarea class="textarea" id="benefits-${esc(tier.id)}" name="benefits-${esc(tier.id)}">${esc((tier.benefits ?? []).join('\n'))}</textarea>
                </div>
                <label class="checkbox">
                  <input type="checkbox" name="qc-${esc(tier.id)}" ${tier.quickChargeEligibleDefault ? 'checked' : ''} />
                  Default Quick Charge perk eligibility for this tier
                </label>
                <div><button class="button button--small" type="button" data-action="save-tier" data-id="${esc(tier.id)}">Save tier config</button></div>
              </div>
            </div>
          </div>
        `).join('')}
      </div>

      <div class="panel" style="margin-top:16px">
        <div class="panel__head"><h2 class="panel__title">Member offers</h2><span class="muted" style="font-size:11px">quickChargeEligible gates POS perks; product offers never leak to Quick Charge</span></div>
        <div class="panel__body panel__body--tight">
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Offer</th><th>Tier</th><th>Scope</th><th>Discount</th><th>QC eligible</th><th></th></tr></thead>
              <tbody>
                ${state.memberOffers.map((offer) => `
                  <tr>
                    <td>${esc(offer.label)}</td>
                    <td><select class="select" name="tier-${esc(offer.id)}" style="max-width:110px">${state.membershipTiers.map((t) => `<option value="${esc(t.id)}" ${t.id === offer.tierId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></td>
                    <td>${offer.catalogItemId ? `Product: ${esc(byId(state.catalogItems, offer.catalogItemId)?.name ?? offer.catalogItemId)}` : 'Business-wide'}</td>
                    <td>
                      <div class="row" style="gap:6px">
                        <select class="select" name="type-${esc(offer.id)}" style="max-width:110px">
                          <option value="PERCENT" ${offer.discountType === 'PERCENT' ? 'selected' : ''}>Percent</option>
                          <option value="FIXED" ${offer.discountType === 'FIXED' ? 'selected' : ''}>Fixed</option>
                        </select>
                        <input class="input tabular" name="value-${esc(offer.id)}" ${offer.discountType === 'PERCENT' ? 'type="number" min="0" max="10000" step="1"' : 'inputmode="numeric"'} value="${esc(offer.discountType === 'PERCENT' ? offer.discountBps : offer.discountValueMinor)}" style="max-width:110px" aria-label="Discount value for ${esc(offer.label)}" />
                        <span class="mini-label">${offer.discountType === 'PERCENT' ? 'bps' : 'minor'}</span>
                      </div>
                    </td>
                    <td><label class="checkbox"><input type="checkbox" name="qc-offer-${esc(offer.id)}" ${offer.quickChargeEligible ? 'checked' : ''} /><span class="mini-label">${offer.quickChargeEligible ? 'Yes' : 'No'}</span></label></td>
                    <td><button class="button button--small" type="button" data-action="save-offer" data-id="${esc(offer.id)}">Save</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="panel" style="margin-top:16px">
        <div class="panel__head"><h2 class="panel__title">Member lifecycle controls</h2><span class="muted" style="font-size:11px">Historical transactions are never mutated</span></div>
        <div class="panel__body panel__body--tight">
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Member</th><th>Membership</th><th>Card</th><th>QR token</th><th>Actions</th></tr></thead>
              <tbody>
                ${state.members.map((member) => {
                  const membership = getMembershipForMember(state, member.id);
                  const card = getCardForMember(state, member.id);
                  const token = state.qrTokens.find((t) => t.cardId === card?.id && t.status === 'ACTIVE');
                  return `
                    <tr>
                      <td><div class="list-item__title">${esc(member.name)}</div><div class="mini-label tabular">${esc(member.memberNumber)}</div></td>
                      <td>${statusBadge(membership?.status ?? 'UNKNOWN')}</td>
                      <td>${statusBadge(card?.status ?? 'UNKNOWN', `${card?.status ?? 'NONE'} · ${card?.cardNumber ?? '—'}`)}</td>
                      <td>${statusBadge(token?.status ?? 'REVOKED', token?.tokenId ?? 'none')}</td>
                      <td>
                        <div class="row" style="gap:5px">
                          ${membership ? `<button class="button button--small button--ghost" type="button" data-action="toggle-membership" data-id="${esc(membership.id)}">${membership.status === 'ACTIVE' ? 'Expire' : 'Reactivate'}</button>` : ''}
                          ${card?.status === 'ACTIVE'
                            ? `<button class="button button--small button--ghost" type="button" data-action="regen-qr" data-id="${esc(card.id)}">Regen QR</button><button class="button button--small button--danger" type="button" data-action="revoke-card" data-id="${esc(card.id)}">Revoke card</button>`
                            : `<button class="button button--small" type="button" data-action="reactivate-card" data-id="${esc(card.id)}">Reactivate card</button>`}
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  `;
}

export function mount(ctx, root) {
  bind(root, 'save-tier', (_event, target) => {
    const id = target.dataset.id;
    const benefits = fieldValue(root, `benefits-${id}`).split('\n').map((s) => s.trim()).filter(Boolean);
    ctx.commit((state) => updateTier(state, id, {
      benefits,
      quickChargeEligibleDefault: checked(root, `qc-${id}`),
    }), 'Tier configuration saved', 'success');
  });
  bind(root, 'save-offer', (_event, target) => {
    const id = target.dataset.id;
    const type = fieldValue(root, `type-${id}`);
    const value = fieldValue(root, `value-${id}`);
    ctx.commit((state) => updateOffer(state, id, {
      tierId: fieldValue(root, `tier-${id}`),
      discountType: type,
      discountBps: type === 'PERCENT' ? value : '0',
      discountValueMinor: type === 'FIXED' ? value : '0',
      quickChargeEligible: checked(root, `qc-offer-${id}`),
    }), 'Offer configuration saved', 'success');
  });
  bind(root, 'toggle-membership', (_event, target) => {
    const membership = byId(ctx.state.memberships, target.dataset.id);
    const next = membership.status === 'ACTIVE' ? 'EXPIRED' : 'ACTIVE';
    ctx.commit((state) => setMembershipStatus(state, membership.id, next), `Membership set to ${next}`);
  });
  bind(root, 'regen-qr', (_event, target) => {
    ctx.commit((state) => regenerateQrToken(state, target.dataset.id), 'QR token regenerated', 'success');
  });
  bind(root, 'revoke-card', (_event, target) => {
    ctx.commit((state) => revokeCard(state, target.dataset.id), 'Card revoked; membership retained', 'warning');
  });
  bind(root, 'reactivate-card', (_event, target) => {
    ctx.commit((state) => reactivateCard(state, target.dataset.id), 'Card reactivated', 'success');
  });
}
