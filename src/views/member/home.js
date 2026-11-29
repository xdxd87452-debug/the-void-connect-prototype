import { bind, esc } from '../../components/dom.js';
import { statusBadge } from '../../components/status-badges.js';
import {
  getActiveMember,
  getBusiness,
  getMemberTier,
  getMembershipForMember,
} from '../../state.js';
import { actionLink, metric, money, pageHead } from '../shared.js';

export function render(ctx) {
  const { state } = ctx;
  const member = getActiveMember(state);
  const tier = getMemberTier(state, member);
  const membership = getMembershipForMember(state, member?.id);
  const featured = state.businesses.filter((b) => b.status === 'APPROVED').slice(0, 3);
  const activity = state.orders.filter((o) => o.memberId === member?.id).slice(-4).reverse();

  return `
    <section class="page">
      ${pageHead(
        `Welcome back, ${member?.name?.split(' ')[0] ?? 'member'}`,
        'Your membership at a glance, the partners nearby, and what happened recently.',
        `<button class="button" type="button" data-action="open-onboarding">＋ Register New Demo Member</button>`,
      )}

      <div class="grid grid--sidebar">
        <div class="stack">
          <div class="panel">
            <div class="panel__head">
              <h2 class="panel__title">Active membership</h2>
              ${actionLink('member', 'membership', 'Open digital card')}
            </div>
            <div class="panel__body">
              <div class="row" style="justify-content:space-between">
                <div>
                  <p class="eyebrow">${esc(member?.memberNumber ?? '—')} · ${esc(tier?.name ?? '—')} tier</p>
                  <h2 style="font-family:var(--font-serif);font-size:24px;margin-top:5px">${esc(member?.name ?? '—')}</h2>
                </div>
                <div class="badge-row" style="margin:0">
                  ${statusBadge(membership?.status ?? 'UNKNOWN', `Membership: ${membership?.status ?? 'UNKNOWN'}`)}
                </div>
              </div>
              <div class="divider"></div>
              <div class="grid grid--3">
                ${metric('Valid until', esc(membership?.validUntil ?? '—'), 'Membership lifecycle')}
                ${metric('Tier benefits', String(tier?.benefits?.length ?? 0), esc(tier?.name ?? '—'))}
                ${metric('Card shortcut', '3D card →', 'Front / demo QR back', 'accent')}
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="panel__head">
              <h2 class="panel__title">Featured approved partners</h2>
              ${actionLink('member', 'explore', 'Explore all')}
            </div>
            <div class="panel__body">
              <div class="grid grid--3">
                ${featured.map((b) => {
                  const category = state.businessCategories.find((c) => c.id === b.businessCategoryId);
                  const items = state.catalogItems.filter((i) => i.businessId === b.id);
                  return `
                    <div class="panel" style="background:var(--color-raised)">
                      <div class="panel__body panel__body--tight">
                        <span class="mini-label">${esc(category?.name ?? 'Partner')}</span>
                        <h3 style="font-family:var(--font-serif);font-size:17px;margin:5px 0">${esc(b.name)}</h3>
                        <p class="muted" style="font-size:11px">${items.length} offering${items.length === 1 ? '' : 's'} · ${esc(b.locations?.[0] ?? 'Location on request')}</p>
                        <div style="margin-top:12px">${actionLink('member', 'business-detail', 'View partner', [b.id])}</div>
                      </div>
                    </div>
                  `;
                }).join('') || '<p class="muted">No approved partners yet.</p>'}
              </div>
            </div>
          </div>
        </div>

        <div class="stack">
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">Recent activity</h2>${actionLink('member', 'activity', 'All activity')}</div>
            <div class="panel__body panel__body--tight">
              ${activity.length ? activity.map((order) => `
                <div class="list-item">
                  <div class="list-item__main">
                    <div class="list-item__title tabular">${esc(order.displayId)}</div>
                    <div class="list-item__meta">${esc(getBusiness(state, order.businessId)?.name ?? '—')} · ${money(state, order.customerPayableMinor)}</div>
                  </div>
                  ${statusBadge(order.orderStatus)}
                </div>
              `).join('') : '<p class="muted">No activity for this member yet.</p>'}
            </div>
          </div>
          <div class="notice notice--warning">
            <strong>Demo mode</strong>
            Payments, QR credentials, and settlement records here are simulated. Role switching and LocalStorage are prototype conveniences, not production controls.
          </div>
        </div>
      </div>
    </section>
  `;
}

export function mount(ctx, root) {
  bind(root, 'open-onboarding', () => ctx.navigate('#/member/onboarding'));
}
