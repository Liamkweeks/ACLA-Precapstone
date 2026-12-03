import { navigate } from '../router';
import ReportBar, { formatReportDate } from '../components/ReportBar';
import type { ReportRow, ReportStatus } from '../components/ReportBar';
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
  created_at: string;
  assignee: PersonName | null;
  request_tags: { tag_name: string }[];
  request_submission: {
    submission_review: {
      review_status: ReportStatus;
      reviewer: PersonName | null;
    }[];
  }[];
}

type ListedReport = ReportRow & { id?: string; tags?: Set<string> };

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
  const isManager = currentUser?.role === 'manager';
  const employeeId =
    currentUser?.role === 'employee' ? currentUser.id : undefined;
  const loadsLiveReports = isManager || employeeId !== undefined;
  let reports: ListedReport[] = loadsLiveReports ? [] : sampleReports;
  let loadMessage = loadsLiveReports ? 'Loading reports…' : '';
  root.innerHTML = /*html*/ `
    <section class="reports-page" aria-labelledby="reports-title">
      <header class="reports-header">
        <h1 class="reports-title" id="reports-title">Reports</h1>
        ${
          isManager
            ? `<div class="reports-actions">
                 <button id="create-report-tag" class="tag-secondary" type="button" aria-haspopup="dialog">New Tag</button>
                 <button id="submit-request" class="btn-dark" type="button">Submit Request</button>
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
      ${isManager ? '<p id="report-tag-feedback" class="tag-status" role="status"></p>' : ''}
      <div class="reports-table-frame">
        <div class="reports-table-scroll">
          <table class="reports-table" aria-labelledby="reports-title">
            <thead class="reports-table-header">
              <tr>
                <th scope="col" class="reports-cell reports-name-column">Report name</th>
                ${loadsLiveReports ? '<th scope="col" class="reports-cell">Tags</th>' : ''}
                <th scope="col" class="reports-cell">Assigned to</th>
                <th scope="col" class="reports-cell">Submitted by</th>
                <th scope="col" class="reports-cell">Reviewed by</th>
                <th scope="col" class="reports-cell reports-date-column">Requested on</th>
                <th scope="col" class="reports-cell reports-status-column">Status</th>
              </tr>
            </thead>
            <tbody id="report-list"></tbody>
          </table>
        </div>
      </div>
      ${isManager ? '<dialog id="new-tag-dialog" class="report-tag-dialog" aria-labelledby="new-tag-dialog-title"></dialog>' : ''}
      <dialog id="report-tag-editor" class="report-tag-dialog" aria-labelledby="report-tag-title">
        <h2 id="report-tag-title"></h2>
        <div id="report-tag-picker"></div>
        <footer><button class="tag-secondary" type="button">Done</button></footer>
      </dialog>
    </section>
  `;

  const list = root.querySelector<HTMLTableSectionElement>('#report-list')!;
  const search = root.querySelector<HTMLInputElement>('#report-search')!;
  const sort = root.querySelector<HTMLSelectElement>('#report-sort')!;
  const dialog = root.querySelector<HTMLDialogElement>('#report-tag-editor')!;
  const done = dialog.querySelector<HTMLButtonElement>('footer button')!;
  let editedReportId: string | undefined;
  let selectedTag: string | undefined;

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
      const cell = row.insertCell();
      cell.colSpan = loadsLiveReports ? 7 : 6;
      cell.className = 'reports-cell reports-empty';
      cell.textContent =
        loadMessage ||
        (term ? 'No reports match your search.' : 'No reports yet.');
      return;
    }

    for (const { report, sortedTags } of rows) {
      const row = ReportBar(report);
      if (report.id && report.tags) {
        const { id, tags } = report;
        const cell = row.insertCell(1);
        cell.className = 'reports-cell';
        const summary = document.createElement('span');
        summary.className = 'report-tags-summary';
        summary.textContent = sortedTags.join(', ') || '—';

        const edit = document.createElement('button');
        edit.className = 'tag-secondary';
        edit.type = 'button';
        edit.textContent = 'Edit tags';
        edit.setAttribute('aria-label', `Edit tags for ${report.title}`);
        edit.dataset.reportTags = id;
        edit.addEventListener('click', () => openTags(id, report.title, tags));
        cell.append(summary, edit);
      }
      list.append(row);
    }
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
    if (isManager) {
      const feedback = root.querySelector('#report-tag-feedback')!;
      setupNewTagDialog(
        root.querySelector<HTMLDialogElement>('#new-tag-dialog')!,
        root.querySelector<HTMLButtonElement>('#create-report-tag')!,
        (tag) => {
          addTagSuggestion(tag);
          feedback.textContent = `Created “${tag}”.`;
        },
      );
    }
  } else {
    search.addEventListener('input', renderList);
  }
  sort.addEventListener('change', renderList);
  root
    .querySelector('#submit-request')
    ?.addEventListener('click', () => navigate('new_request'));

  renderList();

  if (loadsLiveReports) {
    try {
      reports = await loadReports(employeeId);
      loadMessage = '';
    } catch (error) {
      console.error('Failed to load reports:', error);
      loadMessage = 'Unable to load reports.';
    }
    renderList();
  }
}

async function loadReports(employeeId?: string): Promise<ListedReport[]> {
  const query = supabase
    .from('request')
    .select<string, ReportRequest>(`
      request_id,
      report_title,
      created_at,
      request_tags(tag_name),
      assignee:profiles!request_assigned_to_fkey(first_name, last_name),
      request_submission(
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
  const { data, error } = await (employeeId
    ? query.eq('assigned_to', employeeId)
    : query);
  if (error) throw error;

  return data.map((request) => {
    const submission = request.request_submission[0];
    const review = submission?.submission_review[0];
    const reviewStatus = submission
      ? (review?.review_status ?? 'Pending')
      : 'Sent';
    const assignee = fullName(request.assignee);

    return {
      id: request.request_id,
      tags: new Set(request.request_tags.map(({ tag_name }) => tag_name)),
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

function fullName(person: PersonName | null): string {
  return [person?.first_name, person?.last_name].filter(Boolean).join(' ');
}
