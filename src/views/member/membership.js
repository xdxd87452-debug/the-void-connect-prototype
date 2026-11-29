import { bind, esc } from '../../components/dom.js';
import { membershipCardMarkup, mountCardFlip } from '../../components/card-flip.js';
import { statusBadge } from '../../components/status-badges.js';
import {
  getActiveMember,
  getActiveQrToken,
  getCardForMember,
  getMemberTier,
  getMembershipForMember,
  reactivateCard,
  regenerateQrToken,
  revokeCard,
  setMembershipStatus,
} from '../../state.js';
import { metric, pageHead } from '../shared.js';

export function render(ctx) {
  const { state } = ctx;
  const member = getActiveMember(state);
  const membership = getMembershipForMember(state, member?.id);
  const card = getCardForMember(state, member?.id);
  const token = card ? getActiveQrToken(state, card.id) : null;
  const tier = getMemberTier(state, member);
  const history = state.qrTokens.filter((t) => t.cardId === card?.id).slice(-4).reverse();

  return `
    <section class="page">
      ${pageHead('Digital membership card', 'Flip the card for its demonstration QR. Membership, card, and QR token are three independent lifecycles.')}
      <div class="grid grid--sidebar">
        <div class="stack">
          ${membershipCardMarkup(state, member)}
          <p class="hint">Click the card (or press Enter) to flip it. QR payload is an opaque demo token — no member ID or personal data is encoded.</p>
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">Lifecycle controls</h2></div>
            <div class="panel__body panel__body--tight">
              <div class="row">
                <button class="button" type="button" data-action="regenerate-qr" ${card?.status !== 'ACTIVE' ? 'disabled' : ''}>↻ Regenerate QR Token</button>
                ${card?.status === 'ACTIVE'
                  ? `<button class="button button--danger" type="button" data-action="revoke-card">Revoke Card</button>`
                  : `<button class="button" type="button" data-action="reactivate-card">Reactivate Card</button>`}
                ${membership ? `<button class="button button--ghost" type="button" data-action="toggle-membership">${membership.status === 'ACTIVE' ? 'Expire' : 'Reactivate'} Membership</button>` : ''}
              </div>
              <p class="hint" style="margin-top:10px">Regenerating a QR revokes only the previous token. Revoking a card revokes its QR tokens but keeps the membership.</p>
            </div>
          </div>
        </div>

        <div class="stack">
          <div class="grid grid--2">
            ${metric('Membership', esc(membership?.status ?? 'NONE'), `Valid ${esc(membership?.validFrom ?? '—')} → ${esc(membership?.validUntil ?? '—')}`, membership?.status === 'ACTIVE' ? 'success' : 'warning')}
            ${metric('Card', esc(card?.status ?? 'NONE'), esc(card?.cardNumber ?? '—'), card?.status === 'ACTIVE' ? 'success' : 'danger')}
          </div>
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">Independent statuses</h2></div>
            <div class="panel__body panel__body--tight">
              <div class="badge-pair"><span class="badge-pair__label">Membership</span>${statusBadge(membership?.status ?? 'UNKNOWN')}</div>
              <div class="badge-pair"><span class="badge-pair__label">Card</span>${statusBadge(card?.status ?? 'UNKNOWN')}</div>
              <div class="badge-pair"><span class="badge-pair__label">QR token</span>${statusBadge(token?.status ?? 'REVOKED')}</div>
            </div>
          </div>
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">${esc(tier?.name ?? 'Tier')} benefits</h2></div>
            <div class="panel__body panel__body--tight">
              <ul class="detail-list" style="font-size:12px">
                ${(tier?.benefits ?? []).map((b) => `<li>${esc(b)}</li>`).join('')}
              </ul>
            </div>
          </div>
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">QR token history</h2></div>
            <div class="panel__body panel__body--tight">
              ${history.map((t) => `
                <div class="badge-pair">
                  <span class="badge-pair__label tabular">${esc(t.tokenId)}</span>
                  ${statusBadge(t.status)}
                </div>
              `).join('') || '<p class="muted">No tokens.</p>'}
            </div>
          </div>
        </div>
      </div>
    </section>
  `;
}

export function mount(ctx, root) {
  mountCardFlip(root);
  const memberId = ctx.state.activeMemberId;
  const card = getCardForMember(ctx.state, memberId);
  bind(root, 'regenerate-qr', () => {
    try {
      ctx.commit((state) => regenerateQrToken(state, card.id), 'QR token regenerated; previous token revoked', 'success');
    } catch (error) { ctx.toast(error.message, 'error'); }
  });
  bind(root, 'revoke-card', () => {
    try {
      ctx.commit((state) => revokeCard(state, card.id), 'Card revoked; membership retained', 'warning');
    } catch (error) { ctx.toast(error.message, 'error'); }
  });
  bind(root, 'reactivate-card', () => {
    try {
      ctx.commit((state) => reactivateCard(state, card.id), 'Card reactivated with a fresh QR token', 'success');
    } catch (error) { ctx.toast(error.message, 'error'); }
  });
  bind(root, 'toggle-membership', () => {
    const membership = getMembershipForMember(ctx.state, memberId);
    if (!membership) return;
    const next = membership.status === 'ACTIVE' ? 'EXPIRED' : 'ACTIVE';
    ctx.commit((state) => setMembershipStatus(state, membership.id, next), `Membership set to ${next}`, next === 'ACTIVE' ? 'success' : 'warning');
  });
}
