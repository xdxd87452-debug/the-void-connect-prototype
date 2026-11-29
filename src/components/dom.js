/** Escape untrusted-looking text before injecting into innerHTML. */
export function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Delegate click events for a data-action attribute inside a root element. */
export function bind(root, action, handler) {
  if (!root) return () => {};
  const listener = (event) => {
    const target = event.target.closest(`[data-action="${action}"]`);
    if (!target || !root.contains(target)) return;
    handler(event, target);
  };
  root.addEventListener('click', listener);
  return () => root.removeEventListener('click', listener);
}

/** Delegate change events for a data-action attribute. */
export function bindChange(root, action, handler) {
  if (!root) return () => {};
  const listener = (event) => {
    const target = event.target.closest(`[data-action="${action}"]`);
    if (!target || !root.contains(target)) return;
    handler(event, target);
  };
  root.addEventListener('change', listener);
  return () => root.removeEventListener('change', listener);
}

export function bindInput(root, action, handler) {
  if (!root) return () => {};
  const listener = (event) => {
    const target = event.target.closest(`[data-action="${action}"]`);
    if (!target || !root.contains(target)) return;
    handler(event, target);
  };
  root.addEventListener('input', listener);
  return () => root.removeEventListener('input', listener);
}

export function fieldValue(root, name) {
  return root.querySelector(`[name="${name}"]`)?.value ?? '';
}

export function checked(root, name) {
  return Boolean(root.querySelector(`[name="${name}"]`)?.checked);
}

export function emptyState(title, detail = '') {
  return `
    <div class="empty-state">
      <div class="empty-state__mark" aria-hidden="true">◇</div>
      <h3>${esc(title)}</h3>
      ${detail ? `<p>${esc(detail)}</p>` : ''}
    </div>
  `;
}
