import { navigate } from '../router';
import ReportBar, { formatReportDate } from '../components/ReportBar';
import type { ReportRow, ReportStatus } from '../components/ReportBar';
import { currentUser } from '../../utils/userDetails';
import { supabase } from '../../utils/supabase';
import '../../styles/reports.css';

interface PersonName {
  first_name: string | null;
  last_name: string | null;
}

interface ReportRequest {
  report_title: string | null;
  created_at: string;
  assignee: PersonName | null;
  request_submission: {
    submission_review: {
      review_status: ReportStatus;
      reviewer: PersonName | null;
    }[];
  }[];
}

// Reports for other roles still use sample data.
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
  const managerId = currentUser?.role === 'manager' ? currentUser.id : null;
  let reports: ReportRow[] = managerId ? [] : sampleReports;
  let loadMessage = managerId ? 'Loading reports…' : '';
  root.innerHTML = /*html*/ `
    <section class="reports-page" aria-labelledby="reports-title">
      <header class="reports-header">
        <h1 class="reports-title" id="reports-title">Reports</h1>
        ${
          managerId
            ? '<button id="submit-request" class="btn-dark" type="button">Submit Request</button>'
            : ''
        }
      </header>
      <div class="reports-controls">
        <label class="reports-field" for="report-search">
          Search
          <input type="search" class="reports-input" id="report-search" placeholder="Title or date">
        </label>
        <label class="reports-field" for="report-sort">
          Sort by
          <select class="reports-input" id="report-sort">
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
            <option value="status">Status</option>
            <option value="assignee">Assigned employee</option>
            <option value="submitter">Submitter</option>
            <option value="reviewer">Reviewer</option>
          </select>
        </label>
      </div>
      <div class="reports-table-frame">
        <div class="reports-table-scroll">
          <table class="reports-table" aria-labelledby="reports-title">
            <thead class="reports-table-header">
              <tr>
                <th scope="col" class="reports-cell reports-name-column">Report name</th>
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
    </section>
  `;

  const list = root.querySelector<HTMLTableSectionElement>('#report-list')!;
  const search = root.querySelector<HTMLInputElement>('#report-search')!;
  const sort = root.querySelector<HTMLSelectElement>('#report-sort')!;

  function renderList() {
    const term = search.value.trim().toLowerCase();
    const matchingReports = reports.filter(({ title, date }) => {
      return (
        title.toLowerCase().includes(term) ||
        date.toISOString().includes(term) ||
        formatReportDate(date).toLowerCase().includes(term)
      );
    });

    matchingReports.sort((a, b) => {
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
        default:
          return b.date.getTime() - a.date.getTime();
      }
    });

    list.replaceChildren();
    if (loadMessage || matchingReports.length === 0) {
      const row = list.insertRow();
      row.className = 'reports-row';
      const cell = row.insertCell();
      cell.colSpan = 6;
      cell.className = 'reports-cell reports-empty';
      cell.textContent =
        loadMessage ||
        (term ? 'No reports match your search.' : 'No reports yet.');
      return;
    }

    for (const report of matchingReports) {
      list.append(ReportBar(report));
    }
  }

  search.addEventListener('input', renderList);
  sort.addEventListener('change', renderList);
  root
    .querySelector('#submit-request')
    ?.addEventListener('click', () => navigate('new_request'));

  renderList();

  if (managerId) {
    try {
      reports = await loadManagerReports(managerId);
      loadMessage = '';
    } catch (error) {
      console.error('Failed to load reports:', error);
      loadMessage = 'Unable to load reports.';
    }
    renderList();
  }
}

async function loadManagerReports(managerId: string): Promise<ReportRow[]> {
  const { data, error } = await supabase
    .from('request')
    .select<string, ReportRequest>(`
      report_title,
      created_at,
      assignee:profiles!request_assigned_to_fkey(first_name, last_name),
      request_submission(
        submission_review(
          review_status,
          reviewer:profiles!submission_review_reviewer_id_fkey(first_name, last_name)
        )
      )
    `)
    .eq('created_by', managerId)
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
  if (error) throw error;

  return data.map((request) => {
    const submission = request.request_submission[0];
    const review = submission?.submission_review[0];
    const status = submission ? (review?.review_status ?? 'Pending') : 'Sent';
    const assignee = fullName(request.assignee);

    return {
      title: request.report_title || 'Untitled report',
      status,
      date: new Date(request.created_at),
      assignee,
      submitter: submission ? assignee : '',
      reviewer: review && status !== 'Pending' ? fullName(review.reviewer) : '',
    };
  });
}

function fullName(person: PersonName | null): string {
  return [person?.first_name, person?.last_name].filter(Boolean).join(' ');
}
