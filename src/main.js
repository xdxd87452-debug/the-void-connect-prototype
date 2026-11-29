import './styles/tokens.css';
import './styles/global.css';
import './styles/components.css';
import './styles/responsive.css';

import { openDrawer } from './components/drawer.js';
import { esc } from './components/dom.js';
import { openModal } from './components/modal.js';
import { openReceipt } from './components/receipt.js';
import { showToast } from './components/toast.js';
import { DEFAULT_VIEW, href, navigate, parseHash, startRouter } from './router.js';
import { formatMoney } from './calculator.js';
import {
  getActiveMember,
  getBusiness,
  loadState,
  resetDemoData,
  saveState,
} from './state.js';

import * as memberHome from './views/member/home.js';
import * as memberExplore from './views/member/explore.js';
import * as memberBusinessDetail from './views/member/business-detail.js';
import * as memberMembership from './views/member/membership.js';
import * as memberCheckout from './views/member/checkout.js';
import * as memberActivity from './views/member/activity.js';
import * as memberProfile from './views/member/profile.js';
import * as memberOnboarding from './views/member/onboarding.js';

import * as partnerDashboard from './views/partner/dashboard.js';
import * as partnerVerify from './views/partner/verify.js';
import * as partnerQuickCharge from './views/partner/quick-charge.js';
import * as partnerTransactions from './views/partner/transactions.js';

import * as adminOverview from './views/admin/overview.js';
import * as adminBusinesses from './views/admin/businesses.js';
import * as adminMemberships from './views/admin/memberships.js';
import * as adminFinancials from './views/admin/financials.js';
import * as adminCommissions from './views/admin/commissions.js';

const VIEWS = {
  member: {
    home: memberHome,
    explore: memberExplore,
    'business-detail': memberBusinessDetail,
    membership: memberMembership,
    checkout: memberCheckout,
    activity: memberActivity,
    profile: memberProfile,
    onboarding: memberOnboarding,
  },
  partner: {
    dashboard: partnerDashboard,
    verify: partnerVerify,
    'quick-charge': partnerQuickCharge,
    transactions: partnerTransactions,
  },
  admin: {
    overview: adminOverview,
    businesses: adminBusinesses,
    memberships: adminMemberships,
    financials: adminFinancials,
    commissions: adminCommissions,
  },
};

const NAV = {
  member: [
    { view: 'home', label: 'Home', icon: '◈' },
    { view: 'explore', label: 'Explore', icon: '⌕' },
    { view: 'membership', label: 'Membership', icon: '▣' },
    { view: 'activity', label: 'Activity', icon: '◷' },
    { view: 'profile', label: 'Profile', icon: '◉' },
  ],
  partner: [
    { view: 'dashboard', label: 'Dashboard', icon: '▤' },
    { view: 'verify', label: 'Verify Member', icon: '✓' },
    { view: 'quick-charge', label: 'Quick Charge', icon: '⚡' },
    { view: 'transactions', label: 'Transactions', icon: '☰' },
  ],
  admin: [
    { view: 'overview', label: 'Overview', icon: '◫' },
    { view: 'businesses', label: 'Businesses', icon: '⌂' },
    { view: 'memberships', label: 'Memberships', icon: '◎' },
    { view: 'financials', label: 'Financials & Refunds', icon: '₫' },
    { view: 'commissions', label: 'Commissions', icon: '%' },
  ],
};

const ROLE_LABELS = { member: 'Member', partner: 'Partner POS', admin: 'Void Admin' };

let state = loadState();
const app = document.getElementById('app');

/* ------------------------------------------------------------------ */
/* Context passed to every view                                         */
/* ------------------------------------------------------------------ */

function buildContext(route) {
  const ctx = {
    get state() { return state; },
    route,
    navigate,
    toast: showToast,
    openReceipt: (orderId) => openReceipt(ctx, orderId),
    openModal,
    openDrawer,
    money: (value) => formatMoney(value, state.config.currency),
    mutate(fn) {
      const result = fn(state);
      saveState(state);
      renderApp();
      return result;
    },
    commit(fn, message, tone = 'success') {
      try {
        const result = fn(state);
        saveState(state);
        renderApp();
        if (message) showToast(message, tone);
        return result;
      } catch (error) {
        showToast(error.message, 'error');
        return undefined;
      }
    },
    rerender() { renderApp(); },
  };
  return ctx;
}

