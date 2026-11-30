export type ReportStatus = 'Approved' | 'Pending' | 'Rejected';

export function formatReportDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
}

export default function ReportBar(
  title: string,
  status: ReportStatus,
  date: Date,
  submitter: string,
  approver: string,
): HTMLTableRowElement {
  const row = document.createElement('tr');
  row.className = 'reports-row';
  for (const value of [title, submitter, approver]) {
    const cell = row.insertCell();
    cell.className = 'reports-cell';
    cell.textContent = value;
  }

  const dateCell = row.insertCell();
  dateCell.className = 'reports-cell reports-date-column';
  dateCell.textContent = formatReportDate(date);

  const badge = document.createElement('span');
  badge.className = `reports-status reports-status-${status.toLowerCase()}`;
  badge.textContent = status;
  const statusCell = row.insertCell();
  statusCell.className = 'reports-cell';
  statusCell.append(badge);

  return row;
}
