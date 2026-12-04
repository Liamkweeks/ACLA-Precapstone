import { navigate } from '../router';
import ReportBar, { formatReportDate } from '../components/ReportBar';
import type { ReportRow, ReportStatus } from '../components/ReportBar';
import { requestUpdateEvent, submissionUpdateEvent } from '../../utils/requestUpdates';
import { currentUser } from '../../utils/userDetails';
import { supabase } from '../../utils/supabase';
import { tagPicker } from '../components/TagPicker';
import { tagAutocomplete } from '../components/TagAutocomplete';
import { setupNewTagDialog } from './tags';
import '../../styles/reports.css';

interface PersonName {
  first_name: string | null;
  last_name: string | null;
}

interface ReportRequest {
  request_id: string;
  report_title: string | null;
  created_by: string | null;
  created_at: string;
  assignee: PersonName | null;
  request_tags?: { tag_name: string }[];
  tags?: string | null;
  request_submission: {
    request_submission_id: string;
    submission_review: {
      review_status: ReportStatus;
      reviewer: PersonName | null;
    }[];
  }[];
}

type ListedReport = ReportRow & {
  id?: string;
  tags?: Set<string>;
  canEditTags?: boolean;
  target?: { route: 'requests' | 'approvals'; id: string };
};

const tagOrder = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});
const longReportDate = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'long',
  timeZone: 'UTC',
});
const numericReportDate = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' });
const paddedReportDate = new Intl.DateTimeFormat('en-US', {
  month: '2-digit',
  day: '2-digit',
  year: 'numeric',
  timeZone: 'UTC',
});

const employeeStatuses = {
  Sent: 'Pending submission',
  Pending: 'Submitted',
  Approved: 'Submitted',
  Rejected: 'Rejected',
} as const;

// The auditor reports view still uses sample data.
const sampleReports: ReportRow[] = [
  {
    title: 'An Example Report',
    status: 'Approved',
    date: new Date('2026-11-30'),
    assignee: 'Ryland Grace',
    submitter: 'Ryland Grace',
    reviewer: 'Eva Stratt',
  },
  {
    title: 'A Second Report',
    status: 'Pending',
    date: new Date('2026-11-29'),
    assignee: 'Prue McKeel',
    submitter: 'Prue McKeel',
    reviewer: '',
  },
  {
    title: 'A Third Report',
    status: 'Rejected',
    date: new Date('2026-12-02'),
    assignee: 'Roman Carax',
    submitter: 'Roman Carax',
    reviewer: 'Talia Yang',
  },
];