/* ------------------------------------------------------------------ */
/* Shell                                                                */
/* ------------------------------------------------------------------ */

function shellMarkup(route) {
  const member = getActiveMember(state);
  const business = getBusiness(state, state.activeBusinessId);
  const roleSwitch = `
    <div class="control-group">
      <span class="control-label">Role / context</span>
      <div class="role-switch" role="group" aria-label="Switch application role">
        ${Object.keys(ROLE_LABELS).map((role) => `
          <button class="role-switch__button ${state.activeRole === role ? 'role-switch__button--active' : ''}" type="button" data-action="switch-role" data-role="${role}" aria-pressed="${state.activeRole === role}">${ROLE_LABELS[role]}</button>
        `).join('')}
      </div>
    </div>
  `;

  let personaControl = '';
  if (route.role === 'member') {
    personaControl = `
      <div class="control-group">
        <label class="control-label" for="active-persona">Member persona</label>
        <select class="select" id="active-persona" data-action="switch-persona" style="min-width:190px">
          ${state.members.map((m) => `<option value="${esc(m.id)}" ${m.id === state.activeMemberId ? 'selected' : ''}>${esc(m.name)} · ${esc(m.memberNumber)}</option>`).join('')}
        </select>
      </div>
    `;
  } else if (route.role === 'partner') {
    personaControl = `
      <div class="control-group">
        <label class="control-label" for="active-business">Active business (POS)</label>
        <select class="select" id="active-business" data-action="switch-business" style="min-width:210px">
          ${state.businesses.map((b) => `<option value="${esc(b.id)}" ${b.id === state.activeBusinessId ? 'selected' : ''}>${esc(b.name)} · ${esc(b.status)}</option>`).join('')}
        </select>
      </div>
    `;
  } else {
    personaControl = `
      <div class="control-group">
        <span class="control-label">Governance context</span>
        <span class="badge badge--info">VOID ADMIN · ALL BUSINESSES</span>
      </div>
    `;
  }

  return `
    <div class="app-shell">
      <header class="topbar">
        <div class="topbar__brand">
          <span class="brand-mark" aria-hidden="true"><span>◇</span></span>
          <span class="wordmark">THE VOID CONNECT</span>
          <span class="demo-badge">Demo mode</span>
          <button class="button button--ghost button--small" type="button" data-action="boundaries">Production boundaries</button>
        </div>
        <div class="topbar__controls">
          ${roleSwitch}
          ${personaControl}
          <button class="button button--small" type="button" data-action="reset-demo">↺ Reset Demo Data</button>
        </div>
      </header>
      <div class="shell-body">
        <nav class="sidebar" aria-label="${esc(ROLE_LABELS[route.role])} navigation">
          <div class="sidebar__section">
            <p class="sidebar__label">${esc(ROLE_LABELS[route.role])}</p>
            ${NAV[route.role].map((item) => `
              <a class="nav-item ${route.view === item.view ? 'nav-item--active' : ''}" href="${href(route.role, item.view)}" aria-current="${route.view === item.view ? 'page' : 'false'}">
                <span class="nav-item__icon" aria-hidden="true">${item.icon}</span>${esc(item.label)}
              </a>
            `).join('')}
          </div>
          <div class="sidebar__footer">
            ${route.role === 'member' ? `Persona: ${esc(member?.name ?? '—')}` : ''}
            ${route.role === 'partner' ? `Operating: ${esc(business?.name ?? '—')}` : ''}
            ${route.role === 'admin' ? 'Platform-wide view' : ''}
            <br />LocalStorage · simulated ledger
          </div>
        </nav>
        <main class="main" id="main-view"></main>
      </div>
    </div>
  `;
}

