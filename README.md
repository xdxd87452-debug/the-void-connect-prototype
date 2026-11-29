# THE VOID CONNECT — Interactive Stakeholder Prototype

A polished, runnable, **client-side-only** interactive prototype for demonstrating The Void Connect's member, partner POS, and admin experiences. It is **not** a production application: there is no backend, no real payment gateway, no real authentication, and no live QR verification.

---

## 1. Quick start

```bash
npm install
npm run dev      # Vite dev server (default: http://localhost:5173)
npm test         # Node built-in test runner — no external test libraries
npm run build    # Production static bundle in dist/
npm run preview  # Preview the built bundle
```

Requirements: Node.js 18+ (verified on Node 23) and npm.

The app boots from an empty LocalStorage into deterministic seed data. Use **↺ Reset Demo Data** in the top bar at any time to restore it.

---

## 2. What is in the box

### Tech stack
- HTML5, CSS3, Vanilla JavaScript ES Modules, Vite.
- Tests use `node --test tests/*.test.js` with `node:assert` only.
- No React / Vue / Angular / TypeScript / CSS frameworks / backend SDKs.

### File tree

```text
.
├── index.html
├── package.json
├── vite.config.js
├── README.md
├── src/
│   ├── main.js                  # Bootstrap, shell, role/persona/business switchers, hash routing
│   ├── router.js                # #/member/..., #/partner/..., #/admin/... hash router
│   ├── state.js                 # Store, selectors, lifecycle mutations, LocalStorage, reset, metrics
│   ├── mock-data.js             # Deterministic seed data (members, partners, transactions, ledger)
│   ├── calculator.js            # Pure BigInt financial & refund engine (single source of truth)
│   ├── components/
│   │   ├── dom.js               # HTML escaping, event delegation, form helpers
│   │   ├── modal.js             # Accessible modal dialog
│   │   ├── drawer.js            # Slide-in drawer
│   │   ├── toast.js             # Live-region toast notifications
│   │   ├── status-badges.js     # Text + glyph status badges (never colour-only)
│   │   ├── card-flip.js         # 3D membership card + deterministic decorative DEMO QR
│   │   └── receipt.js           # Read-only transaction receipt
│   ├── views/
│   │   ├── shared.js            # Shared page/metric/breakdown/cart-quote helpers
│   │   ├── member/              # home, explore, business-detail, membership, checkout,
│   │   │                        # activity, profile, onboarding
│   │   ├── partner/             # dashboard, verify, quick-charge, transactions
│   │   └── admin/               # overview, businesses, memberships, financials, commissions
│   └── styles/
│       ├── tokens.css           # Frozen dark editorial design tokens
│       ├── global.css           # Typography, shell, layout, focus styles
│       ├── components.css       # Cards, badges, tables, 3D card, modals, toasts, receipts
│       └── responsive.css       # Desktop / tablet / mobile adaptations
└── tests/
    ├── calculator.test.js       # BigInt splits, rounding, rate precedence, refunds
    └── state.test.js            # Entitlement, rate bounds, reconciliation, invoices, refunds, drafts
```

### State architecture (independent models, never one overloaded status)

- **Identity / access:** `members`, `membershipTiers`, `memberships` (`ACTIVE | EXPIRED`), `membershipCards` (`ACTIVE | REVOKED`), `qrTokens` (`ACTIVE | REVOKED`).
  - QR regeneration revokes only the previous token; the card and membership are untouched.
  - Card revocation revokes its QR tokens but keeps the membership.
  - QR payloads are opaque demo strings; no member ID or PII is encoded.
