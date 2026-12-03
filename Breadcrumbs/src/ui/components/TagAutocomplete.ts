import { loadTags } from '../../utils/tags';

export function tagAutocomplete(
  input: HTMLInputElement,
  list: HTMLUListElement,
  clear: HTMLButtonElement,
  onFilter: (tag?: string) => void,
) {
  const tags = new Set<string>();
  let matches: string[] = [];
  let active = -1;
  let selected: string | undefined;

  function setActive(index: number) {
    active = index;
    input.removeAttribute('aria-activedescendant');
    for (const [position, option] of Array.from(list.children).entries()) {
      const highlighted = position === index;
      option.setAttribute('aria-selected', String(highlighted));
      if (highlighted) {
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    setActive(-1);
  }

  function choose(tag: string) {
    selected = tag;
    input.value = tag;
    clear.hidden = false;
    input.focus();
    close();
    onFilter(tag);
  }

  function suggest() {
    const term = input.value.trim().toLowerCase();
    if (!term || selected) {
      close();
      return;
    }
    matches = [...tags]
      .filter((tag) => tag.toLowerCase().includes(term))
      .sort(
        (a, b) =>
          Number(b.toLowerCase() === term) - Number(a.toLowerCase() === term) ||
          Number(b.toLowerCase().startsWith(term)) -
            Number(a.toLowerCase().startsWith(term)),
      )
      .slice(0, 8);
    list.replaceChildren(
      ...matches.map((tag, index) => {
        const option = document.createElement('li');
        option.id = `${list.id}-${index}`;
        option.setAttribute('role', 'option');
        option.textContent = tag;
        option.addEventListener('pointerdown', (event) =>
          event.preventDefault(),
        );
        option.addEventListener('click', () => choose(tag));
        return option;
      }),
    );
    list.hidden = matches.length === 0;
    input.setAttribute('aria-expanded', String(!list.hidden));
    setActive(-1);
  }

  input.addEventListener('input', () => {
    selected = undefined;
    clear.hidden = true;
    suggest();
    onFilter();
  });
  input.addEventListener('focus', suggest);
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (list.hidden) suggest();
      if (list.hidden) return;
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const next =
        active < 0 && direction < 0 ? matches.length - 1 : active + direction;
      setActive(Math.max(0, Math.min(next, matches.length - 1)));
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter' && !list.hidden && active >= 0) {
      event.preventDefault();
      choose(matches[active]);
    }
  });
  clear.addEventListener('click', () => {
    input.value = '';
    selected = undefined;
    clear.hidden = true;
    input.focus();
    close();
    onFilter();
  });

  void loadTags()
    .then((catalog) => {
      for (const tag of catalog) tags.add(tag);
      if (document.activeElement === input) suggest();
    })
    .catch((error: unknown) =>
      console.error('Could not load tag suggestions:', error),
    );

  return (tag: string) => tags.add(tag);
}
