import { esc } from './dom.js';

let activeDrawer = null;

function closeDrawer() {
  if (!activeDrawer) return;
  const drawer = activeDrawer;
  activeDrawer = null;
  drawer.classList.add('drawer-overlay--closing');
  setTimeout(() => drawer.remove(), 160);
  document.removeEventListener('keydown', onKey);
}

function onKey(event) {
  if (event.key === 'Escape') closeDrawer();
}

export function openDrawer({ title = '', eyebrow = '', body = '' } = {}) {
  closeDrawer();
  const overlay = document.createElement('div');
  overlay.className = 'drawer-overlay';
  overlay.innerHTML = `
    <aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
      <header class="drawer__header">
        ${eyebrow ? `<p class="eyebrow">${esc(eyebrow)}</p>` : ''}
        <h2 id="drawer-title">${esc(title)}</h2>
        <button class="icon-button drawer__close" type="button" aria-label="Close panel">×</button>
      </header>
      <div class="drawer__body">${body}</div>
    </aside>
  `;
  document.body.appendChild(overlay);
  activeDrawer = overlay;
  document.addEventListener('keydown', onKey);
  overlay.querySelector('.drawer__close').addEventListener('click', closeDrawer);
  overlay.addEventListener('mousedown', (event) => {
    if (event.target === overlay) closeDrawer();
  });
  overlay.querySelector('.drawer__close')?.focus();
  return closeDrawer;
}
