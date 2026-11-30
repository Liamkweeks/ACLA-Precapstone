import ReportCard, { formatDueDate } from "../components/ReportCard";
import { formatReportDate } from "../components/ReportBar";
import type { ReportStatus } from "../components/ReportBar";
import { escapeHtml } from "./requests";
import { currentUser } from "../../utils/userDetails";
import { supabase } from "../../utils/supabase";
import "../../styles/approvals.css";

type ReviewDecision = Exclude<ReportStatus, "Pending">;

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

interface ApprovalRow {
  submission_review_id: string;
  review_status: ReportStatus;
  reviewed_at: string | null;
  reviewer_notes: string | null;
  reviewer: PersonName | null;
  request_submission: {
    submitted_at: string | null;
    notes: string | null;
    file: { name: string; file_type: string } | null;
    request: {
      report_title: string | null;
      due_at: string | null;
      assignee: PersonName | null;
    };
  };
}

export async function approvalsView(root: HTMLElement) {
  let pending: ApprovalItem[] = [];
  let reviewed: ApprovalItem[] = [];
  let selectedId: string | null = null;

  root.innerHTML = /*html*/ `
    <h2>Approvals</h2>

    <div class="approvals-layout">
      <div class="approvals-list-section">
        <h2>Approvals Pending</h2>
        <div id="pending-list" class="report-card-list">
          <p class="empty-text">Loading approvals...</p>
        </div>
        <div class="approvals-reviewed-section">
          <h2>Reviewed Submissions</h2>
          <div id="reviewed-list" class="report-card-list">
            <p class="empty-text">Loading approvals...</p>
          </div>
        </div>
      </div>
      <div class="approvals-main-section">
        <div id="report-review-card"></div>
      </div>
    </div>
  `;

  const pendingList = root.querySelector<HTMLDivElement>("#pending-list")!;
  const reviewedList = root.querySelector<HTMLDivElement>("#reviewed-list")!;
  const card = root.querySelector<HTMLDivElement>("#report-review-card")!;

  async function loadApprovals() {
    ({ pending, reviewed } = await getApprovals(currentUser!.id));
  }

  try {
    await loadApprovals();
    selectedId = (pending[0] ?? reviewed[0])?.id ?? null;
  } catch (err) {
    console.error("Failed to load approvals:", err);
    pendingList.innerHTML = `<p class="empty-text">Unable to load approvals.</p>`;
    reviewedList.innerHTML = `<p class="empty-text">Unable to load approvals.</p>`;
    return;
  }

  renderLists();
  renderReview();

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
      card.innerHTML = `<p class="empty-text">${message}</p>`;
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

      <h2>Reviewer Notes</h2>
      ${
        isReviewed
          ? `<div class="text-input-box">${item.reviewerNotes ? escapeHtml(item.reviewerNotes) : "No reviewer notes."}</div>`
          : `<textarea id="reviewer-notes" class="text-input-box" rows="3" placeholder="Add reviewer notes here (optional)"></textarea>`
      }

      <h2>Manager Signature</h2>
      <div class="signature-box">${signature}</div>

      ${
        isReviewed
          ? ""
          : `<p id="review-error" class="form-error" hidden></p>
      <div class="review-buttons">
        <button type="button" id="reject-button">Reject</button>
        <button type="button" id="approve-button">Approve</button>
      </div>`
      }
    `;

    if (!isReviewed) {
      card
        .querySelector<HTMLButtonElement>("#approve-button")!
        .addEventListener("click", () => saveDecision("Approved"));
      card
        .querySelector<HTMLButtonElement>("#reject-button")!
        .addEventListener("click", () => saveDecision("Rejected"));
    }
  }

  async function saveDecision(decision: ReviewDecision) {
    const item = pending.find((a) => a.id === selectedId);
    if (!item) return;

    const notes = card.querySelector<HTMLTextAreaElement>("#reviewer-notes")!;
    const error = card.querySelector<HTMLParagraphElement>("#review-error")!;
    const buttons = card.querySelectorAll<HTMLButtonElement>(
      ".review-buttons button",
    );
    buttons.forEach((button) => (button.disabled = true));
    error.hidden = true;

    try {
      await saveReview(item.id, decision, notes.value.trim());
      await loadApprovals();
      renderLists();
      renderReview();
    } catch (err) {
      console.error("Failed to save review:", err);
      error.textContent =
        err instanceof Error ? err.message : "Could not save this review.";
      error.hidden = false;
      buttons.forEach((button) => (button.disabled = false));
    }
  }
}

async function getApprovals(managerId: string) {
  const { data, error } = await supabase
    .from("submission_review")
    .select<string, ApprovalRow>(
      `
      submission_review_id,
      review_status,
      reviewed_at,
      reviewer_notes,
      reviewer:profiles!submission_review_reviewer_id_fkey(first_name, last_name),
      request_submission!inner(
        submitted_at,
        notes,
        file(name, file_type),
        request!inner(
          report_title,
          due_at,
          assignee:profiles!request_assigned_to_fkey(first_name, last_name)
        )
      )
    `,
    )
    .eq("request_submission.request.created_by", managerId);
  if (error) throw error;

  const approvals = (data ?? []).map((row): ApprovalItem => {
    const submission = row.request_submission;
    const request = submission.request;

    return {
      id: row.submission_review_id,
      status: row.review_status,
      title: request.report_title || "Untitled report",
      submittedBy: fullName(request.assignee) || "Unknown",
      dueDate: request.due_at ? new Date(request.due_at) : null,
      submittedAt: submission.submitted_at
        ? new Date(submission.submitted_at)
        : null,
      reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : null,
      reviewer: fullName(row.reviewer) || null,
      notes: submission.notes,
      reviewerNotes: row.reviewer_notes,
      file: submission.file
        ? { name: submission.file.name, type: submission.file.file_type }
        : null,
    };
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

async function saveReview(
  reviewId: string,
  decision: ReviewDecision,
  reviewerNotes: string,
) {
  const { data, error } = await supabase
    .from("submission_review")
    .update({
      review_status: decision,
      reviewed_at: new Date().toISOString(),
      reviewer_id: currentUser!.id,
      reviewer_notes: reviewerNotes || null,
    })
    .eq("submission_review_id", reviewId)
    .eq("review_status", "Pending")
    .select("submission_review_id");
  if (error) throw new Error(error.message);
  if (!data?.length) {
    throw new Error("This submission has already been reviewed.");
  }
}

function fullName(person: PersonName | null): string {
  return [person?.first_name, person?.last_name].filter(Boolean).join(" ");
}
