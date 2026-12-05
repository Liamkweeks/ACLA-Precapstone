import { canAccessRoute, navigate, type Route } from '../router';
import '../../styles/sidebar.css';
import { supabase } from '../../utils/supabase';
import { currentUser, roleLabels } from '../../utils/userDetails';

const tabs: { route: Route; label: string }[] = [
  { route: 'reports', label: 'Reports' },
  { route: 'requests', label: 'Requests' },
  { route: 'approvals', label: 'Approvals' },
  { route: 'tags', label: 'Tags' },
  { route: 'audit_log', label: 'Audit Log' },
  { route: 'user_roles', label: 'Administration' },
];

export function renderSidebar(el: HTMLElement, active: Route) {
  const role = currentUser?.role;
  el.innerHTML = `
    <h1 class="brand">Breadcrumbs Report Manager</h1>
    <nav class="tabs">
      ${tabs
        .filter((tab) => canAccessRoute(tab.route, role))
        .map(
          (t) => `
        <button class="tab ${t.route === active ? 'active' : ''}" data-route="${t.route}">
          ${t.label}
        </button>`,
        )
        .join('')}
    </nav>
    <footer >
      <span class="user"></span>
      <button class="logout-button">Log out</button>
    </footer>
  `;

  el.querySelector('.user')!.textContent = [
    currentUser?.name,
    role && roleLabels[role],
  ]
    .filter(Boolean)
    .join(' • ');

  if (import.meta.env.DEV) {
    const footer = el.querySelector('footer')!;
    void import('./devAccountSwitcher').then(({ renderDevAccountSwitcher }) => {
      if (footer.isConnected) renderDevAccountSwitcher(footer);
    });
  }

  //Logic for log out button
  const logoutButton = el.querySelector<HTMLButtonElement>(
    'button.logout-button',
  );

  logoutButton?.addEventListener('click', async () => {
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) {
      console.error('Sign out request failed', error.message);
    }
  });

  el.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) =>
    btn.addEventListener('click', () => navigate(btn.dataset.route as Route)),
  );
}
