import { bind, bindChange, bindInput, checked, esc, fieldValue } from '../../components/dom.js';
import { moneyToBigInt, quoteCartLine, resolveOfferDiscount } from '../../calculator.js';
import {
  createIdempotencyKey,
  getBusiness,
  informationalProviderFee,
  isMemberEntitled,
  resolveRateForLine,
  submitTransaction,
} from '../../state.js';
import { breakdown, money, pageHead, rateBadge } from '../shared.js';

const form = {
  amount: '100000',
  description: '',
  memberId: '',
  categoryId: '',
  mode: 'MODE_1_SPLIT',
  perkSelected: false,
  feeBearer: 'UNSPECIFIED',
  simulateFailure: false,
};
let intentKey = null;
let submitting = false;

function ensureIntent() {
  if (!intentKey) intentKey = createIdempotencyKey('quick-charge');
  return intentKey;
}

function eligibleOffer(ctx) {
  const { state } = ctx;
  const member = state.members.find((m) => m.id === form.memberId);
  // POS perks require an ACTIVE member, membership valid today, ACTIVE card and
  // ACTIVE QR token — not merely a matching tier.
  if (!member || !isMemberEntitled(state, member.id, { requirePosVerification: true })) return null;
  return state.memberOffers.find(
    (o) => o.businessId === state.activeBusinessId &&
      o.tierId === member.tierId &&
      o.catalogItemId === null &&
      o.quickChargeEligible === true,
  ) ?? null;
}

function prepareQuote(ctx, root) {
  const { state } = ctx;
  const amount = root ? fieldValue(root, 'amount') : form.amount;
  if (!/^\d+$/.test(String(amount).trim())) return { error: 'Enter a positive whole-number amount' };
  const base = moneyToBigInt(amount);
  if (base <= 0n) return { error: 'Amount must be greater than zero' };
  if (root) form.amount = String(amount).trim();

  const offer = eligibleOffer(ctx);
  const perkSelected = root ? checked(root, 'perk') : form.perkSelected;
  const member = state.members.find((m) => m.id === form.memberId);
  const discount = offer
    ? resolveOfferDiscount({
        offer,
        tierId: member?.tierId ?? null,
        context: 'QUICK_CHARGE',
        quickChargePerkSelected: perkSelected,
        amountMinor: base.toString(),
        catalogItemId: null,
      })
    : '0';
  const categoryId = form.categoryId || null;
  const rate = resolveRateForLine(state, { businessId: state.activeBusinessId, commissionCategoryId: categoryId });
  const line = quoteCartLine({
    itemNameSnapshot: (root ? fieldValue(root, 'description') : form.description) || 'Quick Charge (ad-hoc)',
    quantity: '1',
    unitPriceMinor: base.toString(),
    lineDiscountMinor: discount,
    commissionCategoryIdSnapshot: categoryId,
    rateBpsSnapshot: rate.rateBps,
    rateSourceSnapshot: rate.rateSource,
  });
  const commission = line.lineCommissionMinor;
  const merchantNet = line.lineMerchantNetMinor;
  return {
    line,
    rate,
    offer,
    totals: {
      subtotalMinor: line.lineSubtotalMinor,
      memberDiscountMinor: line.lineDiscountMinor,
      customerPayableMinor: (moneyToBigInt(line.lineSubtotalMinor) - moneyToBigInt(line.lineDiscountMinor)).toString(),
      commissionBaseMinor: line.lineCommissionBaseMinor,
      commissionMinor: commission,
      merchantNetMinor: merchantNet,
    },
  };
}

function breakdownMarkup(ctx, root) {
  const prepared = prepareQuote(ctx, root);
  if (prepared.error) return `<p class="text-danger">${esc(prepared.error)}</p>`;
  const fee = informationalProviderFee(prepared.totals.customerPayableMinor);
  return `
    <div class="badge-row">${rateBadge(prepared.rate.rateSource, prepared.rate.rateBps)}</div>
    ${breakdown(ctx.state, prepared.totals, { providerFeeMinor: fee, providerFeeBearer: form.feeBearer })}
  `;
}

