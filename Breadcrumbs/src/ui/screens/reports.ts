import { navigate } from '../router';
import ReportBar, { formatReportDate } from '../components/ReportBar';
import type { ReportStatus } from '../components/ReportBar';
import { currentUser } from '../../utils/userDetails';
import '../../styles/reports.css';

interface Report {
  title: string;
  status: ReportStatus;
  date: string;
  submitter: string;
  approver: string;
}

// remove when supabase is connected
const reports: Report[] = [
  {
    title: 'An Example Report',
    status: 'Approved',
    date: '2026-11-30',
    submitter: 'Ryland Grace',
    approver: 'Eva Stratt',
  },
  {
    title: 'A Second Report',
    status: 'Pending',
    date: '2026-11-29',
    submitter: 'Prue McKeel',
    approver: 'Curtis Mehlberg',
  },
  {
    title: 'A Third Report',
    status: 'Rejected',
    date: '2026-12-02',
    submitter: 'Roman Carax',
    approver: 'Talia Yang',
  },
];

export function reportsView(root: HTMLElement) {
  root.innerHTML = /*html*/ `
    <section class="reports-page" aria-labelledby="reports-title">
      <header class="reports-header">
        <h1 class="reports-title" id="reports-title">Reports</h1>
        ${
          currentUser?.role === 'manager'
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
            <option value="submitter">Submitter</option>
            <option value="approver">Approver</option>
          </select>
        </label>
      </div>
      <div class="reports-table-frame">
        <table class="reports-table" aria-labelledby="reports-title">
          <thead class="reports-table-header">
            <tr>
              <th scope="col" class="reports-cell reports-name-column">Report name</th>
              <th scope="col" class="reports-cell">Submitted by</th>
              <th scope="col" class="reports-cell">Approved by</th>
              <th scope="col" class="reports-cell reports-date-column">Date</th>
              <th scope="col" class="reports-cell reports-status-column">Status</th>
            </tr>
          </thead>
          <tbody id="report-list"></tbody>
        </table>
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
        date.includes(term) ||
        formatReportDate(new Date(date)).toLowerCase().includes(term)
      );
    });

    matchingReports.sort((a, b) => {
      switch (sort.value) {
        case 'oldest':
          return a.date.localeCompare(b.date);
        case 'status':
          return a.status.localeCompare(b.status);
        case 'submitter':
          return a.submitter.localeCompare(b.submitter);
        case 'approver':
          return a.approver.localeCompare(b.approver);
        default:
          return b.date.localeCompare(a.date);
      }
    });

    list.replaceChildren();
    if (matchingReports.length === 0) {
      const row = list.insertRow();
      row.className = 'reports-row';
      const cell = row.insertCell();
      cell.colSpan = 5;
      cell.className = 'reports-cell reports-empty';
      cell.textContent = term
        ? 'No reports match your search.'
        : 'No reports yet.';
      return;
    }

    for (const report of matchingReports) {
      list.append(
        ReportBar(
          report.title,
          report.status,
          new Date(report.date),
          report.submitter,
          report.approver,
        ),
      );
    }
  }

  search.addEventListener('input', renderList);
  sort.addEventListener('change', renderList);
  root
    .querySelector('#submit-request')
    ?.addEventListener('click', () => navigate('new_request'));

  renderList();
}
