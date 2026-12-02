import type { ReportStatus } from "./ReportBar";

type ReportType = "request" | "approval";

export function formatDueDate(dueDate: Date | null): string {
  if (!dueDate) return "Not set";
  return dueDate.toLocaleDateString("en-US", {
    dateStyle: "long",
    timeZone: "UTC",
  });
}

export default function ReportCard(
  title: string,
  reportType: ReportType,
  isNew: boolean,
  createdBy: string,
  dueDate: Date | null,
  status?: ReportStatus,
): string {
  const formattedDueDate = formatDueDate(dueDate);
  return `

    <div class="report-card-main">

      <div class="report-card-header">
        <h2>${title}</h2>
        ${isNew ? '<span class="new-badge">New</span>' : ""}
        ${status ? `<span class="reports-status reports-status-${status.toLowerCase()}">${status}</span>` : ""}
      </div>

      <div >
        <span >
          ${reportType === "request" ? "Requested by " : "Submitted by "}
        </span>
        <span>${createdBy}</span>
      
      </div>
      
      <div >
        <span >
          Due: ${formattedDueDate}
        </span>

      
      </div>
    
    </div>
  `;
}
