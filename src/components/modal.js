import { esc } from './dom.js';

let activeOverlay = null;

function close() {
  if (!activeOverlay) return;
  const overlay = activeOverlay;
  activeOverlay = null;
  overlay.classList.add('overlay--closing');
  setTimeout(() => overlay.remove(), 160);
  document.removeEventListener('keydown', onKeydown);
}

function onKeydown(event) {
  if (event.key === 'Escape') close();
}

/**
 * openModal({ title, eyebrow, body, actions, size })
 * actions: [{ label, value, variant, primary }]
 * Returns a Promise resolving to the chosen action value (or null on dismiss).
 */
export function openModal({
  title = '',
  eyebrow = '',
  body = '',
  actions = [{ label: 'Close', value: null, primary: true }],
  size = 'md',
} = {}) {
  close();
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    overlay.innerHTML = `
      <div class="modal modal--${size}" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <header class="modal__header">
          ${eyebrow ? `<p class="eyebrow">${esc(eyebrow)}</p>` : ''}
          <h2 id="modal-title">${esc(title)}</h2>
          <button class="icon-button modal__close" type="button" aria-label="Close dialog">×</button>
        </header>
        <div class="modal__body">${body}</div>
        <footer class="modal__footer"></footer>
      </div>
    `;
    document.body.appendChild(overlay);
    activeOverlay = overlay;
    document.addEventListener('keydown', onKeydown);

    const finish = (value) => {
      close();
      resolve(value);
    };
    overlay.querySelector('.modal__close').addEventListener('click', () => finish(null));
    overlay.addEventListener('mousedown', (event) => {
      if (event.target === overlay) finish(null);
    });
    const footer = overlay.querySelector('.modal__footer');
    actions.forEach((action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `button ${action.primary ? 'button--primary' : 'button--ghost'} ${action.variant === 'danger' ? 'button--danger' : ''}`;
      button.textContent = action.label;
      button.addEventListener('click', () => finish(action.value ?? null));
      footer.appendChild(button);
    });
    const focusTarget = footer.querySelector('button') ?? overlay.querySelector('.modal__close');
    focusTarget?.focus();
  });
}