export async function reportsView(root: HTMLElement) {
  const managerId = currentUser?.role === 'manager' ? currentUser.id : undefined;
  const isManager = managerId !== undefined;
  const employeeId =
    currentUser?.role === 'employee' ? currentUser.id : undefined;
  const loadsLiveReports = isManager || employeeId !== undefined;
  let reports: ListedReport[] = loadsLiveReports ? [] : sampleReports;
  let loadMessage = loadsLiveReports ? 'Loading reports…' : '';
  root.innerHTML = /*html*/ `
    <section class="reports-page reports-list-page" aria-labelledby="reports-title">
      <header class="reports-header">
        <h1 class="reports-title" id="reports-title">Reports</h1>
        ${
          loadsLiveReports
            ? `<div class="reports-actions">
                 <button id="create-report-tag" class="tag-secondary" type="button" aria-haspopup="dialog">New Tag</button>
                 ${isManager ? '<button id="submit-request" class="btn-dark" type="button">Submit Request</button>' : ''}
               </div>`
            : ''
        }
      </header>
      <div class="reports-controls">
        <div class="reports-field reports-search-field">
          <label for="report-search">Search</label>
          <input type="search" class="reports-input" id="report-search" placeholder="${loadsLiveReports ? 'Title, date, or tag' : 'Title or date'}"
            ${loadsLiveReports ? 'role="combobox" aria-autocomplete="list" aria-controls="report-tag-suggestions" aria-expanded="false" autocomplete="off"' : ''}>
          ${
            loadsLiveReports
              ? `
            <ul id="report-tag-suggestions" class="report-tag-suggestions" role="listbox" aria-label="Matching tags" hidden></ul>
            <button class="tag-secondary report-tag-clear" type="button" hidden>Clear tag filter</button>
          `
              : ''
          }
        </div>
        <div class="reports-field">
          <label for="report-sort">Sort by</label>
          <select class="reports-input" id="report-sort">
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
            <option value="status">Status</option>
            <option value="assignee">Assigned employee</option>
            <option value="submitter">Submitter</option>
            <option value="reviewer">Reviewer</option>
            ${loadsLiveReports ? '<option value="tags">Tags (A–Z)</option>' : ''}
          </select>
        </div>
      </div>
      ${loadsLiveReports ? '<p id="report-tag-feedback" class="tag-status" role="status"></p>' : ''}
      <div class="reports-table-frame">
        <div class="reports-table-scroll">
          <table class="reports-table" role="table" aria-labelledby="reports-title">
            <thead class="reports-table-header" role="rowgroup">
              <tr role="row">
                <th scope="col" class="reports-cell reports-name-column">Report name</th>
                ${loadsLiveReports ? '<th scope="col" class="reports-cell">Tags</th>' : ''}
                <th scope="col" class="reports-cell">Assigned to</th>
                <th scope="col" class="reports-cell">Submitted by</th>
                <th scope="col" class="reports-cell">Reviewed by</th>
                <th scope="col" class="reports-cell reports-date-column">Requested on</th>
                <th scope="col" class="reports-cell reports-status-column">Status</th>
              </tr>
            </thead>
            <tbody id="report-list" role="rowgroup"></tbody>
          </table>
        </div>
      </div>
      ${loadsLiveReports ? '<dialog id="new-tag-dialog" class="report-tag-dialog" aria-labelledby="new-tag-dialog-title"></dialog>' : ''}
      <dialog id="report-tag-editor" class="report-tag-dialog" aria-labelledby="report-tag-title">
        <h2 id="report-tag-title"></h2>
        <div id="report-tag-picker"></div>
        <footer><button class="tag-secondary" type="button">Done</button></footer>
      </dialog>
    </section>
  `;

  const list = root.querySelector<HTMLTableSectionElement>('#report-list')!;
  const columnLabels = Array.from(
    root.querySelectorAll<HTMLTableCellElement>('.reports-table-header th'),
    (heading) => heading.textContent,
  );
  const search = root.querySelector<HTMLInputElement>('#report-search')!;
  const sort = root.querySelector<HTMLSelectElement>('#report-sort')!;
  const dialog = root.querySelector<HTMLDialogElement>('#report-tag-editor')!;
  const done = dialog.querySelector<HTMLButtonElement>('footer button')!;
  const expandedTagRows = new Set<string>();
  let editedReportId: string | undefined;
  let selectedTag: string | undefined;
  let reportLoadVersion = 0;
  let refreshOnClose = false;

  function updateTagOverflow() {
    for (const more of list.querySelectorAll<HTMLButtonElement>('.report-tags-more')) {
      const preview = more.parentElement!.querySelector<HTMLElement>('.report-tags-preview')!;
      const expanded = more.getAttribute('aria-expanded') === 'true';
      const collapsedHeight = expanded
        ? 2 * parseFloat(getComputedStyle(preview).lineHeight)
        : preview.clientHeight;
      more.hidden = preview.scrollHeight <= Math.ceil(collapsedHeight);
    }
  }

  function renderList() {
    const term = search.value.trim().toLowerCase();
    const matchingReports = reports.filter(({ title, date, tags }) => {
      if (selectedTag !== undefined) return tags?.has(selectedTag);
      return (
        title.toLowerCase().includes(term) ||
        date.toISOString().includes(term) ||
        formatReportDate(date).toLowerCase().includes(term) ||
        longReportDate.format(date).toLowerCase().includes(term) ||
        numericReportDate.format(date).includes(term) ||
        paddedReportDate.format(date).includes(term) ||
        [...(tags ?? [])].some((tag) => tag.toLowerCase().includes(term))
      );
    });
    const rows = matchingReports.map((report) => ({
      report,
      sortedTags: [...(report.tags ?? [])].sort(tagOrder.compare),
    }));

    rows.sort(
      ({ report: a, sortedTags: aTags }, { report: b, sortedTags: bTags }) => {
        switch (sort.value) {
          case 'oldest':
            return a.date.getTime() - b.date.getTime();
          case 'status':
            return a.status.localeCompare(b.status);
          case 'assignee':
            return a.assignee.localeCompare(b.assignee);
          case 'submitter':
            return a.submitter.localeCompare(b.submitter);
          case 'reviewer':
            return a.reviewer.localeCompare(b.reviewer);
          case 'tags': {
            const [firstA] = aTags;
            const [firstB] = bTags;
            if (!firstA || !firstB) {
              return (
                Number(!firstA) - Number(!firstB) ||
                b.date.getTime() - a.date.getTime()
              );
            }
            return (
              tagOrder.compare(firstA, firstB) ||
              b.date.getTime() - a.date.getTime()
            );
          }
          default:
            return b.date.getTime() - a.date.getTime();
        }
      },
    );

    list.replaceChildren();
    if (loadMessage || matchingReports.length === 0) {
      const row = list.insertRow();
      row.className = 'reports-row';
      row.setAttribute('role', 'row');
      const cell = row.insertCell();
      cell.colSpan = loadsLiveReports ? 7 : 6;
      cell.className = 'reports-cell reports-empty';
      cell.setAttribute('role', 'cell');
      cell.textContent =
        loadMessage ||
        (term ? 'No reports match your search.' : 'No reports yet.');
      return;
    }

    for (const { report, sortedTags } of rows) {
      const row = ReportBar(report);
      row.setAttribute('role', 'row');
      const target = report.target;
      if (target) {
        row.classList.add('reports-row-navigable');
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'reports-open-report';
        open.textContent = report.title;
        row.cells[0].replaceChildren(open);
        row.addEventListener('click', (event) => {
          if (event.target instanceof Element && event.target.closest('.report-tags-cell')) return;
          navigate(target.route, target.id);
        });
      }
      if (report.id && report.tags) {
        const { id, tags } = report;
        const cell = row.insertCell(1);
        cell.className = 'reports-cell';
        const tagText = sortedTags.join(', ');

        if (report.canEditTags) {
          cell.classList.add('report-tags-cell');
          const edit = document.createElement('button');
          const action = tagText ? 'Edit tags' : 'Add tags';
          edit.className = 'report-tags-trigger';
          edit.classList.toggle('has-tags', Boolean(tagText));
          edit.type = 'button';
          const preview = document.createElement('span');
          preview.className = 'report-tags-preview';
          preview.id = `report-tags-preview-${id}`;
          preview.textContent = tagText || '—';
          edit.append(preview);
          edit.setAttribute('aria-label', `${action} for ${report.title}`);
          if (tagText) edit.setAttribute('aria-description', `Current tags: ${tagText}`);
          edit.setAttribute('aria-haspopup', 'dialog');
          edit.dataset.reportTags = id;
          cell.addEventListener('click', () => openTags(id, report.title, tags));
          cell.append(edit);
          if (tagText) {
            const more = document.createElement('button');
            more.className = 'report-tags-more';
            more.type = 'button';
            more.setAttribute('aria-controls', preview.id);

            function renderExpansion() {
              const expanded = expandedTagRows.has(id);
              const label = expanded ? 'Less' : 'More';
              preview.classList.toggle('is-expanded', expanded);
              more.setAttribute('aria-expanded', String(expanded));
              more.setAttribute('aria-label', `${label} tags for ${report.title}`);
              more.textContent = label;
            }

            renderExpansion();
            more.addEventListener('click', (event) => {
              event.stopPropagation();
              if (!expandedTagRows.delete(id)) expandedTagRows.add(id);
              renderExpansion();
              updateTagOverflow();
            });
            cell.append(more);
          }
        } else {
          cell.textContent = tagText || '—';
        }
      }
      for (const [index, cell] of Array.from(row.cells).entries()) {
        cell.setAttribute('role', 'cell');
        if (index === 0) continue;
        const label = document.createElement('span');
        label.className = 'reports-cell-label';
        label.setAttribute('aria-hidden', 'true');
        label.textContent = columnLabels[index];
        cell.prepend(label);
      }
      list.append(row);
    }
    updateTagOverflow();
  }

  function openTags(id: string, title: string, tags: Set<string>) {
    editedReportId = id;
    dialog.querySelector('h2')!.textContent = `Tags for ${title}`;
    const container = dialog.querySelector<HTMLElement>('#report-tag-picker')!;
    tagPicker(container, tags, async (tag, apply) => {
      done.disabled = true;
      try {
        const table = supabase.from('request_tags');
        const { error } = await (apply
          ? table.upsert(
              { request_id: id, tag_name: tag },
              { ignoreDuplicates: true },
            )
          : table.delete().eq('request_id', id).eq('tag_name', tag));
        if (error) throw error;
      } finally {
        done.disabled = false;
      }
    });
    dialog.showModal();
  }

  done.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => {
    if (done.disabled) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    renderList();
    const edit = list.querySelector<HTMLButtonElement>(
      `[data-report-tags="${CSS.escape(editedReportId ?? '')}"]`,
    );
    (edit ?? search).focus();
    if (refreshOnClose) {
      refreshOnClose = false;
      void refreshReports();
    }
  });

  if (loadsLiveReports) {
    const addTagSuggestion = tagAutocomplete(
      search,
      root.querySelector<HTMLUListElement>('#report-tag-suggestions')!,
      root.querySelector<HTMLButtonElement>('.report-tag-clear')!,
      (tag) => {
        selectedTag = tag;
        renderList();
      },
    );
    const feedback = root.querySelector('#report-tag-feedback')!;
    setupNewTagDialog(
      root.querySelector<HTMLDialogElement>('#new-tag-dialog')!,
      root.querySelector<HTMLButtonElement>('#create-report-tag')!,
      (tag) => {
        addTagSuggestion(tag);
        feedback.textContent = `Created “${tag}”.`;
      },
    );
  } else {
    search.addEventListener('input', renderList);
  }
  sort.addEventListener('change', renderList);
  root
    .querySelector('#submit-request')
    ?.addEventListener('click', () => navigate('new_request'));

  renderList();

  if (loadsLiveReports) {
    const tagResizeObserver = new ResizeObserver(() => {
      if (root.isConnected) updateTagOverflow();
      else tagResizeObserver.disconnect();
    });
    tagResizeObserver.observe(list);
    root.addEventListener(isManager ? submissionUpdateEvent : requestUpdateEvent, () => {
      if (dialog.open) refreshOnClose = true;
      else void refreshReports();
    });
    await refreshReports();
  }

  async function refreshReports() {
    const version = ++reportLoadVersion;
    try {
      const loaded = await loadReports(employeeId, managerId);
      if (!root.isConnected || version !== reportLoadVersion) return;
      if (dialog.open) {
        refreshOnClose = true;
        return;
      }
      reports = loaded;
      loadMessage = '';
    } catch (error) {
      console.error('Failed to load reports:', error);
      if (!root.isConnected || version !== reportLoadVersion) return;
      if (reports.length === 0) loadMessage = 'Unable to load reports.';
    }
    renderList();
  }
}

