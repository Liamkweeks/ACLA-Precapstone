import ReportCard, { formatDueDate } from "../components/ReportCard";
import { formatReportDate } from "../components/ReportBar";
import type { ReportStatus } from "../components/ReportBar";
import { escapeHtml } from "./requests";
import { submissionUpdateEvent } from "../../utils/requestUpdates";
import { currentUser } from "../../utils/userDetails";
import { supabase } from "../../utils/supabase";
import "../../styles/approvals.css";

interface PersonName {
  first_name: string | null;
  last_name: string | null;
}

interface ApprovalItem {
  id: string;
  status: ReportStatus;
  title: string;
  submittedBy: string;
  dueDate: Date | null;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  reviewer: string | null;
  notes: string | null;
  reviewerNotes: string | null;
  file: { name: string; type: string } | null;
}

interface ReviewRow {
  submission_review_id: string;
  review_status: ReportStatus;
  reviewed_at: string | null;
  reviewer_notes: string | null;
  reviewer: PersonName | null;
}

interface ApprovalRow {
  request_submission_id: string;
  submitted_at: string | null;
  notes: string | null;
  file: { name: string; file_type: string } | null;
  submission_review: ReviewRow[];
  request: {
    report_title: string | null;
    due_at: string | null;
    assignee: PersonName | null;
  };
}

export async function approvalsView(root: HTMLElement) {
  let pending: ApprovalItem[] = [];
  let reviewed: ApprovalItem[] = [];
  let selectedId: string | null = null;
  let loadVersion = 0;
  const user = currentUser!;

  root.innerHTML = /*html*/ `
    <section class="split-page" aria-labelledby="approvals-title">
      <h2 id="approvals-title">Approvals</h2>
      <div class="approvals-layout split-layout">
        <section class="approvals-list-section" aria-label="Submissions">
          <h2>Approvals Pending</h2>
          <div id="pending-list" class="report-card-list">
            <p class="empty-text" role="status">Loading approvals…</p>
          </div>
          <div class="approvals-reviewed-section">
            <h2>Reviewed Submissions</h2>
            <div id="reviewed-list" class="report-card-list"></div>
          </div>
        </section>
        <section class="split-panel" id="report-review-card" aria-label="Report review">
          <p class="split-placeholder">Approval details will appear here.</p>
        </section>
      </div>
    </section>
  `;

  const pendingList = root.querySelector<HTMLDivElement>("#pending-list")!;
  const reviewedList = root.querySelector<HTMLDivElement>("#reviewed-list")!;
  const card = root.querySelector<HTMLElement>("#report-review-card")!;

  async function refreshApprovals() {
    const version = ++loadVersion;
    try {
      const approvals = await getApprovals(user);
      if (!root.isConnected || version !== loadVersion) return;
      ({ pending, reviewed } = approvals);
      if (![...pending, ...reviewed].some((item) => item.id === selectedId)) {
        selectedId = (pending[0] ?? reviewed[0])?.id ?? null;
      }
      renderLists();
      renderReview();
    } catch (err) {
      console.error("Failed to load approvals:", err);
      if (
        root.isConnected && version === loadVersion && !pending.length && !reviewed.length
      ) {
        pendingList.innerHTML = `<p class="empty-text" role="status">Unable to load approvals.</p>`;
      }
    }
  }

  root.addEventListener(submissionUpdateEvent, () => void refreshApprovals());
  await refreshApprovals();

  function renderLists() {
    renderCards(pendingList, pending, "No approvals pending.");
    renderCards(reviewedList, reviewed, "No reviewed submissions yet.");
  }

  function renderCards(
    container: HTMLDivElement,
    items: ApprovalItem[],
    emptyText: string,
  ) {
    if (items.length === 0) {
      container.innerHTML = `<p class="empty-text">${emptyText}</p>`;
      return;
    }

    container.innerHTML = items
      .map(
        (item) => /*html*/ `
      <button class="request-card-btn ${item.id === selectedId ? "selected" : ""}" data-id="${escapeHtml(item.id)}">
        ${ReportCard(
          escapeHtml(item.title),
          "approval",
          item.status === "Pending",
          escapeHtml(item.submittedBy),
          item.dueDate,
          item.status === "Pending" ? undefined : item.status,
        )}
      </button>
    `,
      )
      .join("");

    container
      .querySelectorAll<HTMLButtonElement>(".request-card-btn")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          selectedId = btn.dataset.id ?? null;
          renderLists();
          renderReview();
        });
      });
  }

  function renderReview() {
    const item = [...pending, ...reviewed].find((a) => a.id === selectedId);

    if (!item) {
      const message =
        pending.length + reviewed.length === 0
          ? "There are no approvals to review."
          : "Select an approval to review.";
      card.innerHTML = `<p class="split-placeholder">${message}</p>`;
      return;
    }

    const isReviewed = item.status !== "Pending";
    const file = item.file;
    const uploaded = item.submittedAt
      ? ` · Uploaded ${formatReportDate(item.submittedAt)}`
      : "";
    const signature = isReviewed
      ? `${item.status} by ${escapeHtml(item.reviewer ?? "Unknown")}${item.reviewedAt ? ` on ${formatReportDate(item.reviewedAt)}` : ""}`
      : "Awaiting signature";

    card.innerHTML = /*html*/ `
      <h2>Report Review</h2>
      <div class="review-info-section">
        <span class="review-info-text">Submitted by: ${escapeHtml(item.submittedBy)}</span>
        <span class="review-info-text">Due by: ${formatDueDate(item.dueDate)}</span>
      </div>

      <h2>Report File</h2>
      <div class="review-info-file">
        <div id="review-info-file-info">
          <span>${file ? escapeHtml(file.name) : "No file attached"}</span>
          ${file ? `<span>${escapeHtml(file.type.toUpperCase())}${uploaded}</span>` : ""}
        </div>
        ${file ? `<div class="file-button">Open file</div>` : ""}
      </div>

      <h2>Additional Notes</h2>
      <div class="text-input-box">${item.notes ? escapeHtml(item.notes) : "No additional notes."}</div>

      ${
        isReviewed
          ? `<h2>Reviewer Notes</h2>
      <div class="text-input-box">${item.reviewerNotes ? escapeHtml(item.reviewerNotes) : "No reviewer notes."}</div>`
          : ""
      }

      <h2>Manager Signature</h2>
      <div class="signature-box">${signature}</div>

      ${
        isReviewed
          ? ""
          : `<div class="review-buttons">
        <div id="reject-button">Reject</div>
        <div id="approve-button">Approve</div>
      </div>`
      }
    `;
  }
}

