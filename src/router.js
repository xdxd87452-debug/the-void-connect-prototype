const ROLES = ['member', 'partner', 'admin'];

export const DEFAULT_VIEW = Object.freeze({
  member: 'home',
  partner: 'dashboard',
  admin: 'overview',
});

export function parseHash(hash = globalThis.location?.hash ?? '') {
  const clean = String(hash).replace(/^#\/?/, '').replace(/\/$/, '');
  const segments = clean ? clean.split('/').filter(Boolean) : [];
  const roleSegment = segments[0];
  const role = ROLES.includes(roleSegment) ? roleSegment : 'member';
  const view = segments[1] || DEFAULT_VIEW[role];
  const params = segments.slice(2);
  return {
    role,
    view,
    params,
    hash: `#/${role}/${view}${params.length ? `/${params.join('/')}` : ''}`,
  };
}

export function href(role, view, ...params) {
  return `#/${role}/${view}${params.length ? `/${params.join('/')}` : ''}`;
}

export function navigate(path) {
  const next = String(path).startsWith('#') ? String(path) : `#${path}`;
  if (globalThis.location) {
    if (globalThis.location.hash === next) return;
    globalThis.location.hash = next;
  }
}

export function startRouter(handler) {
  const fire = () => handler(parseHash());
  globalThis.addEventListener?.('hashchange', fire);
  return fire();
}

/** Ensure a usable hash exists on first load and after role changes. */
export function ensureHash(state) {
  if (!globalThis.location?.hash || parseHash().view === '') {
    globalThis.location.replace(href(state.activeRole, DEFAULT_VIEW[state.activeRole]));
  }
}
