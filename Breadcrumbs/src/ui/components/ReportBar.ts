export type ReportStatus = 'Approved' | 'Pending' | 'Rejected';

export interface ReportRow {
  title: string;
  status: ReportStatus | 'Sent' | 'Pending submission' | 'Submitted';
  date: Date;
  assignee: string;
  submitter: string;
  reviewer: string;
}

export function formatReportDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
}

export default function ReportBar({
  title,
  status,
  date,
  assignee,
  submitter,
  reviewer,
}: ReportRow): HTMLTableRowElement {
  const row = document.createElement('tr');
  row.className = 'reports-row';
  for (const value of [title, assignee, submitter, reviewer]) {
    const cell = row.insertCell();
    cell.className = 'reports-cell';
    cell.textContent = value || '—';
  }

  const dateCell = row.insertCell();
  dateCell.className = 'reports-cell reports-date-column';
  dateCell.textContent = formatReportDate(date);

  const badge = document.createElement('span');
  badge.className = `reports-status reports-status-${status.toLowerCase().replaceAll(' ', '-')}`;
  badge.textContent = status;
  const statusCell = row.insertCell();
  statusCell.className = 'reports-cell reports-status-column';
  statusCell.append(badge);

  return row;
}
