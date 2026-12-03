import '../../styles/reports.css';
import '../../styles/tags.css';
import { supabase } from '../../utils/supabase';
import { loadTags } from '../../utils/tags';

const tagForm = /*html*/ `
  <form class="tags-create">
    <label for="new-tag">Tag name</label>
    <div class="tags-form-controls">
      <input class="input-box" id="new-tag" required>
      <button class="btn-dark" type="submit">Create tag</button>
    </div>
  </form>
`;

function tagWriteError(error: unknown) {
  return typeof error === 'object' &&
    error &&
    'code' in error &&
    error.code === '23505'
    ? 'A tag with that name already exists.'
    : 'Could not save the tag change.';
}

function createTag(tag: string) {
  return supabase.from('tags').insert({ tag_name: tag });
}

export function setupNewTagDialog(
  root: HTMLDialogElement,
  opener: HTMLButtonElement,
  onCreated: (tag: string) => void,
) {
  root.innerHTML = /*html*/ `
    <h2 id="new-tag-dialog-title">New Tag</h2>
    ${tagForm}
    <p class="tag-status" role="status"></p>
    <footer><button class="tag-secondary" type="button">Cancel</button></footer>
  `;

  const form = root.querySelector<HTMLFormElement>('form')!;
  const name = form.querySelector<HTMLInputElement>('#new-tag')!;
  const button = form.querySelector<HTMLButtonElement>('button')!;
  const cancel = root.querySelector<HTMLButtonElement>('footer button')!;
  const status = root.querySelector<HTMLElement>('[role="status"]')!;

  opener.addEventListener('click', () => {
    form.reset();
    status.textContent = '';
    root.showModal();
    name.focus();
  });
  cancel.addEventListener('click', () => root.close());
  root.addEventListener('cancel', (event) => {
    if (button.disabled) event.preventDefault();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const tag = name.value.trim();
    if (button.disabled) return;
    if (!tag) {
      status.textContent = 'Enter a tag name.';
      return;
    }
    button.disabled = true;
    cancel.disabled = true;
    name.readOnly = true;
    status.textContent = 'Saving…';
    try {
      const { error } = await createTag(tag);
      if (error) throw error;
      root.close();
      onCreated(tag);
    } catch (error) {
      console.error('Could not create tag:', error);
      status.textContent = tagWriteError(error);
    } finally {
      button.disabled = false;
      cancel.disabled = false;
      name.readOnly = false;
      if (root.open) name.focus();
    }
  });
}

