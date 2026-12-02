import { supabase } from '../../utils/supabase';
import { currentUser, roleLabels } from '../../utils/userDetails';
import './devAccountSwitcher.css';

const accounts = {
  employee: import.meta.env.VITE_DEV_EMPLOYEE_EMAIL || 'employee@supabase.com',
  manager: import.meta.env.VITE_DEV_MANAGER_EMAIL || 'manager@supabase.com',
  auditor: import.meta.env.VITE_DEV_AUDITOR_EMAIL || 'auditor@supabase.com',
  admin: import.meta.env.VITE_DEV_ADMIN_EMAIL || 'admin@supabase.com',
};
const password = '123456';

let switching = false;

export function renderDevAccountSwitcher(footer: HTMLElement) {
  const switcher = document.createElement('div');
  switcher.className = 'dev-account-switcher';
  switcher.innerHTML = `
    <fieldset>
      <legend>Switch account</legend>
    </fieldset>
    <p role="status"></p>
  `;

  const options = switcher.querySelector('fieldset')!;
  const status = switcher.querySelector('p')!;
  const signedInEmail = currentUser?.email?.toLowerCase();

  for (const role of ['employee', 'manager', 'auditor', 'admin'] as const) {
    const email = accounts[role];
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = roleLabels[role];

    if (email.toLowerCase() === signedInEmail) {
      button.setAttribute('aria-current', 'true');
      button.textContent += ' (current)';
      button.disabled = true;
    }

    button.addEventListener('click', async () => {
      if (switching) return;

      switching = true;
      options.disabled = true;
      status.textContent = `Signing in as ${roleLabels[role]}…`;
      try {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        status.textContent = error ? error.message : '';
      } catch {
        status.textContent = 'Unable to switch accounts. Try again.';
      } finally {
        switching = false;
        options.disabled = false;
      }
    });
    options.append(button);
  }

  footer.querySelector('.logout-button')!.before(switcher);
}
