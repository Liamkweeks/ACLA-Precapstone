import '../../styles/newRequest.css';
import '../../styles/userAdmin.css';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '../../utils/supabase';
import { roleLabels, type UserRole } from '../../utils/userDetails';

type Account = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  role: UserRole | null;
  managerId: string | null;
};

type Mode = 'create' | 'details' | 'sign-in';

function accountName(account: Account) {
  return [account.firstName, account.lastName].filter(Boolean).join(' ');
}

function accountRoleLabel(account: Account) {
  return account.role ? roleLabels[account.role] : 'No role';
}

async function accountAction<T>(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke<T>('admin-accounts', {
    body,
  });
  if (error instanceof FunctionsHttpError) {
    const response = error.context as Response;
    const result = await response.json().catch(() => null);
    if (response.status === 404 && result?.code === 'NOT_FOUND') {
      throw new Error('The account management service has not been deployed.');
    }
    if (typeof result?.message === 'string') throw new Error(result.message);
  }
  if (error || !data)
    throw new Error('Could not reach the account management service.');
  return data;
}

export function userRolesView(root: HTMLElement) {
  const editorPlaceholder =
    '<p class="split-placeholder">Select an account to edit, or create a new one.</p>';
  root.innerHTML = /*html*/ `
    <section class="user-admin split-page" aria-labelledby="user-admin-title">
      <header class="user-admin-header">
        <h1 id="user-admin-title">Administration</h1>
        <button class="btn-dark" id="new-account" type="button" disabled>Create account</button>
      </header>
      <p class="user-admin-feedback" id="account-feedback" role="status"></p>
      <div class="split-layout">
        <section class="split-panel" aria-label="Accounts">
          <label class="user-admin-search">
            Search accounts
            <input class="input-box" id="account-search" type="search" placeholder="Name, email, or role" disabled>
          </label>
          <p class="user-admin-list-status" id="account-list-status" role="status">Loading accounts…</p>
          <button class="btn-dark" id="retry-accounts" type="button" hidden>Retry</button>
          <ul class="user-admin-list" id="account-list"></ul>
        </section>
        <section class="split-panel" id="account-editor" aria-label="Account editor">${editorPlaceholder}</section>
      </div>
    </section>
  `;

  const newButton = root.querySelector<HTMLButtonElement>('#new-account')!;
  const search = root.querySelector<HTMLInputElement>('#account-search')!;
  const retry = root.querySelector<HTMLButtonElement>('#retry-accounts')!;
  const list = root.querySelector<HTMLUListElement>('#account-list')!;
  const status = root.querySelector<HTMLParagraphElement>(
    '#account-list-status',
  )!;
  const feedback =
    root.querySelector<HTMLParagraphElement>('#account-feedback')!;
  const editor = root.querySelector<HTMLElement>('#account-editor')!;
  let accounts: Account[] = [];
  let selectedId: string | undefined;

  function renderList() {
    const term = search.value.trim().toLowerCase();
    const matches = accounts.filter((account) =>
      [accountName(account), account.email, accountRoleLabel(account)]
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
    status.textContent = matches.length
      ? ''
      : term
        ? 'No matching accounts.'
        : 'No accounts yet.';
    list.replaceChildren(
      ...matches.map((account) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'user-admin-account';
        button.setAttribute('aria-pressed', String(account.id === selectedId));

        const identity = document.createElement('span');
        identity.className = 'user-admin-identity';
        const name = document.createElement('strong');
        const email = document.createElement('small');
        name.textContent =
          accountName(account) || account.email || 'Unnamed account';
        email.textContent =
          account.email && account.email !== name.textContent
            ? account.email
            : '';
        email.hidden = !email.textContent;
        identity.append(name, email);

        const role = document.createElement('span');
        role.className = 'user-admin-role';
        role.textContent = accountRoleLabel(account);
        button.append(identity, role);
        button.addEventListener('click', () => {
          feedback.textContent = '';
          renderEditor('details', account);
        });
        item.append(button);
        return item;
      }),
    );
  }

  async function loadAccounts() {
    newButton.disabled = true;
    search.disabled = true;
    retry.hidden = true;
    status.textContent = 'Loading accounts…';
    list.replaceChildren();
    try {
      const result = await accountAction<{ accounts: Account[] }>({
        action: 'list',
      });
      accounts = result.accounts;
      newButton.disabled = false;
      search.disabled = false;
      renderList();
      return true;
    } catch (error) {
      status.textContent =
        error instanceof Error ? error.message : 'Could not load accounts.';
      retry.hidden = false;
      return false;
    }
  }

  function renderEditor(mode: Mode, account?: Account) {
    const profileFields = mode !== 'sign-in';
    const signInFields = mode !== 'details';
    selectedId = account?.id;
    renderList();
    editor.innerHTML = /*html*/ `
      <header class="user-admin-header">
        <h2 tabindex="-1">${mode === 'create' ? 'Create account' : mode === 'details' ? 'Edit account' : 'Edit sign-in'}</h2>
        ${mode === 'create' ? '' : `<button class="user-admin-secondary" id="account-edit-mode" type="button">${mode === 'details' ? 'Edit sign-in' : 'Edit account'}</button>`}
      </header>
      <form class="request-form">
        <fieldset class="user-admin-fields">
          ${
            profileFields
              ? `
            <div class="user-admin-names">
              <label>First name<input class="input-box" name="firstName" autocomplete="off" maxlength="320"></label>
              <label>Last name<input class="input-box" name="lastName" autocomplete="off" maxlength="320"></label>
            </div>
            <label>Role<select class="input-box" name="role" required></select></label>
            <label id="account-manager-field">Manager<select class="input-box" name="managerId"></select></label>
          `
              : ''
          }
          ${
            signInFields
              ? `
            <label>Email<input class="input-box" name="email" type="email" autocomplete="off" maxlength="320" required></label>
            <label>${mode === 'create' ? 'Password' : 'New password (optional)'}<input class="input-box" name="password" type="password" autocomplete="new-password" ${mode === 'create' ? 'required' : ''}></label>
          `
              : ''
          }
          <div class="user-admin-actions">
            <button class="user-admin-secondary" id="cancel-account" type="button">Cancel</button>
            <button class="btn-dark" id="save-account" type="submit">${mode === 'create' ? 'Create account' : 'Save changes'}</button>
          </div>
        </fieldset>
        <p class="user-admin-error" id="account-error" role="alert"></p>
      </form>
    `;
    const form = editor.querySelector('form')!;
    const fieldset = form.querySelector('fieldset')!;
    const save = editor.querySelector<HTMLButtonElement>('#save-account')!;
    const switchMode =
      editor.querySelector<HTMLButtonElement>('#account-edit-mode');
    const errorOutput =
      editor.querySelector<HTMLParagraphElement>('#account-error')!;

    if (profileFields) {
      const firstName =
        form.querySelector<HTMLInputElement>('[name="firstName"]')!;
      const lastName =
        form.querySelector<HTMLInputElement>('[name="lastName"]')!;
      const role = form.querySelector<HTMLSelectElement>('[name="role"]')!;
      const manager =
        form.querySelector<HTMLSelectElement>('[name="managerId"]')!;
      const managerField = form.querySelector<HTMLElement>(
        '#account-manager-field',
      )!;
      firstName.value = account?.firstName ?? '';
      lastName.value = account?.lastName ?? '';
      role.add(new Option('Select a role', ''));
      for (const [value, label] of Object.entries(roleLabels)) {
        role.add(new Option(label, value));
      }
      role.value = account?.role ?? (mode === 'create' ? 'employee' : '');

      manager.add(
        new Option(mode === 'create' ? 'Select a manager' : 'Unassigned', ''),
      );
      for (const candidate of accounts.filter(
        (user) => user.role === 'manager' && user.id !== account?.id,
      )) {
        manager.add(
          new Option(
            accountName(candidate) || candidate.email || 'Unnamed manager',
            candidate.id,
          ),
        );
      }
      manager.value = account?.managerId ?? '';
      const showManager = () => {
        managerField.hidden = role.value !== 'employee';
        manager.disabled = managerField.hidden;
        manager.required = mode === 'create' && role.value === 'employee';
      };
      role.addEventListener('change', showManager);
      showManager();
    }
    if (signInFields)
      form.querySelector<HTMLInputElement>('[name="email"]')!.value =
        account?.email ?? '';

    editor.querySelector<HTMLElement>('h2')!.focus();
    switchMode?.addEventListener('click', () =>
      renderEditor(mode === 'details' ? 'sign-in' : 'details', account),
    );
    editor.querySelector('#cancel-account')!.addEventListener('click', () => {
      selectedId = undefined;
      editor.innerHTML = editorPlaceholder;
      renderList();
      newButton.focus();
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (fieldset.disabled) return;
      const fields = Object.fromEntries(new FormData(form));
      const label = save.textContent;
      fieldset.disabled = true;
      save.textContent = 'Saving…';
      newButton.disabled = true;
      list.inert = true;
      if (switchMode) switchMode.disabled = true;
      feedback.textContent = '';
      errorOutput.textContent = '';

      try {
        const result = await accountAction<{ id?: string }>({
          ...fields,
          action: mode,
          id: account?.id,
        });
        feedback.textContent =
          mode === 'create' ? 'Account created.' : 'Account updated.';
        editor.innerHTML = editorPlaceholder;
        selectedId = result.id ?? account?.id;
        if (await loadAccounts()) {
          const saved = accounts.find(
            (candidate) => candidate.id === selectedId,
          );
          if (saved) renderEditor(mode === 'create' ? 'details' : mode, saved);
        }
      } catch (error) {
        errorOutput.textContent =
          error instanceof Error
            ? error.message
            : 'Could not save the account.';
        newButton.disabled = false;
      } finally {
        fieldset.disabled = false;
        save.textContent = label;
        list.inert = false;
        if (switchMode) switchMode.disabled = false;
      }
    });
  }

  newButton.addEventListener('click', () => {
    feedback.textContent = '';
    renderEditor('create');
  });
  search.addEventListener('input', renderList);
  retry.addEventListener('click', () => void loadAccounts());
  void loadAccounts();
}
