import { supabase } from '../../utils/supabase';
import '../../styles/reports.css';
import '../../styles/auditLog.css';

const actionLabels = {
  requested: 'Request sent',
  submitted: 'Report submitted',
  approved: 'Report approved',
  rejected: 'Report rejected',
  removed: 'Report removed',
  tag_added: 'Tag added',
  tag_removed: 'Tag removed',
  tag_renamed: 'Tag renamed',
} as const;

interface AuditEvent {
  event_id: number;
  report_id: string;
  occurred_at: string;
  action: keyof typeof actionLabels;
  report_title: string;
  actor_id: string | null;
  actor_name: string | null;
  detail: string | null;
}

type AuditFilters = {
  title: string;
  action: string;
  start: string | null;
  endExclusive: string | null;
};

const pageSize = 50;
const exportPageSize = 500;
const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function queryEvents(
  filters: AuditFilters,
  before: number | undefined,
  limit: number,
) {
  const query = supabase
    .from('report_audit_events')
    .select<string, AuditEvent>(
      'event_id, report_id, occurred_at, action, report_title, actor_id, actor_name, detail',
    )
    .order('event_id', { ascending: false })
    .limit(limit);
  if (before !== undefined) query.lt('event_id', before);
  if (filters.action) query.eq('action', filters.action);
  if (filters.title) {
    query.ilike(
      'report_title',
      `%${filters.title.replace(/[\\%_]/g, '\\$&')}%`,
    );
  }
  if (filters.start) query.gte('occurred_at', filters.start);
  if (filters.endExclusive) query.lt('occurred_at', filters.endExclusive);
  return query;
}

function csvRow(values: (string | number | null)[]) {
  return (
    values
      .map((value) => {
        const text = String(value ?? '');
        // Escape text that a spreadsheet could interpret as a formula.
        const safe = /^[\t\r\n]|^\s*[=+@-]/.test(text) ? `'${text}` : text;
        return `"${safe.replace(/"/g, '""')}"`;
      })
      .join(',') + '\r\n'
  );
}