export function tagsView(root: HTMLElement) {
  root.innerHTML = /*html*/ `
    <section class="reports-page tags-page" aria-labelledby="tags-title">
      <header class="reports-header">
        <h1 class="reports-title" id="tags-title">Tags</h1>
        <button class="btn-dark" type="button" data-new-tag aria-expanded="false" aria-controls="tags-create-inline">New Tag</button>
      </header>
      <div class="reports-controls tags-controls">
        <div class="reports-field">
          <label for="tag-search">Search</label>
          <input class="reports-input" id="tag-search" type="search" placeholder="Tag name">
        </div>
      </div>
      <div id="tags-create-inline" hidden>${tagForm}</div>
      <p class="tag-status" role="status"></p>
      <button class="btn-dark" type="button" data-retry-tags hidden>Retry</button>
      <div class="reports-table-frame">
        <div class="reports-table-scroll">
          <table class="reports-table tags-table" aria-labelledby="tags-title">
            <thead class="reports-table-header">
              <tr>
                <th scope="col" class="reports-cell">Tag name</th>
                <th scope="col" class="reports-cell tags-actions-cell">Actions</th>
              </tr>
            </thead>
            <tbody class="tags-list"></tbody>
          </table>
        </div>
      </div>
    </section>
  `;

  const list = root.querySelector<HTMLTableSectionElement>('.tags-list')!;
  const status = root.querySelector<HTMLElement>('[role="status"]')!;
  const form = root.querySelector<HTMLFormElement>('form')!;
  const name = root.querySelector<HTMLInputElement>('#new-tag')!;
  const search = root.querySelector<HTMLInputElement>('#tag-search')!;
  const retry = root.querySelector<HTMLButtonElement>('[data-retry-tags]')!;
  const newTag = root.querySelector<HTMLButtonElement>('[data-new-tag]')!;
  const createRegion = root.querySelector<HTMLElement>('#tags-create-inline')!;
  let tags: string[] = [];
  let editingTag: string | undefined;
  let busy = false;

  function showCreate(show: boolean) {
    createRegion.hidden = !show;
    newTag.setAttribute('aria-expanded', String(show));
    newTag.textContent = show ? 'Cancel' : 'New Tag';
    (show ? name : newTag).focus();
  }

  function focusRename(tag: string) {
    list
      .querySelector<HTMLButtonElement>(`[data-rename="${CSS.escape(tag)}"]`)
      ?.focus();
  }

  function renderList() {
    const term = search.value.trim().toLowerCase();
    const matches = tags.filter((tag) => tag.toLowerCase().includes(term));
    list.replaceChildren(
      ...matches.map((tag) => {
        const item = document.createElement('tr');
        item.className = 'reports-row';
        if (editingTag === tag) {
          const editor = document.createElement('form');
          editor.className = 'tags-form-controls tags-inline-editor';
          editor.innerHTML = /*html*/ `
            <input class="input-box" required>
            <button class="btn-dark" type="submit" disabled>Save</button>
            <button class="tags-row-action" type="button">Cancel</button>
          `;
          const input = editor.querySelector('input')!;
          input.value = tag;
          input.setAttribute('aria-label', `Name of tag ${tag}`);
          const save =
            editor.querySelector<HTMLButtonElement>('[type="submit"]')!;
          input.addEventListener('input', () => {
            save.disabled = !input.value.trim() || input.value.trim() === tag;
          });
          editor
            .querySelector('[type="button"]')!
            .addEventListener('click', () => {
              editingTag = undefined;
              renderList();
              focusRename(tag);
            });
          editor.addEventListener('submit', async (event) => {
            event.preventDefault();
            const nextName = input.value.trim();
            if (!nextName || nextName === tag) return;
            const saved = await saveTag(
              nextName,
              `Renamed “${tag}” to “${nextName}”.`,
              () =>
                supabase
                  .from('tags')
                  .update({ tag_name: nextName })
                  .eq('tag_name', tag)
                  .select('tag_name')
                  .single(),
            );
            if (saved) focusRename(nextName);
            else input.focus();
          });
          const cell = item.insertCell();
          cell.className = 'reports-cell';
          cell.colSpan = 2;
          cell.append(editor);
          return item;
        }

        item.innerHTML = /*html*/ `
          <td class="reports-cell tags-row-name"></td>
          <td class="reports-cell tags-actions-cell">
            <div class="tags-row-actions">
              <button class="tags-row-action" type="button" data-rename>Rename</button>
              <button class="tags-row-action" type="button" data-delete>Delete</button>
            </div>
          </td>
        `;
        item.cells[0].textContent = tag;
        const rename = item.querySelector<HTMLButtonElement>('[data-rename]')!;
        rename.dataset.rename = tag;
        rename.setAttribute('aria-label', `Rename tag ${tag}`);
        rename.addEventListener('click', () => {
          editingTag = tag;
          renderList();
          const input = list.querySelector<HTMLInputElement>(
            '.tags-inline-editor input',
          )!;
          input.focus();
          input.select();
        });
        const remove = item.querySelector<HTMLButtonElement>('[data-delete]')!;
        remove.setAttribute('aria-label', `Delete tag ${tag}`);
        remove.addEventListener('click', async () => {
          if (
            !window.confirm(
              `Delete “${tag}” from the shared catalog and remove it from reports and files?`,
            )
          )
            return;
          const saved = await saveTag(undefined, `Deleted “${tag}”.`, () =>
            supabase
              .from('tags')
              .delete()
              .eq('tag_name', tag)
              .select('tag_name')
              .single(),
          );
          if (saved) search.focus();
          else remove.focus();
        });
        return item;
      }),
    );
  }

  async function populate() {
    status.textContent = 'Loading tags…';
    retry.hidden = true;
    try {
      tags = await loadTags();
      renderList();
      status.textContent = tags.length
        ? ''
        : 'No shared tags have been created.';
      return true;
    } catch (error) {
      console.error('Could not load tags:', error);
      status.textContent = 'Could not load shared tags.';
      retry.hidden = false;
      return false;
    }
  }

  async function saveTag(
    nextName: string | undefined,
    message: string,
    write: () => PromiseLike<{ error: { code: string } | null }>,
  ) {
    if (busy) return false;
    busy = true;
    form.inert = true;
    list.inert = true;
    search.disabled = true;
    newTag.disabled = true;
    status.textContent = 'Saving…';
    try {
      const { error } = await write();
      if (error) throw error;
      editingTag = undefined;
      if (nextName) search.value = '';
      if (await populate()) status.textContent = message;
      return true;
    } catch (error) {
      console.error('Could not save tag:', error);
      status.textContent = tagWriteError(error);
      return false;
    } finally {
      busy = false;
      form.inert = false;
      list.inert = false;
      search.disabled = false;
      newTag.disabled = false;
    }
  }

  search.addEventListener('input', () => {
    renderList();
    status.textContent = list.childElementCount ? '' : 'No matching tags.';
  });
  retry.addEventListener('click', () => void populate());
  newTag.addEventListener('click', () =>
    showCreate(createRegion.hasAttribute('hidden')),
  );
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') showCreate(false);
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const tag = name.value.trim();
    if (!tag) {
      status.textContent = 'Enter a tag name.';
      return;
    }
    const saved = await saveTag(tag, `Created “${tag}”.`, () => createTag(tag));
    if (saved) {
      name.value = '';
      showCreate(false);
    } else {
      name.focus();
    }
  });
  void populate();
}
