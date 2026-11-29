import { fieldValue } from '../../components/dom.js';
import { onboardMember } from '../../state.js';
import { pageHead } from '../shared.js';

export function render(ctx) {
  return `
    <section class="page" style="max-width:760px">
      ${pageHead('Register New Demo Member', 'Creates a Core-tier member with an active membership, card, and opaque demo QR token. No paid membership pricing or tier rules are assumed.', `<a class="button button--ghost" href="#/member/home">← Cancel</a>`)}
      <div class="panel">
        <div class="panel__body">
          <form id="onboarding-form" class="form-grid">
            <div class="field">
              <label class="field__label" for="onboard-name">Full name</label>
              <input class="input" id="onboard-name" name="name" required placeholder="e.g. Sam Rivera" autocomplete="name" />
            </div>
            <div class="field">
              <label class="field__label" for="onboard-email">Email (optional, demo only)</label>
              <input class="input" id="onboard-email" name="email" type="email" placeholder="sam@example.demo" autocomplete="email" />
            </div>
            <div class="notice notice--info">
              <strong>Default demo tier: Core</strong>
              The new member receives an ACTIVE membership, ACTIVE card, and ACTIVE opaque QR token. All of these lifecycles can be changed independently later.
            </div>
            <div class="form-actions">
              <button class="button button--primary" type="submit">Create member</button>
            </div>
          </form>
        </div>
      </div>
    </section>
  `;
}

export function mount(ctx, root) {
  const form = root.querySelector('#onboarding-form');
  if (!form) return;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      const member = ctx.mutate((state) => onboardMember(state, {
        name: fieldValue(root, 'name'),
        email: fieldValue(root, 'email'),
      }));
      ctx.commit((state) => { state.activeMemberId = member.id; }, 'Demo member created and activated', 'success');
      ctx.navigate('#/member/membership');
    } catch (error) {
      ctx.toast(error.message, 'error');
    }
  });
}