async function getApprovals({ id, role }: NonNullable<typeof currentUser>) {
  const query = supabase
    .from("request_submission")
    .select<string, ApprovalRow>(
      `
      request_submission_id,
      submitted_at,
      notes,
      file(name, file_type),
      request!inner(
        report_title,
        due_at,
        assignee:profiles!request_assigned_to_fkey(first_name, last_name)
      ),
      ${role === "auditor" ? "submission_review!inner" : "submission_review"}(
        submission_review_id,
        review_status,
        reviewed_at,
        reviewer_notes,
        reviewer:profiles!submission_review_reviewer_id_fkey(first_name, last_name)
      )
    `,
    );
  const { data, error } = await (role === "auditor"
    ? query
    : query.eq("request.created_by", id));
  if (error) throw error;

  const approvals = (data ?? []).flatMap((submission): ApprovalItem[] => {
    const request = submission.request;
    // A submitted report is pending even before it has a review row.
    const reviews = submission.submission_review.length
      ? submission.submission_review
      : [null];
    return reviews.map((review) => ({
      id: review?.submission_review_id ?? `submission:${submission.request_submission_id}`,
      status: review?.review_status ?? "Pending",
      title: request.report_title || "Untitled report",
      submittedBy: fullName(request.assignee) || "Unknown",
      dueDate: request.due_at ? new Date(request.due_at) : null,
      submittedAt: submission.submitted_at
        ? new Date(submission.submitted_at)
        : null,
      reviewedAt: review?.reviewed_at ? new Date(review.reviewed_at) : null,
      reviewer: (review && fullName(review.reviewer)) || null,
      notes: submission.notes,
      reviewerNotes: review?.reviewer_notes ?? null,
      file: submission.file
        ? { name: submission.file.name, type: submission.file.file_type }
        : null,
    }));
  });

  return {
    pending: approvals
      .filter((a) => a.status === "Pending")
      .sort(
        (a, b) =>
          (b.submittedAt?.getTime() ?? 0) - (a.submittedAt?.getTime() ?? 0),
      ),
    reviewed: approvals
      .filter((a) => a.status !== "Pending")
      .sort(
        (a, b) => (b.reviewedAt?.getTime() ?? 0) - (a.reviewedAt?.getTime() ?? 0),
      ),
  };
}

function fullName(person: PersonName | null): string {
  return [person?.first_name, person?.last_name].filter(Boolean).join(" ");
}
