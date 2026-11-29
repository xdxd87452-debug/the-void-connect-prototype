import { bind, esc } from '../../components/dom.js';
import { statusBadge } from '../../components/status-badges.js';
import {
  getActiveMember,
  getCardForMember,
  getMemberTier,
  getMembershipForMember,
  setMemberStatus,
} from '../../state.js';
import { metric, pageHead } from '../shared.js';

export function render(ctx) {
  const { state } = ctx;
  const member = getActiveMember(state);
  const tier = getMemberTier(state, member);
  const membership = getMembershipForMember(state, member?.id);
  const card = getCardForMember(state, member?.id);
  const myOrders = state.orders.filter((o) => o.memberId === member?.id);

  return `
    <section class="page">
      ${pageHead('Profile & personas', 'Switch between demo members to test tiers, statuses, offers, and freshly onboarded members.')}
      <div class="grid grid--sidebar">
        <div class="stack">
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">Active persona</h2>${statusBadge(member?.status ?? 'UNKNOWN')}</div>
            <div class="panel__body">
              <div class="grid grid--3">
                ${metric('Name', esc(member?.name ?? '—'))}
                ${metric('Member number', esc(member?.memberNumber ?? '—'), '', 'accent')}
                ${metric('Tier', esc(tier?.name ?? '—'))}
              </div>
              <div class="divider"></div>
              <div class="badge-pair"><span class="badge-pair__label">Membership status</span>${statusBadge(membership?.status ?? 'UNKNOWN')}</div>
              <div class="badge-pair"><span class="badge-pair__label">Card status</span>${statusBadge(card?.status ?? 'UNKNOWN')}</div>
              <div class="badge-pair"><span class="badge-pair__label">Joined</span><span class="tabular">${esc(member?.joinedAt?.slice(0, 10) ?? '—')}</span></div>
              <p class="hint" style="margin-top:12px">${esc(member?.note ?? '')}</p>
              <div class="row" style="margin-top:12px">
                <button class="button button--ghost button--small" type="button" data-action="toggle-member-status">${member?.status === 'ACTIVE' ? 'Suspend persona' : 'Reactivate persona'}</button>
              </div>
            </div>
          </div>
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">All demo personas</h2></div>
            <div class="panel__body panel__body--tight">
              ${state.members.map((m) => `
                <div class="list-item">
                  <div class="list-item__main">
                    <div class="list-item__title">${esc(m.name)} ${m.id === state.activeMemberId ? '<span class="chip chip--active">Active</span>' : ''}</div>
                    <div class="list-item__meta tabular">${esc(m.memberNumber)} · ${esc(state.membershipTiers.find((t) => t.id === m.tierId)?.name ?? '—')}</div>
                  </div>
                  <button class="button button--small" type="button" data-action="switch-persona" data-id="${esc(m.id)}">Switch</button>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
        <div class="panel">
          <div class="panel__head"><h2 class="panel__title">Tier benefits</h2></div>
          <div class="panel__body panel__body--tight">
            <ul class="detail-list" style="font-size:12px">${(tier?.benefits ?? []).map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
            <div class="divider"></div>
            <div class="row">${metric('Orders', String(myOrders.length))}${metric('Quick Charges', String(myOrders.filter((o) => o.orderKind === 'QUICK_CHARGE').length))}</div>
          </div>
        </div>
      </div>
    </section>
  `;
}

export function mount(ctx, root) {
  bind(root, 'switch-persona', (_event, target) => {
    ctx.commit((state) => { state.activeMemberId = target.dataset.id; }, 'Active persona switched');
  });
  bind(root, 'toggle-member-status', () => {
    const member = getActiveMember(ctx.state);
    const next = member.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    ctx.commit((state) => setMemberStatus(state, member.id, next), `Member status set to ${next}`, next === 'ACTIVE' ? 'success' : 'warning');
  });
}