async function loadReports(employeeId?: string, managerId?: string): Promise<ListedReport[]> {
  let { data, error } = await queryReports(employeeId, 'request_tags(tag_name)');
  if (error?.code === 'PGRST200' && error.message.includes('request_tags')) {
    ({ data, error } = await queryReports(employeeId, 'tags'));
  }
  if (error) throw error;
  if (!data) return [];

  return data.map((request): ListedReport => {
    const submission = request.request_submission[0];
    const review = submission?.submission_review[0];
    const reviewStatus = submission
      ? (review?.review_status ?? 'Pending')
      : 'Sent';
    const assignee = fullName(request.assignee);
    const legacyTag = request.tags?.trim();
    const tags = request.request_tags?.map(({ tag_name }) => tag_name) ??
      (legacyTag ? [legacyTag] : []);

    return {
      id: request.request_id,
      target: submission && managerId && managerId === request.created_by
        ? { route: 'approvals', id: submission.request_submission_id }
        : { route: 'requests', id: request.request_id },
      tags: new Set(tags),
      canEditTags: request.request_tags !== undefined,
      title: request.report_title || 'Untitled report',
      status: employeeId ? employeeStatuses[reviewStatus] : reviewStatus,
      date: new Date(request.created_at),
      assignee,
      submitter: submission ? assignee : '',
      reviewer:
        review && reviewStatus !== 'Pending' ? fullName(review.reviewer) : '',
    };
  });
}