- **Network / catalog:** `businessCategories` (directory), `commissionCategories` (rate config), `businesses` (`PENDING | APPROVED | SUSPENDED | REJECTED`, optional partner override), `catalogItems`, `memberOffers` (business, optional product, tier, discount type/value, `quickChargeEligible`).
- **Commerce / finance:** `orders` (order status), `orderItems`, `payments` (payment status + verification level + fee bearer), `paymentAllocations` (Mode 1 only), `commissionAssessments`, `commissionAssessmentLines` (snapshotted rate + per-line refund tracking), `merchantInvoices` (billed total, adjustments, credits, amount due), `invoiceAdjustments`, `merchantCreditNotes`, `refunds`, `refundLineAllocations`, `paymentAttempts`, `idempotencyKeys`, and `ledgerJournals` + postings marked `SIMULATED_DEMO_ONLY`.

### Financial engine (`src/calculator.js`)

- One currency preset: **VND / ₫ / 0 fraction digits**, centralised in `DEFAULT_CURRENCY`. Jurisdiction and final currency remain unconfirmed; this is a demonstration preset.
- All amounts are integer minor-unit **decimal strings** in state/LocalStorage. Arithmetic is **BigInt only**, including display formatting (manual grouping, no `Number(...)` on money, no exponent notation).
- Commission split uses floored basis-point math: `commission = base * bps / 10000`, `merchantNet = base - commission`, so `commission + merchantNet === base` always.
- Rate precedence is resolved **per line** and snapshotted at transaction creation: **Partner override > Commission category > Global default (1000 bps)**. Existing assessment lines never change when rates are edited.
- **Rate validation:** every commission rate and percentage member discount must be an integer in `[0, 10000]` bps, enforced in `assertRateBps()` and all state mutations. 100% commission yields zero merchant net, never a negative allocation.
- **Provisional demo policy:** `commissionBase = subtotal − memberDiscount`, excluding taxes and tips. Under this tax-free/tip-free policy each refund line's cash refund equals its commissionable-base reversal. This is explicitly not an approved contractual or tax policy.
- **Entitlement:** member offers require ACTIVE member + ACTIVE membership + today within validity dates. Partner POS additionally requires ACTIVE card and ACTIVE QR token. Tier alone never grants perks.
- Provider fees (`providerFeeMinor`, `providerFeeBearer`) are informational and tracked separately; they never alter the 90/10 beneficiary split.
- Refunds validate payment-level cash (`originalRefundableMinor`, `cumulativeRefundedMinor`, `remainingRefundableMinor`) and per-line commissionable base independently, with proportional reversal and full-refund remainder absorption. `refundLineAllocations` reconciles line cash to the payment-level cash refund.
- One idempotency key per logical checkout / Quick Charge intent; duplicate submissions reuse the stored result. **This is a local duplicate-click guard, not production-grade distributed idempotency.**
- An order may have failed payment attempts; only one successful capture is allowed, failed attempts create no assessments, and a successful capture creates its assessment exactly once.

---

## 3. Guided stakeholder journeys

### Member (`#/member/...`)
1. **Home** — persona greeting, active tier/status, card shortcut, featured approved partners, recent activity, and **Register New Demo Member** (new Core member, no assumed pricing).
2. **Explore** — search by business/offering, directory-category chips, PRODUCT/SERVICE filter, sort, add to cart. Only `APPROVED` businesses appear.
3. **Business details** — distinct partner copy, locations, catalog, and member offers clearly separated from Void commission.
4. **Membership** — 3D-flipping card, demo QR with **DEMO QR — NOT A LIVE CREDENTIAL**, tier benefits, QR regeneration, card revocation/reactivation, independent lifecycle badges.
5. **Checkout** — cart review, optional eligible offer, Mode 1 / Mode 2 selector, provider-fee bearer, live BigInt breakdown, duplicate-submit guard, simulated failed attempt + retry, receipt.
6. **Activity** — cart and Quick Charge history with independent order, payment + verification, allocation, and commission statuses; receipts.
7. **Profile** — persona switching and member status controls.

