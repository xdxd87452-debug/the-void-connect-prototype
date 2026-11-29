import { bind, esc, fieldValue } from '../../components/dom.js';
import { demoQrSvg } from '../../components/card-flip.js';
import { statusBadge } from '../../components/status-badges.js';
import { byId, getBusiness, verificationSnapshot } from '../../state.js';
import { pageHead } from '../shared.js';

let resultId = null;

function resultMarkup(ctx) {
  const { state } = ctx;
  if (!resultId) {
    return '<p class="muted">Look up a member by number, or select a one-click demo QR preset below.</p>';
  }
  const snapshot = verificationSnapshot(state, resultId);
  if (!snapshot.member) return '<p class="text-danger">Member not found.</p>';
  const activeBusiness = getBusiness(state, state.activeBusinessId);
  // Verification (including membership validity dates) gates perk display.
  const offers = snapshot.canTransact
    ? state.memberOffers.filter(
        (o) => o.tierId === snapshot.member.tierId && o.businessId === activeBusiness?.id,
      )
    : [];
  return `
    <div class="stack">
      <div class="spread">
        <div>
          <p class="eyebrow tabular">${esc(snapshot.member.memberNumber)}</p>
          <h3 style="font-family:var(--font-serif);font-size:20px">${esc(snapshot.member.name)}</h3>
          <p class="muted">${esc(snapshot.tier?.name ?? '—')} tier</p>
        </div>
        ${statusBadge(snapshot.canTransact ? 'ACTIVE' : 'RECONCILIATION_REQUIRED', snapshot.canTransact ? 'VERIFIED FOR POS' : 'NOT VERIFIED')}
      </div>
      <div class="badge-pair"><span class="badge-pair__label">Membership status</span>${statusBadge(snapshot.membership?.status ?? 'UNKNOWN')}</div>
      <div class="badge-pair"><span class="badge-pair__label">Card status</span>${statusBadge(snapshot.card?.status ?? 'UNKNOWN')}</div>
      <div class="badge-pair"><span class="badge-pair__label">QR token status</span>${statusBadge(snapshot.token?.status ?? 'REVOKED')}</div>
      <div class="notice ${snapshot.canTransact ? 'notice--info' : 'notice--danger'}">
        <strong>${snapshot.canTransact ? 'Membership valid and all three lifecycles are active' : 'Verification blocked'}</strong>
        Membership, card, and QR statuses are checked independently. ${snapshot.dateValid ? '' : 'Membership validity dates do not cover today. '}Expired or revoked credentials block POS verification and all perks.
      </div>
      <div>
        <p class="mini-label">Eligible perks at ${esc(activeBusiness?.name ?? 'this business')}</p>
        ${offers.length ? offers.map((offer) => `<p class="hint">• ${esc(offer.label)}${offer.quickChargeEligible ? ' (Quick Charge eligible, must be selected)' : ''}</p>`).join('') : `<p class="hint">${snapshot.canTransact ? 'None configured for this tier.' : 'No eligible perks — member failed verification.'}</p>`}
      </div>
      ${snapshot.token ? `<div class="notice notice--warning"><strong>Demo QR — not a live credential</strong><div style="color:#0b1120;background:#eef2f8;padding:10px;border-radius:8px;margin-top:8px;display:inline-block">${demoQrSvg(snapshot.token.tokenId)}</div><p class="hint tabular" style="margin-top:6px">${esc(snapshot.token.tokenId)}</p></div>` : ''}
    </div>
  `;
}

export function render(ctx) {
  const { state } = ctx;
  return `
    <section class="page">
      ${pageHead('Verify member', 'Check membership, card, and QR token lifecycles before serving a customer. QR presets are decorative demo tokens only.')}
      <div class="grid grid--sidebar">
        <div class="stack">
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">Lookup by membership number</h2></div>
            <div class="panel__body">
              <form id="verify-form" class="inline-form">
                <div class="field">
                  <label class="field__label" for="member-number">Membership number</label>
                  <input class="input tabular" id="member-number" name="memberNumber" placeholder="VC-000128" value="${esc(resultId ? (state.members.find((m) => m.id === resultId)?.memberNumber ?? '') : '')}" />
                </div>
                <button class="button button--primary" type="submit">Verify</button>
              </form>
            </div>
          </div>
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">Verification result</h2></div>
            <div class="panel__body" id="verify-result">${resultMarkup(ctx)}</div>
          </div>
        </div>
        <div class="panel">
          <div class="panel__head"><h2 class="panel__title">One-click demo QR presets</h2></div>
          <div class="panel__body panel__body--tight">
            ${state.members.map((member) => `
              <button class="list-item" style="width:100%;text-align:left;background:transparent;border:0;border-bottom:1px solid var(--color-border-soft);color:inherit" type="button" data-action="preset" data-id="${esc(member.id)}">
                <span class="list-item__main">
                  <span class="list-item__title">${esc(member.name)}</span>
                  <span class="list-item__meta tabular">${esc(member.memberNumber)} · ${esc(state.membershipTiers.find((t) => t.id === member.tierId)?.name ?? '')}</span>
                </span>
                <span class="badge badge--info">DEMO QR</span>
              </button>
            `).join('')}
            <p class="hint" style="margin-top:10px">Preset tokens are opaque strings generated for the prototype. They are not cryptographic credentials.</p>
          </div>
        </div>
      </div>
    </section>
  `;
}

export function mount(ctx, root) {
  const form = root.querySelector('#verify-form');
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const number = fieldValue(root, 'memberNumber').trim().toUpperCase();
    const member = ctx.state.members.find((m) => m.memberNumber.toUpperCase() === number);
    resultId = member?.id ?? null;
    root.querySelector('#verify-result').innerHTML = resultMarkup(ctx);
    if (!member) ctx.toast('No member found with that number', 'warning');
  });
  bind(root, 'preset', (_event, target) => {
    resultId = target.dataset.id;
    root.querySelector('#verify-result').innerHTML = resultMarkup(ctx);
  });
}
