import { bind, bindChange, bindInput, checked, emptyState, esc, fieldValue } from '../../components/dom.js';
import { statusBadge } from '../../components/status-badges.js';
import {
  createDraftOrder,
  createIdempotencyKey,
  getActiveMember,
  informationalProviderFee,
  recordFailedAttempt,
  submitTransaction,
  updateCartQuantity,
} from '../../state.js';
import { breakdown, money, pageHead, prepareCartQuote } from '../shared.js';

const formState = {
  mode: 'MODE_1_SPLIT',
  applyOffer: true,
  providerFeeBearer: 'UNSPECIFIED',
  simulateFailure: false,
};
let intentKey = null;
let attemptedOrderId = null;
let submitting = false;

const ensureIntent = () => {
  if (!intentKey) intentKey = createIdempotencyKey('checkout');
  return intentKey;
};

function currentQuote(ctx, root) {
  const member = getActiveMember(ctx.state);
  return prepareCartQuote(ctx.state, member, { applyOffers: root ? checked(root, 'apply-offer') : formState.applyOffer });
}

function breakdownMarkup(ctx, root) {
  const prepared = currentQuote(ctx, root);
  if (!prepared) return '<p class="muted">Your cart is empty.</p>';
  const fee = informationalProviderFee(prepared.quote.customerPayableMinor);
  return breakdown(ctx.state, prepared.quote, {
    providerFeeMinor: fee,
    providerFeeBearer: formState.providerFeeBearer,
  });
}

