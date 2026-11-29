let container = null;

function ensureContainer() {
  if (container && document.contains(container)) return container;
  container = document.createElement('div');
  container.className = 'toast-stack';
  container.setAttribute('role', 'status');
  container.setAttribute('aria-live', 'polite');
  document.body.appendChild(container);
  return container;
}

export function showToast(message, tone = 'info', ttl = 4200) {
  const host = ensureContainer();
  const toast = document.createElement('div');
  toast.className = `toast toast--${tone}`;
  const icon = tone === 'error' ? '!' : tone === 'warning' ? '⚠' : tone === 'success' ? '✓' : 'i';
  toast.innerHTML = `
    <span class="toast__icon" aria-hidden="true">${icon}</span>
    <span class="toast__message"></span>
    <button class="toast__close" type="button" aria-label="Dismiss notification">×</button>
  `;
  toast.querySelector('.toast__message').textContent = String(message);
  const close = () => {
    if (!toast.isConnected) return;
    toast.classList.add('toast--leaving');
    setTimeout(() => toast.remove(), 180);
  };
  toast.querySelector('.toast__close').addEventListener('click', close);
  host.appendChild(toast);
  setTimeout(close, ttl);
  return close;
}