### Partner POS (`#/partner/...`)
- **Dashboard** — separate transaction count, GMV, Mode 1 settled merchant net, pending/reconciliation allocations, Mode 2 accrued and invoiced commission.
- **Verify Member** — lookup by membership number or one-click demo QR presets; membership/card/QR statuses checked independently; eligible perks listed.
- **Quick Charge** — custom amount, description, optional member, explicit perk gating, commission-category selection, Mode 1 split (with independent MERCHANT failure simulation) or Mode 2 merchant confirmation with a receivable and **no fabricated provider split rows**.
- **Transactions** — filterable ledger with every status shown independently and receipt inspection.

### Void Admin (`#/admin/...`)
- **Overview** — platform metrics including commission received vs accrued, gross and per-business net receivables, open merchant credit balances, reversed commission, awaiting split settlement, and reconciliation count.
- **Businesses** — approve/reject applications, suspend/reactivate (immediately changes Member Explore while preserving history), directory and commission-category assignment, partner overrides.
- **Memberships** — Core/Plus benefits and offer config (including `quickChargeEligible`), member/card/QR lifecycle controls.
- **Financials & Refunds** — orders, allocations with failure reasons and reconciliation resolution, disputes, balanced simulated journals, and full/partial refunds across selected assessment lines, including invoice adjustments and merchant credit notes.
- **Commissions** — global/category/partner rates for future transactions, Mode 2 invoice generation with remaining-commission billing, invoice adjustments/credit notes, and mark-invoice-paid.

Use the top-bar role switcher to swap the **entire navigation and layout**; role, route, and active persona/business are synced to the hash and LocalStorage. Browser Back/Forward and reload work.

---

## 4. Verification performed

- `npm install` — clean install, 0 vulnerabilities.
- `npm test` — 33/33 passing across `tests/calculator.test.js` (13 tests) and `tests/state.test.js` (20 tests): all required split examples, `MAX_SAFE_INTEGER` BigInt formatting, rate precedence and bounds, mixed-category aggregation, perk gating, multi-step refunds, expired/date-invalid entitlement, POS card/QR gating, exact-amount allocation reconciliation, remaining-commission Mode 2 invoicing, invoice adjustments, merchant credit notes, balanced invoice-payment/credit journals, Mode 2 off-platform customer refunds, single revenue reversal per refund, receivable reduction before invoice payment, merchant credit isolation, multi-line refund reconciliation, draft retry preservation, and Admin/Partner receivable reporting.
- `npm run build` — clean Vite production build, no warnings or errors.
- Browser smoke verification (Chromium): role switching and full nav swap, persona/business switching, production-boundaries disclosure, Explore search/filter, onboarding, card flip + QR regeneration + card revocation, cart checkout with offer/discounts and Mode 1 failed allocation, receipts, activity statuses, Mode 2 Quick Charge with partner-override rate snapshot and merchant confirmation, partner verification presets, partner suspension/reactivation visible in Explore, allocation reconciliation, full refund via UI, invoice generation/mark-paid, LocalStorage reload persistence, Reset Demo Data, browser Back/Forward, and mobile layout in a 390px viewport.
- A domain-level integration script also verified mixed-category aggregation, failed-attempt retry without duplicate orders/payments/assessments, idempotent duplicate submit, Mode 2 no-allocation rule, multi-line partial refunds, invoice lifecycle, persistence, and reset.

### Targeted QA corrections
- Membership benefits are now gated by member/membership status and validity dates (plus card/QR at POS); Jordan Lee remains expired with active card/QR.
- Admin refund forms derive per-line cash and base reversals from one cash total, cap each line at its remaining refundable base, disable fully refunded lines, and keep payment/line totals reconciled.
- Basis-point rates and percentage discounts are validated at 0–10,000 bps in the shared engine and state mutations.
- Allocations can only be SETTLED at exactly the expected amount; partial amounts are rejected.
- Invoices accept uninvoiced Mode 2 assessments with remaining net commission, including partially reversed assessments. Invoice payment posts one balanced simulated bank/receivable journal and blocks duplicate posting.
- VC-000243's commission is PAID because its VOID allocation settled; outstanding merchant receivables are Mode 2 only.
- Retries reuse a frozen draft quote (business/member validated), so cart edits after a failed attempt cannot change the original order.