export function render(ctx) {
  const { state } = ctx;
  const prepared = currentQuote(ctx, null);
  const fee = prepared ? informationalProviderFee(prepared.quote.customerPayableMinor) : '0';

  return `
    <section class="page">
      ${pageHead('Checkout', 'Review the cart, apply an eligible member offer, choose a payment mode, and submit once.', `<a class="button button--ghost" href="#/member/explore">← Continue exploring</a>`)}
      ${!prepared ? emptyState('Your cart is empty', 'Add an offering from an approved partner to begin checkout.') : `
        <div class="grid grid--sidebar">
          <div class="stack">
            <div class="panel">
              <div class="panel__head">
                <h2 class="panel__title">Cart review · ${esc(state.businesses.find((b) => b.id === prepared.businessId)?.name ?? 'Partner')}</h2>
                <a class="button button--ghost button--small" href="#/member/explore">＋ Add more</a>
              </div>
              <div class="panel__body panel__body--tight">
                ${prepared.lines.map((line, index) => {
                  const cartEntry = state.cart[index];
                  const quoted = prepared.quote.lines[index];
                  return `
                    <div class="list-item">
                      <div class="list-item__main">
                        <div class="list-item__title">${esc(line.itemNameSnapshot)}</div>
                        <div class="list-item__meta tabular">${money(state, line.unitPriceMinor)} each · base ${money(state, quoted.lineCommissionBaseMinor)}${quoted.lineDiscountMinor !== '0' ? ` · offer −${money(state, quoted.lineDiscountMinor)}` : ''}</div>
                      </div>
                      <div class="list-item__side">
                        <input class="input qty-input tabular" type="number" min="1" value="${esc(cartEntry.quantity)}" data-action="cart-qty" data-id="${esc(cartEntry.id)}" aria-label="Quantity for ${esc(line.itemNameSnapshot)}" />
                        <button class="icon-button" type="button" data-action="cart-remove" data-id="${esc(cartEntry.id)}" aria-label="Remove ${esc(line.itemNameSnapshot)}">×</button>
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>

            <div class="panel">
              <div class="panel__head"><h2 class="panel__title">Payment configuration</h2></div>
              <div class="panel__body">
                <div class="form-grid">
                  <div class="field">
                    <span class="field__label">Payment mode</span>
                    <div class="segmented" role="group" aria-label="Payment mode">
                      <button class="${formState.mode === 'MODE_1_SPLIT' ? 'is-active' : ''}" type="button" data-action="mode" data-value="MODE_1_SPLIT">Mode 1 · Split</button>
                      <button class="${formState.mode === 'MODE_2_DIRECT' ? 'is-active' : ''}" type="button" data-action="mode" data-value="MODE_2_DIRECT">Mode 2 · Direct</button>
                    </div>
                    <p class="hint">Mode 1 records independent VOID / MERCHANT allocations. Mode 2 records a merchant-confirmed payment and a commission receivable — no provider split rows.</p>
                  </div>
                  <div class="field">
                    <label class="field__label" for="fee-bearer">Provider fee bearer (tracked separately)</label>
                    <select class="select" id="fee-bearer" name="providerFeeBearer" data-action="fee-bearer">
                      ${['UNSPECIFIED', 'PLATFORM', 'MERCHANT', 'CUSTOMER', 'SHARED'].map((v) => `<option value="${v}" ${formState.providerFeeBearer === v ? 'selected' : ''}>${v}</option>`).join('')}
                    </select>
                    <p class="hint tabular">Simulated provider fee: ${money(state, fee)} — never silently changes the beneficiary split.</p>
                  </div>
                  ${!prepared.entitlement.offersEligible ? `
                    <div class="notice notice--warning">
                      <strong>No active membership benefits</strong>
                      Member offers are unavailable (${esc(prepared.entitlement.reasons.join(', ') || 'not eligible')}). The purchase can still proceed without benefits.
                    </div>
                  ` : ''}
                  <label class="checkbox"><input type="checkbox" name="apply-offer" data-action="apply-offer" ${formState.applyOffer ? 'checked' : ''} ${prepared.entitlement.offersEligible ? '' : 'disabled'} /> Apply eligible member offer (${prepared.appliedOffers.length ? esc(prepared.appliedOffers.join(', ')) : 'none available'})</label>
                  ${formState.mode === 'MODE_1_SPLIT' ? `<label class="checkbox"><input type="checkbox" name="simulate-failure" data-action="simulate-failure" ${formState.simulateFailure ? 'checked' : ''} /> Simulate merchant allocation failure (reconciliation required)</label>` : ''}
                </div>
              </div>
            </div>
          </div>

          <div class="stack">
            <div class="panel">
              <div class="panel__head"><h2 class="panel__title">Live breakdown</h2></div>
              <div class="panel__body" id="checkout-breakdown">${breakdownMarkup(ctx, null)}</div>
            </div>
            <div class="panel">
              <div class="panel__body panel__body--tight">
                <button class="button button--primary button--block" type="button" data-action="submit-checkout">Capture payment (simulated)</button>
                <button class="button button--ghost button--block" type="button" data-action="simulate-attempt" style="margin-top:8px" ${attemptedOrderId ? 'disabled' : ''}>Simulate a failed provider attempt</button>
                <p class="hint" style="margin-top:10px">One idempotency key is reused for duplicate submissions. It is a local duplicate-click guard, not production webhook idempotency.</p>
                ${attemptedOrderId ? `<p class="notice notice--warning" style="margin-top:10px">Failed attempt recorded on ${esc(attemptedOrderId)}. Retrying reuses the same order without duplicating captures.</p>` : ''}
              </div>
            </div>
          </div>
        </div>
      `}
    </section>
  `;
}

export function mount(ctx, root) {
  ensureIntent();
  const refresh = () => {
    const host = root.querySelector('#checkout-breakdown');
    if (host) host.innerHTML = breakdownMarkup(ctx, root);
  };

  bindInput(root, 'cart-qty', (event, target) => {
    try {
      const raw = String(target.value).trim();
      if (!/^\d+$/.test(raw)) return;
      const qty = Number(raw);
      if (!Number.isSafeInteger(qty) || qty < 1) return;
      ctx.commit((state) => updateCartQuantity(state, target.dataset.id, qty));
      refresh();
    } catch (error) { ctx.toast(error.message, 'error'); }
  });
  bind(root, 'cart-remove', (_event, target) => {
    ctx.commit((state) => updateCartQuantity(state, target.dataset.id, 0), 'Item removed');
  });
  bind(root, 'mode', (_event, target) => {
    formState.mode = target.dataset.value;
    ctx.rerender();
  });
  bindChange(root, 'fee-bearer', () => {
    formState.providerFeeBearer = fieldValue(root, 'providerFeeBearer');
    refresh();
  });
  bindChange(root, 'apply-offer', () => {
    formState.applyOffer = checked(root, 'apply-offer');
    refresh();
  });
  bindChange(root, 'simulate-failure', () => {
    formState.simulateFailure = checked(root, 'simulate-failure');
  });
  bind(root, 'simulate-attempt', () => {
    try {
      const prepared = currentQuote(ctx, root);
      const member = getActiveMember(ctx.state);
      const order = ctx.mutate((state) => createDraftOrder(state, {
        orderKind: 'CART',
        memberId: member?.id ?? null,
        businessId: prepared.businessId,
        lines: prepared.lines,
        description: 'Checkout with simulated provider failure',
      }));
      ctx.mutate((state) => recordFailedAttempt(state, { orderId: order.id }));
      attemptedOrderId = order.id;
      ctx.rerender();
      ctx.toast('Provider attempt failed (simulated). Retry with the same order.', 'warning');
    } catch (error) { ctx.toast(error.message, 'error'); }
  });
  bind(root, 'submit-checkout', async (_event, target) => {
    if (submitting) return;
    submitting = true;
    target.disabled = true;
    try {
      const prepared = currentQuote(ctx, root);
      const member = getActiveMember(ctx.state);
      const key = ensureIntent();
      const result = ctx.mutate((state) => submitTransaction(state, {
        intentKey: key,
        existingOrderId: attemptedOrderId,
        orderKind: 'CART',
        memberId: member?.id ?? null,
        businessId: prepared.businessId,
        mode: formState.mode,
        lines: prepared.lines,
        description: 'Standard cart checkout',
        providerFeeMinor: informationalProviderFee(prepared.quote.customerPayableMinor),
        providerFeeBearer: formState.providerFeeBearer,
        simulateMerchantAllocationFailure: formState.simulateFailure,
      }));
      ctx.mutate((state) => { state.cart = []; });
      if (result.reused) ctx.toast('Duplicate submission guarded — existing transaction reused', 'warning');
      else ctx.toast('Payment captured (simulated)', 'success');
      await ctx.openReceipt(result.order.id);
      intentKey = null;
      attemptedOrderId = null;
      ctx.navigate('#/member/activity');
    } catch (error) {
      ctx.toast(error.message, 'error');
    } finally {
      submitting = false;
      if (target.isConnected) target.disabled = false;
    }
  });
}