function boundariesBody() {
  return `
    <div class="stack">
      <div class="notice notice--danger">
        <strong>This is an interactive stakeholder prototype</strong>
        Nothing here is connected to a production backend, payment processor, bank, or identity provider.
      </div>
      <div class="panel">
        <div class="panel__head"><h2 class="panel__title">Simulated in this prototype</h2></div>
        <div class="panel__body panel__body--tight">
          <ul class="detail-list" style="font-size:12px">
            <li>Role switching and persona/business switchers (no real authorization or RLS).</li>
            <li>LocalStorage persistence and one-click seed reset.</li>
            <li>Membership cards and deterministic DEMO QR patterns (no cryptographic verification, no PII in payload).</li>
            <li>Payment captures, provider verification levels, and beneficiary allocations — all invented client-side.</li>
            <li>Duplicate-submit guard via a local idempotency key (not distributed/webhook idempotency).</li>
            <li>Balanced ledger journals explicitly marked SIMULATED_DEMO_ONLY.</li>
            <li>Commission base policy, provider fees, and rates — provisional demo assumptions.</li>
          </ul>
        </div>
      </div>
      <div class="panel">
        <div class="panel__head"><h2 class="panel__title">Required in production</h2></div>
        <div class="panel__body panel__body--tight">
          <ul class="detail-list" style="font-size:12px">
            <li>Server-side identity, row-level security, audit logs, and signed role claims.</li>
            <li>Real payment gateway integration with verified webhooks and signed idempotency keys.</li>
            <li>Cryptographically signed, rotatable QR credentials with offline revocation checks.</li>
            <li>Independent provider/bank settlement feeds and reconciliation workflows.</li>
            <li>Approved tax, fee-bearing, refund, and commission contracts (the 90/10 split here is a demo).</li>
            <li>Confirmed jurisdiction and currency. VND with 0 minor digits is a demonstration preset only.</li>
          </ul>
        </div>
      </div>
    </div>
  `;
}

function mountShell(root, route) {
  root.querySelectorAll('[data-action="switch-role"]').forEach((button) => {
    button.addEventListener('click', () => {
      const role = button.dataset.role;
      if (state.activeRole === role) return;
      state.activeRole = role;
      saveState(state);
      navigate(href(role, DEFAULT_VIEW[role]));
      renderApp();
    });
  });
  root.querySelector('[data-action="switch-persona"]')?.addEventListener('change', (event) => {
    state.activeMemberId = event.target.value;
    saveState(state);
    renderApp();
    showToast('Active member persona switched');
  });
  root.querySelector('[data-action="switch-business"]')?.addEventListener('change', (event) => {
    state.activeBusinessId = event.target.value;
    saveState(state);
    renderApp();
    showToast('Active POS business switched');
  });
  root.querySelector('[data-action="boundaries"]')?.addEventListener('click', () => {
    openModal({
      title: 'Production boundaries',
      eyebrow: 'Prototype disclosure',
      size: 'lg',
      body: boundariesBody(),
      actions: [{ label: 'Understood', value: null, primary: true }],
    });
  });
  root.querySelector('[data-action="reset-demo"]')?.addEventListener('click', () => {
    openModal({
      title: 'Reset demo data?',
      body: '<p>This restores the original seed state in LocalStorage, including members, businesses, transactions, allocations, refunds, and invoices.</p>',
      actions: [
        { label: 'Cancel', value: null },
        { label: 'Reset everything', value: 'reset', variant: 'danger', primary: true },
      ],
    }).then((answer) => {
      if (answer !== 'reset') return;
      state = resetDemoData();
      navigate(href(state.activeRole, DEFAULT_VIEW[state.activeRole]));
      renderApp();
      showToast('Demo data restored to seed state', 'success');
    });
  });
}

/* ------------------------------------------------------------------ */
/* Render loop                                                          */
/* ------------------------------------------------------------------ */

function renderApp() {
  let route = parseHash();
  const viewModule = VIEWS[route.role]?.[route.view];
  if (!viewModule) {
    const fallback = DEFAULT_VIEW[route.role];
    navigate(href(route.role, fallback));
    route = parseHash(href(route.role, fallback));
  }
  if (state.activeRole !== route.role) {
    state.activeRole = route.role;
    saveState(state);
  }

  const ctx = buildContext(route);
  app.innerHTML = shellMarkup(route);
  const main = app.querySelector('#main-view');
  main.innerHTML = viewModule.render(ctx);
  mountShell(app, route);
  viewModule.mount?.(ctx, main);
}

if (!globalThis.location?.hash) {
  globalThis.location.replace(href(state.activeRole, DEFAULT_VIEW[state.activeRole]));
}
startRouter(renderApp);