export function render(ctx) {
  const { state } = ctx;
  const business = getBusiness(state, state.activeBusinessId);
  const offer = eligibleOffer(ctx);
  const members = state.members;

  return `
    <section class="page">
      ${pageHead('Quick Charge', `Ad-hoc charge terminal for ${business?.name ?? '—'}. Amount, member, perk, category, and payment mode are independent inputs.`)}

      <div class="grid grid--sidebar">
        <div class="stack">
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">Charge details</h2></div>
            <div class="panel__body">
              <div class="form-grid">
                <div class="field">
                  <label class="field__label" for="qc-amount">Amount (minor units, integer string)</label>
                  <input class="input tabular" id="qc-amount" name="amount" inputmode="numeric" value="${esc(form.amount)}" data-action="qc-input" />
                </div>
                <div class="field">
                  <label class="field__label" for="qc-description">Description</label>
                  <input class="input" id="qc-description" name="description" placeholder="e.g. Studio deposit" value="${esc(form.description)}" data-action="qc-input" />
                </div>
                <div class="field">
                  <label class="field__label" for="qc-member">Member (optional)</label>
                  <select class="select" id="qc-member" name="memberId" data-action="qc-member">
                    <option value="">Guest / no member</option>
                    ${members.map((m) => `<option value="${esc(m.id)}" ${form.memberId === m.id ? 'selected' : ''}>${esc(m.name)} · ${esc(m.memberNumber)} · ${esc(state.membershipTiers.find((t) => t.id === m.tierId)?.name ?? '')}</option>`).join('')}
                  </select>
                </div>
                ${offer ? `<label class="checkbox"><input type="checkbox" name="perk" data-action="qc-perk" ${form.perkSelected ? 'checked' : ''} /> Apply eligible Quick Charge perk: ${esc(offer.label)} (explicit selection required)</label>` : '<p class="hint">No Quick Charge-eligible member perk for the selected member at this business.</p>'}
                <div class="field">
                  <label class="field__label" for="qc-category">Commission category (Partner &gt; Category &gt; Global)</label>
                  <select class="select" id="qc-category" name="categoryId" data-action="qc-category">
                    <option value="">Use category / global default</option>
                    ${state.commissionCategories.map((c) => `<option value="${esc(c.id)}" ${form.categoryId === c.id ? 'selected' : ''}>${esc(c.name)}${c.defaultCommissionRateBps ? ` · ${esc(c.defaultCommissionRateBps)} bps` : ' · global'}</option>`).join('')}
                  </select>
                  <p class="hint">Partner override (${business?.customCommissionRateBps ?? 'none'}) always takes precedence when configured.</p>
                </div>
                <div class="field">
                  <span class="field__label">Payment mode</span>
                  <div class="segmented" role="group" aria-label="Quick Charge payment mode">
                    <button class="${form.mode === 'MODE_1_SPLIT' ? 'is-active' : ''}" type="button" data-action="qc-mode" data-value="MODE_1_SPLIT">Mode 1 · Split</button>
                    <button class="${form.mode === 'MODE_2_DIRECT' ? 'is-active' : ''}" type="button" data-action="qc-mode" data-value="MODE_2_DIRECT">Mode 2 · Direct</button>
                  </div>
                </div>
                <div class="field">
                  <label class="field__label" for="qc-fee">Provider fee bearer</label>
                  <select class="select" id="qc-fee" name="providerFeeBearer" data-action="qc-fee">
                    ${['UNSPECIFIED', 'PLATFORM', 'MERCHANT', 'CUSTOMER', 'SHARED'].map((v) => `<option value="${v}" ${form.feeBearer === v ? 'selected' : ''}>${v}</option>`).join('')}
                  </select>
                </div>
                ${form.mode === 'MODE_1_SPLIT' ? `<label class="checkbox"><input type="checkbox" name="simulateFailure" data-action="qc-failure" ${form.simulateFailure ? 'checked' : ''} /> Simulate failed merchant allocation (reconciliation required)</label>` : '<div class="notice notice--warning"><strong>Mode 2 confirmation</strong> The merchant confirms this charge. Verification level will be MERCHANT_CONFIRMED — not independent provider verification. Only a commission receivable is recorded.</div>'}
              </div>
            </div>
          </div>
        </div>

        <div class="stack">
          <div class="panel">
            <div class="panel__head"><h2 class="panel__title">Live breakdown</h2></div>
            <div class="panel__body" id="qc-breakdown">${breakdownMarkup(ctx, null)}</div>
          </div>
          <div class="panel">
            <div class="panel__body panel__body--tight">
              <button class="button button--primary button--block" type="button" data-action="qc-submit">Execute Quick Charge (simulated)</button>
              <p class="hint" style="margin-top:10px">One idempotency key per charge intent; duplicate clicks reuse it. Not production-grade distributed idempotency.</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  `;
}

export function mount(ctx, root) {
  ensureIntent();
  const refresh = () => {
    const host = root.querySelector('#qc-breakdown');
    if (host) host.innerHTML = breakdownMarkup(ctx, root);
  };
  bindInput(root, 'qc-input', refresh);
  bindChange(root, 'qc-member', () => { form.memberId = fieldValue(root, 'memberId'); form.perkSelected = false; ctx.rerender(); });
  bindChange(root, 'qc-category', () => { form.categoryId = fieldValue(root, 'categoryId'); refresh(); });
  bindChange(root, 'qc-fee', () => { form.feeBearer = fieldValue(root, 'providerFeeBearer'); refresh(); });
  bindChange(root, 'qc-perk', () => { form.perkSelected = checked(root, 'perk'); refresh(); });
  bindChange(root, 'qc-failure', () => { form.simulateFailure = checked(root, 'simulateFailure'); });
  bind(root, 'qc-mode', (_event, target) => { form.mode = target.dataset.value; ctx.rerender(); });

  bind(root, 'qc-submit', async (_event, target) => {
    if (submitting) return;
    submitting = true;
    target.disabled = true;
    try {
      const prepared = prepareQuote(ctx, root);
      if (prepared.error) throw new Error(prepared.error);
      const fee = informationalProviderFee(prepared.totals.customerPayableMinor);
      const result = ctx.mutate((state) => submitTransaction(state, {
        intentKey: ensureIntent(),
        orderKind: 'QUICK_CHARGE',
        memberId: form.memberId || null,
        businessId: state.activeBusinessId,
        mode: form.mode,
        lines: [prepared.line],
        description: fieldValue(root, 'description') || 'Quick Charge (ad-hoc)',
        providerFeeMinor: fee,
        providerFeeBearer: form.feeBearer,
        simulateMerchantAllocationFailure: form.simulateFailure,
      }));
      ctx.toast(result.reused ? 'Duplicate submission guarded — existing charge reused' : 'Quick Charge captured (simulated)', result.reused ? 'warning' : 'success');
      await ctx.openReceipt(result.order.id);
      intentKey = null;
      form.perkSelected = false;
      ctx.navigate('#/partner/transactions');
    } catch (error) {
      ctx.toast(error.message, 'error');
    } finally {
      submitting = false;
      if (target.isConnected) target.disabled = false;
    }
  });
}
