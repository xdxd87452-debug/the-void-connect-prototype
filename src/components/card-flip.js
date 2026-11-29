import {
  getActiveQrToken,
  getCardForMember,
  getMemberTier,
  getMembershipForMember,
} from '../state.js';
import { esc } from './dom.js';
import { statusBadge } from './status-badges.js';

/**
 * Deterministic decorative QR matrix. It encodes an opaque demo token only —
 * never a member ID, name, card number, or other PII. It is NOT verifiable.
 */
function qrCells(tokenId, size = 21) {
  let seed = 2166136261;
  for (const char of String(tokenId)) {
    seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0;
  }
  const grid = Array.from({ length: size }, () => Array(size).fill(false));
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      grid[y][x] = ((seed >>> 16) & 1) === 1;
    }
  }
  const finder = (ox, oy) => {
    for (let y = 0; y < 7; y += 1) {
      for (let x = 0; x < 7; x += 1) {
        const edge = x === 0 || y === 0 || x === 6 || y === 6;
        const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        grid[oy + y][ox + x] = edge || core;
      }
    }
    for (let y = -1; y <= 7; y += 1) {
      for (let x = -1; x <= 7; x += 1) {
        const px = ox + x;
        const py = oy + y;
        if (px < 0 || py < 0 || px >= size || py >= size) continue;
        if (x === -1 || x === 7 || y === -1 || y === 7) grid[py][px] = false;
      }
    }
  };
  finder(0, 0);
  finder(size - 7, 0);
  finder(0, size - 7);
  return grid;
}

export function demoQrSvg(tokenId) {
  const grid = qrCells(tokenId ?? 'demo');
  const cells = [];
  grid.forEach((row, y) => {
    row.forEach((on, x) => {
      if (on) cells.push(`<rect x="${x}" y="${y}" width="1" height="1" rx="0.12" />`);
    });
  });
  return `
    <svg class="demo-qr" viewBox="-2 -2 25 25" role="img" aria-label="Demonstration QR pattern, not a live credential">
      <g fill="currentColor">${cells.join('')}</g>
    </svg>
  `;
}

export function membershipCardMarkup(state, member) {
  const membership = getMembershipForMember(state, member?.id);
  const card = getCardForMember(state, member?.id);
  const token = card ? getActiveQrToken(state, card.id) : null;
  const tier = getMemberTier(state, member);

  return `
    <div class="card-flip" data-card-flip tabindex="0" role="button"
         aria-label="Flip membership card to ${token ? 'view' : 'inspect'} the demo QR side">
      <div class="card-flip__inner">
        <div class="member-card member-card--front">
          <div class="member-card__top">
            <span class="member-card__brand">THE VOID CONNECT</span>
            <span class="member-card__tier">${esc(tier?.name ?? '—')}</span>
          </div>
          <div class="member-card__chip" aria-hidden="true"><span></span><span></span><span></span></div>
          <div class="member-card__number tabular">${esc(card?.cardNumber ?? 'NO CARD')}</div>
          <div class="member-card__foot">
            <div>
              <span class="member-card__label">Member</span>
              <span class="member-card__name">${esc(member?.name ?? '—')}</span>
            </div>
            <div>
              <span class="member-card__label">Valid until</span>
              <span class="member-card__date tabular">${esc(membership?.validUntil ?? '—')}</span>
            </div>
          </div>
          <div class="member-card__status">
            ${statusBadge(membership?.status ?? 'UNKNOWN', `Membership: ${membership?.status ?? 'UNKNOWN'}`)}
            ${statusBadge(card?.status ?? 'UNKNOWN', `Card: ${card?.status ?? 'UNKNOWN'}`)}
          </div>
        </div>
        <div class="member-card member-card--back">
          <div class="member-card__back-head">
            <span class="member-card__brand">THE VOID CONNECT</span>
            <span class="member-card__label">Demo credential</span>
          </div>
          <div class="member-card__qr">
            ${token ? demoQrSvg(token.tokenId) : '<div class="member-card__qr-off">NO ACTIVE QR TOKEN</div>'}
          </div>
          <p class="member-card__warning">DEMO QR — NOT A LIVE CREDENTIAL</p>
          <p class="member-card__token tabular">${token ? esc(token.tokenId) : 'token: none'}</p>
        </div>
      </div>
    </div>
  `;
}

export function mountCardFlip(root) {
  if (!root) return;
  root.querySelectorAll('[data-card-flip]').forEach((card) => {
    const toggle = () => card.classList.toggle('is-flipped');
    card.addEventListener('click', toggle);
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggle();
      }
    });
  });
}
