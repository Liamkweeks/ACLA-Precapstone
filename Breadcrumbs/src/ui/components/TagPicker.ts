import '../../styles/tags.css';
import { loadTags } from '../../utils/tags';

export function tagPicker(
  root: HTMLElement,
  selected: Set<string>,
  onChange?: (tag: string, apply: boolean) => Promise<void>,
) {
  root.innerHTML = /*html*/ `
    <div class="tag-picker">
      <div class="tag-picker-controls">
        <div class="tag-picker-field">
          <label for="${root.id}-search">Search tags</label>
          <input class="input-box" id="${root.id}-search" type="search" autocomplete="off" disabled>
        </div>
        <div class="tag-picker-field">
          <label for="${root.id}-choices">Available tags</label>
          <select class="input-box" id="${root.id}-choices" disabled></select>
        </div>
        <button class="btn-dark" type="button" data-add-tag disabled>Add tag</button>
      </div>
      <div class="tag-picker-selected" aria-label="Applied tags"></div>
      <p class="tag-status" role="status">Loading tags…</p>
      <button class="btn-dark" type="button" data-retry-tags hidden>Retry</button>
    </div>
  `;
  const search = root.querySelector<HTMLInputElement>('input')!;
  const choices = root.querySelector<HTMLSelectElement>('select')!;
  const add = root.querySelector<HTMLButtonElement>('[data-add-tag]')!;
  const retry = root.querySelector<HTMLButtonElement>('[data-retry-tags]')!;
  const applied = root.querySelector<HTMLElement>('.tag-picker-selected')!;
  const status = root.querySelector<HTMLElement>('[role="status"]')!;
  let tags: string[] | undefined;
  let busy = false;

  function renderChoices() {
    const term = search.value.trim().toLowerCase();
    const available = (tags ?? []).filter(
      (tag) =>
        tag.trim() && !selected.has(tag) && tag.toLowerCase().includes(term),
    );
    choices.replaceChildren(...available.map((tag) => new Option(tag, tag)));
    search.disabled = !tags || busy;
    choices.disabled = busy || available.length === 0;
    add.disabled = choices.disabled;
    if (tags && available.length === 0) {
      choices.add(new Option(term ? 'No matches' : 'No tags available'));
    }
  }

  function renderSelected() {
    applied.replaceChildren(
      ...[...selected]
        .sort((a, b) => a.localeCompare(b))
        .map((tag) => {
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'tag-chip';
          remove.textContent = `${tag} ×`;
          remove.setAttribute('aria-label', `Remove tag ${tag}`);
          remove.disabled = busy;
          remove.addEventListener('click', () => void changeTag(tag, false));
          return remove;
        }),
    );
  }

  async function changeTag(tag: string, apply: boolean) {
    if (busy) return;
    busy = true;
    status.textContent = '';
    renderChoices();
    renderSelected();
    try {
      await onChange?.(tag, apply);
      if (apply) selected.add(tag);
      else selected.delete(tag);
      if (onChange) status.textContent = apply ? 'Tag added.' : 'Tag removed.';
    } catch (error) {
      console.error('Could not update report tags:', error);
      status.textContent = 'Could not save the tag change.';
    } finally {
      busy = false;
      renderChoices();
      renderSelected();
      search.focus();
    }
  }

  async function populate() {
    retry.hidden = true;
    status.textContent = 'Loading tags…';
    try {
      tags = await loadTags();
      status.textContent = tags.length
        ? ''
        : 'No shared tags have been created.';
      renderChoices();
    } catch (error) {
      console.error('Could not load shared tags:', error);
      status.textContent = 'Could not load shared tags.';
      retry.hidden = false;
    }
  }

  search.addEventListener('input', renderChoices);
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (!add.disabled) add.click();
  });
  add.addEventListener('click', () => void changeTag(choices.value, true));
  retry.addEventListener('click', () => void populate());
  renderSelected();
  void populate();

  return {
    reset() {
      selected.clear();
      search.value = '';
      renderChoices();
      renderSelected();
    },
  };
}