function queryReports(
  employeeId: string | undefined,
  tagsColumn: 'request_tags(tag_name)' | 'tags',
) {
  const query = supabase
    .from('request')
    .select<string, ReportRequest>(`
      request_id,
      report_title,
      created_by,
      created_at,
      ${tagsColumn},
      assignee:profiles!request_assigned_to_fkey(first_name, last_name),
      request_submission(
        request_submission_id,
        submission_review(
          review_status,
          reviewer:profiles!submission_review_reviewer_id_fkey(first_name, last_name)
        )
      )
    `)
    .order('created_at', { ascending: false })
    .order('submitted_at', {
      referencedTable: 'request_submission',
      ascending: false,
      nullsFirst: false,
    })
    .order('request_submission_id', { referencedTable: 'request_submission' })
    .limit(1, { referencedTable: 'request_submission' })
    .order('reviewed_at', {
      referencedTable: 'request_submission.submission_review',
      ascending: false,
      nullsFirst: false,
    })
    .order('submission_review_id', {
      referencedTable: 'request_submission.submission_review',
    })
    .limit(1, { referencedTable: 'request_submission.submission_review' });
  return employeeId ? query.eq('assigned_to', employeeId) : query;
}

function fullName(person: PersonName | null): string {
  return [person?.first_name, person?.last_name].filter(Boolean).join(' ');
}