### Final invoice/refund consistency patch
- A partial refund before invoicing leaves the assessment `PARTIALLY_REVERSED` but invoiceable for its remaining net commission; the invoice bills the remaining amount, never the original gross.
- A refund after an unpaid invoice is issued creates an `invoiceAdjustments` credit line and reduces `amountDueMinor` while preserving the original billed total. The invoice status becomes `ADJUSTED`.
- A refund after an invoice is paid never mutates the historical paid invoice. It creates an open `merchantCreditNotes` balance backed by a balanced `SIMULATED_DEMO_ONLY` journal (debit commission reversal, credit merchant credit balance).
- Open merchant credits are applied automatically to the next invoice for that business. Platform receivables are netted **per business**, so one merchant's credit cannot cancel another merchant's debt. Collected commission (`commissionReceived`) and reversed commission (`commissionReversed`) are reported separately.
- Partially reversed Mode 2 assessments remain visible in outstanding receivables; fully reversed assessments do not. No invoice can collect its original gross after an adjustment.

### Final Mode 2 accounting and reporting correction
- Mode 2 customer cash is merchant-to-customer and off-platform. A Mode 2 refund records `refundChannel: MERCHANT_OFF_PLATFORM` / `refundSettlement: MERCHANT_CONFIRMED` and posts **no** Void `Payment Clearing (simulated)`, `Refund Payable (simulated)`, or `Simulated Bank / Cash` movement. Mode 1 provider-refund simulation keeps its separate clearing entry.
- Illustrative Mode 2 journal mapping:
  - Accrual: debit `Merchant Commission Receivable`, credit `Void Commission Revenue`.
  - Reversal before invoice payment: debit `Void Commission Revenue (reversal)`, credit `Merchant Commission Receivable`.
  - Reversal after invoice payment: debit `Void Commission Revenue (reversal)`, credit `Merchant Credit Balance (simulated)`.
- Each refund produces exactly one commission revenue reversal. For an unpaid invoice, only the adjusted portion reduces the receivable; any excess becomes a merchant credit note instead of a second reversal. The credit-note journal is the sole reversal for a paid-invoice refund.
- `invoiceAdjustments` and `merchantCreditNotes` both carry the `refundId`; the adjustment and credit note reference their journal. Every journal remains balanced under the `SIMULATED_DEMO_ONLY` mark.
- Admin `commissionAccrued` includes uninvoiced `ACCRUED` and `PARTIALLY_REVERSED` Mode 2 commission at its remaining amount, and excludes invoiced/paid amounts. Admin also exposes `grossReceivables` and `merchantCreditBalance` alongside the per-business net `outstandingReceivables`.
- Partner `mode2Invoiced` is derived from linked invoice records (`amountDueMinor` for open invoices, collected amount for paid invoices), so an `ADJUSTED` invoice stays visible even when its assessment is `PARTIALLY_REVERSED`.

### Honest limitations / not verified
- No real payment processor, bank settlement, auth, RLS, webhook, or cryptographic QR verification exists by design.
- Partial refunds across **different lines** were verified through the calculator + state integration path and the refund form supports multiple line selections; a multi-line partial refund was not clicked through the browser UI end-to-end (the browser UI refund check used a single-line full refund).
- Mobile layout was verified in an embedded 390px viewport and via computed styles; it was not tested on a physical device.
- Currency/rate/commission-base policies are provisional demo assumptions, pending business confirmation.

---

## 5. Production boundaries (also shown in the app)

**Simulated here:** role switching and switchers, LocalStorage persistence/reset, decorative QR tokens, all payment captures and beneficiary allocations, duplicate-submit guard, and balanced journal entries.

**Required in production:** server-side identity and row-level security, signed webhooks and distributed idempotency, cryptographically signed rotatable QR credentials with revocation checks, independent provider/bank settlement feeds, approved contractual/tax/fee policies, and a confirmed jurisdiction and currency.