export function auditLogView(root: HTMLElement) {
  root.innerHTML = /*html*/ `
    <section class="audit-log" aria-labelledby="audit-log-title">
      <header class="reports-header">
        <h1 class="reports-title" id="audit-log-title">Audit Log</h1>
        <button type="button" class="btn-dark" id="audit-download">Download CSV</button>
      </header>
      <div class="reports-controls">
        <label class="reports-field" for="audit-search">
          Report name
          <input type="search" class="reports-input" id="audit-search">
        </label>
        <label class="reports-field" for="audit-action">
          Activity type
          <select class="reports-input" id="audit-action">
            <option value="">All activity</option>
            ${Object.entries(actionLabels)
              .map(
                ([action, label]) =>
                  `<option value="${action}">${label}</option>`,
              )
              .join('')}
          </select>
        </label>
        <label class="reports-field" for="audit-start">
          Start date
          <input type="date" class="reports-input" id="audit-start" max="9999-12-31">
        </label>
        <label class="reports-field" for="audit-end">
          End date
          <input type="date" class="reports-input" id="audit-end" max="9999-12-31">
        </label>
      </div>
      <p class="audit-log-status" role="status"></p>
      <p class="audit-log-status" id="audit-export-status" role="status"></p>
      <div class="reports-table-frame">
        <div class="reports-table-scroll">
          <table class="reports-table" aria-labelledby="audit-log-title">
            <thead class="reports-table-header">
              <tr>
                <th scope="col" class="reports-cell">Date and time</th>
                <th scope="col" class="reports-cell">Activity</th>
                <th scope="col" class="reports-cell">Report</th>
                <th scope="col" class="reports-cell">Performed by</th>
              </tr>
            </thead>
            <tbody></tbody>
          </table>
        </div>
      </div>
      <button type="button" class="file-button audit-log-more" hidden>Load more</button>
    </section>
  `;

  const search = root.querySelector<HTMLInputElement>('#audit-search')!;
  const action = root.querySelector<HTMLSelectElement>('#audit-action')!;
  const start = root.querySelector<HTMLInputElement>('#audit-start')!;
  const end = root.querySelector<HTMLInputElement>('#audit-end')!;
  const download = root.querySelector<HTMLButtonElement>('#audit-download')!;
  const exportStatus = root.querySelector<HTMLElement>('#audit-export-status')!;
  const table = root.querySelector<HTMLTableElement>('.audit-log table')!;
  const list = table.tBodies[0];
  const status = root.querySelector<HTMLElement>('.audit-log-status')!;
  const more = root.querySelector<HTMLButtonElement>('.audit-log-more')!;
  let cursor: number | undefined;
  let activeRequest: AbortController | undefined;
  let searchTimer: number | undefined;
  let exporting = false;

  function readFilters(): AuditFilters | null {
    if (!start.validity.valid || !end.validity.valid) return null;
    if (start.value && end.value && start.value > end.value) return null;
    const lastDay = end.value ? new Date(`${end.value}T00:00:00`) : null;
    if (lastDay) {
      lastDay.setDate(lastDay.getDate() + 1);
      lastDay.setHours(0, 0, 0, 0);
    }
    return {
      title: search.value.trim(),
      action: action.value,
      start: start.value
        ? new Date(`${start.value}T00:00:00`).toISOString()
        : null,
      endExclusive: lastDay?.toISOString() ?? null,
    };
  }

  function updateDownloadButton() {
    download.disabled = exporting || !readFilters();
  }

  function refresh(delay = 0) {
    activeRequest?.abort();
    window.clearTimeout(searchTimer);
    cursor = undefined;
    list.replaceChildren();
    more.hidden = true;
    table.removeAttribute('aria-busy');
    if (!exporting) exportStatus.textContent = '';
    updateDownloadButton();
    status.textContent = 'Loading activity…';
    searchTimer = window.setTimeout(() => void load(), delay);
  }

  async function load() {
    if (!root.isConnected) return;
    const filters = readFilters();
    if (!filters) {
      status.textContent =
        'Enter valid dates with the start date on or before the end date.';
      return;
    }
    const request = new AbortController();
    activeRequest = request;
    table.setAttribute('aria-busy', 'true');
    more.hidden = true;
    status.textContent = 'Loading activity…';

    const { data, error } = await queryEvents(
      filters,
      cursor,
      pageSize + 1,
    ).abortSignal(request.signal);
    if (request.signal.aborted || !root.isConnected) return;
    table.removeAttribute('aria-busy');
    if (error) {
      console.error('Could not load report activity:', error);
      status.textContent = 'Could not load audit activity.';
      more.textContent = 'Retry';
      more.hidden = false;
      return;
    }

    const events = data.slice(0, pageSize);
    const rows = document.createDocumentFragment();
    for (const event of events) {
      const row = document.createElement('tr');
      row.className = 'reports-row';
      const time = document.createElement('time');
      time.dateTime = event.occurred_at;
      time.textContent = dateTime.format(new Date(event.occurred_at));
      row.insertCell().append(time);
      const activity = row.insertCell();
      activity.textContent = actionLabels[event.action];
      if (event.detail) {
        const detail = document.createElement('span');
        detail.className = 'audit-log-detail';
        detail.textContent = event.detail;
        activity.append(detail);
      }
      row.insertCell().textContent = event.report_title;
      row.insertCell().textContent =
        event.actor_name || (event.actor_id ? 'Unknown user' : '—');
      for (const cell of row.cells) cell.className = 'reports-cell';
      rows.append(row);
    }
    list.append(rows);
    cursor = events.at(-1)?.event_id ?? cursor;
    status.textContent = list.rows.length
      ? ''
      : 'No audit activity matches your filters.';
    more.textContent = 'Load more';
    more.hidden = data.length <= pageSize;
  }

  async function downloadCsv() {
    const filters = readFilters();
    if (exporting || !filters) return;

    exporting = true;
    updateDownloadButton();
    exportStatus.textContent = 'Preparing CSV…';
    try {
      const chunks = [
        '\uFEFF',
        csvRow([
          'Event ID',
          'Timestamp (ISO 8601)',
          'Activity type',
          'Report ID',
          'Report',
          'Performed by',
          'Actor ID',
          'Details',
        ]),
      ];
      let before: number | undefined;
      let count = 0;
      while (root.isConnected) {
        const { data, error } = await queryEvents(
          filters,
          before,
          exportPageSize,
        );
        if (error) throw error;
        const lastEvent = data.at(-1);
        if (!lastEvent) break;
        chunks.push(
          data
            .map((event) =>
              csvRow([
                event.event_id,
                event.occurred_at,
                actionLabels[event.action],
                event.report_id,
                event.report_title,
                event.actor_name,
                event.actor_id,
                event.detail,
              ]),
            )
            .join(''),
        );
        before = lastEvent.event_id;
        count += data.length;
      }
      if (!root.isConnected) return;
      if (!count) {
        exportStatus.textContent = 'No audit activity matches your filters.';
        return;
      }
      const url = URL.createObjectURL(
        new Blob(chunks, { type: 'text/csv;charset=utf-8' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      exportStatus.textContent = `CSV downloaded with ${count} ${count === 1 ? 'entry' : 'entries'}.`;
    } catch (error) {
      console.error('Could not download report activity:', error);
      exportStatus.textContent =
        'Could not download audit activity. Try again.';
    } finally {
      exporting = false;
      updateDownloadButton();
    }
  }

  search.addEventListener('input', () => refresh(250));
  action.addEventListener('change', () => refresh());
  start.addEventListener('input', () => refresh());
  end.addEventListener('input', () => refresh());
  more.addEventListener('click', () => void load());
  download.addEventListener('click', () => void downloadCsv());
  void load();
}
