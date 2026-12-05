import ReportCard, { formatDueDate } from '../components/ReportCard';
import { formatReportDate } from '../components/ReportBar';
import type { ReportStatus } from '../components/ReportBar';
import { addReportBackButton } from '../router';
import { escapeHtml } from './requests';
import {
  getReportFileExtension,
  openReportFileChannel,
  REPORT_FILE_EXTENSIONS,
} from '../../utils/reportFiles';
import { submissionUpdateEvent } from '../../utils/requestUpdates';
import { currentUser } from '../../utils/userDetails';
import { supabase } from '../../utils/supabase';
import '../../styles/approvals.css';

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
  file: { name: string; type: string; path: string } | null;
}

type ReportFile = NonNullable<ApprovalItem['file']>;

type ReviewDecision = Exclude<ReportStatus, 'Pending'>;

interface ReviewRow {
  review_status: ReportStatus;
  reviewed_at: string | null;
  reviewer_notes: string | null;
  reviewer: PersonName | null;
}

interface ApprovalRow {
  request_submission_id: string;
  submitted_at: string | null;
  notes: string | null;
  file: { name: string; file_type: string; file_path: string } | null;
  submission_review: ReviewRow[];
  request: {
    report_title: string | null;
    due_at: string | null;
    assignee: PersonName | null;
  };
}

export async function approvalsView(root: HTMLElement, submissionId?: string) {
  let pending: ApprovalItem[] = [];
  let reviewed: ApprovalItem[] = [];
  let selectedId: string | null = submissionId ?? null;
  let reviewDraft = '';
  let savingReview = false;
  let loadVersion = 0;
  const user = currentUser!;

  root.innerHTML = /*html*/ `
    <section class="split-page" aria-labelledby="approvals-title">
      <header class="report-detail-heading"><h2 id="approvals-title">Approvals</h2></header>
      <p id="approval-feedback" class="empty-text approval-feedback" role="status"></p>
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

  if (submissionId)
    addReportBackButton(root.querySelector('.report-detail-heading')!);

  const pendingList = root.querySelector<HTMLDivElement>('#pending-list')!;
  const reviewedList = root.querySelector<HTMLDivElement>('#reviewed-list')!;
  const card = root.querySelector<HTMLElement>('#report-review-card')!;
  const feedback = root.querySelector<HTMLElement>('#approval-feedback')!;

  async function refreshApprovals() {
    const version = ++loadVersion;
    try {
      const approvals = await getApprovals(user);
      if (!root.isConnected || version !== loadVersion) return;
      ({ pending, reviewed } = approvals);
      if (
        selectedId !== submissionId &&
        ![...pending, ...reviewed].some((item) => item.id === selectedId)
      ) {
        selectedId = (pending[0] ?? reviewed[0])?.id ?? null;
        reviewDraft = '';
      }
      renderLists();
      if (!savingReview) renderReview();
    } catch (err) {
      console.error('Failed to load approvals:', err);
      if (
        root.isConnected &&
        version === loadVersion &&
        !pending.length &&
        !reviewed.length
      ) {
        pendingList.innerHTML = `<p class="empty-text" role="status">Unable to load approvals.</p>`;
      }
    }
  }

  root.addEventListener(submissionUpdateEvent, () => void refreshApprovals());
  await refreshApprovals();

  function renderLists() {
    renderCards(pendingList, pending, 'No approvals pending.');
    renderCards(reviewedList, reviewed, 'No reviewed submissions yet.');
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
      <button class="request-card-btn ${item.id === selectedId ? 'selected' : ''}" data-id="${escapeHtml(item.id)}">
        ${ReportCard(
          escapeHtml(item.title),
          'approval',
          item.status === 'Pending',
          escapeHtml(item.submittedBy),
          item.dueDate,
          item.status === 'Pending' ? undefined : item.status,
        )}
      </button>
    `,
      )
      .join('');

    container
      .querySelectorAll<HTMLButtonElement>('.request-card-btn')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          if (savingReview || btn.dataset.id === selectedId) return;
          selectedId = btn.dataset.id ?? null;
          reviewDraft = '';
          feedback.textContent = '';
          renderLists();
          renderReview();
        });
      });
  }

  function renderReview() {
    const item = [...pending, ...reviewed].find((a) => a.id === selectedId);

    if (!item) {
      const message =
        selectedId === submissionId
          ? 'This submission is unavailable.'
          : pending.length + reviewed.length === 0
            ? 'There are no approvals to review.'
            : 'Select an approval to review.';
      card.innerHTML = `<p class="split-placeholder">${message}</p>`;
      return;
    }

    const isReviewed = item.status !== 'Pending';
    const canReview = user.role === 'manager' && !isReviewed;
    const file = item.file;
    const uploaded = item.submittedAt
      ? ` · Uploaded ${formatReportDate(item.submittedAt)}`
      : '';
    const signature = isReviewed
      ? `${item.status} by ${escapeHtml(item.reviewer ?? 'Unknown')}${item.reviewedAt ? ` on ${formatReportDate(item.reviewedAt)}` : ''}`
      : 'Awaiting signature';

    card.innerHTML = /*html*/ `
      <h2>Report Review</h2>
      <div class="review-info-section">
        <span class="review-info-text">Submitted by: ${escapeHtml(item.submittedBy)}</span>
        <span class="review-info-text">Due by: ${formatDueDate(item.dueDate)}</span>
      </div>

      <h2>Report File</h2>
      <div class="review-info-file">
        <div id="review-info-file-info">
          <span>${file ? escapeHtml(file.name) : 'No file attached'}</span>
          ${file ? `<span>${escapeHtml(reportFileType(file))}${uploaded}</span>` : ''}
        </div>
        ${
          file?.path
            ? `<div class="approval-file-actions">
          <button type="button" class="file-button" id="open-report-file">Open file</button>
          <button type="button" class="file-button" id="download-report-file">Download</button>
        </div>`
            : ''
        }
      </div>

      <h2>Additional Notes</h2>
      <div class="text-input-box">${item.notes ? escapeHtml(item.notes) : 'No additional notes.'}</div>

      ${
        isReviewed
          ? `<h2>Reviewer Notes</h2>
      <div class="text-input-box">${item.reviewerNotes ? escapeHtml(item.reviewerNotes) : 'No reviewer notes.'}</div>`
          : canReview
            ? `<h2><label for="reviewer-notes">Reviewer Notes</label></h2>
      <textarea id="reviewer-notes" class="text-input-box" rows="3" maxlength="4000" placeholder="Optional notes about your decision"></textarea>`
            : ''
      }

      <h2>Manager Signature</h2>
      <div class="signature-box">${signature}</div>

      ${
        canReview
          ? `<div class="review-buttons">
        <button type="button" id="reject-button">Reject</button>
        <button type="button" id="approve-button">Approve</button>
      </div>`
          : ''
      }
    `;

    const open = card.querySelector<HTMLButtonElement>('#open-report-file');
    const download = card.querySelector<HTMLButtonElement>(
      '#download-report-file',
    );
    if (file?.path && open && download) {
      open.addEventListener(
        'click',
        () => void accessReportFile(file, 'open', open, download),
      );
      download.addEventListener(
        'click',
        () => void accessReportFile(file, 'download', open, download),
      );
    }
    if (!canReview) return;

    const notes = card.querySelector<HTMLTextAreaElement>('#reviewer-notes')!;
    notes.value = reviewDraft;
    notes.addEventListener('input', () => {
      reviewDraft = notes.value;
    });
    card.querySelector('#reject-button')!.addEventListener('click', () => {
      void saveReview(item, 'Rejected');
    });
    card.querySelector('#approve-button')!.addEventListener('click', () => {
      void saveReview(item, 'Approved');
    });
  }

  async function accessReportFile(
    file: ReportFile,
    action: 'open' | 'download',
    open: HTMLButtonElement,
    download: HTMLButtonElement,
  ) {
    const desktop = window.breadcrumbsDesktop;
    if (action === 'open' && !desktop) {
      feedback.textContent =
        'Open file is available in the Breadcrumbs desktop app.';
      return;
    }

    open.disabled = download.disabled = true;
    feedback.textContent =
      action === 'open' ? 'Opening report file…' : 'Downloading report file…';

    try {
      const { data, error } = await supabase.storage
        .from('report_files')
        .download(file.path);
      if (error) {
        console.error('Could not retrieve report attachment:', error);
        feedback.textContent =
          action === 'open'
            ? 'Could not retrieve this attachment from storage. Please try again.'
            : 'Could not download the report file. Please try again.';
        return;
      }
      if (!root.isConnected || currentUser !== user) return;

      if (action === 'open') {
        if (!data.size) {
          feedback.textContent = 'This attachment is empty.';
          return;
        }
        const bytes = await data.arrayBuffer();
        if (!root.isConnected || currentUser !== user) return;
        const opened = await desktop!.openReportFile(file.name, bytes);
        if (!opened) {
          feedback.textContent =
            'Your default app could not open this attachment. You can save a copy with Download.';
          return;
        }
      } else {
        const url = URL.createObjectURL(data);
        const link = document.createElement('a');
        link.href = url;
        link.download = file.name;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      feedback.textContent = '';
    } catch (error) {
      console.error(`Could not ${action} report file:`, error);
      if (
        error instanceof Error &&
        error.message.includes(
          `No handler registered for '${openReportFileChannel}'`,
        )
      ) {
        feedback.textContent =
          'Restart Breadcrumbs to finish updating Open file.';
      } else {
        feedback.textContent =
          action === 'open'
            ? 'Breadcrumbs could not prepare this attachment for your desktop app.'
            : 'Could not download the report file. Please try again.';
      }
    } finally {
      open.disabled = download.disabled = false;
    }
  }

  async function saveReview(item: ApprovalItem, status: ReviewDecision) {
    if (savingReview || currentUser !== user || selectedId !== item.id) return;
    savingReview = true;
    card.inert = pendingList.inert = reviewedList.inert = true;
    feedback.textContent = 'Saving review…';
    const notes = reviewDraft.trim() || null;
    let alreadyReviewed = false;

    try {
      const { data, error } = await supabase.rpc('review_report_submission', {
        p_submission_id: item.id,
        p_status: status,
        p_notes: notes,
      });
      if (error?.code === '23505') {
        alreadyReviewed = true;
        feedback.textContent = 'This submission has already been reviewed.';
      } else {
        if (error) throw error;
        if (typeof data !== 'string')
          throw new Error('Missing review timestamp');
        ++loadVersion;
        pending = pending.filter(({ id }) => id !== item.id);
        reviewed = [
          {
            ...item,
            status,
            reviewedAt: new Date(data),
            reviewer: user.name,
            reviewerNotes: notes,
          },
          ...reviewed.filter(({ id }) => id !== item.id),
        ];
        reviewDraft = '';
        feedback.textContent = `Report ${status.toLowerCase()}.`;
      }
    } catch (error) {
      console.error('Could not save report review:', error);
      feedback.textContent = 'Could not save the review. Please try again.';
    } finally {
      savingReview = false;
      card.inert = pendingList.inert = reviewedList.inert = false;
      if (root.isConnected) {
        renderLists();
        renderReview();
      }
    }
    if (alreadyReviewed && root.isConnected) await refreshApprovals();
  }
}

function reportFileType(file: ReportFile) {
  const extension = getReportFileExtension(file.name);
  return (
    REPORT_FILE_EXTENSIONS.includes(extension) ? extension : file.type
  ).toUpperCase();
}

async function getApprovals({ id, role }: NonNullable<typeof currentUser>) {
  const query = supabase
    .from('request_submission')
    .select<string, ApprovalRow>(
      `
      request_submission_id,
      submitted_at,
      notes,
      file(name, file_type, file_path),
      request!inner(
        report_title,
        due_at,
        assignee:profiles!request_assigned_to_fkey(first_name, last_name)
      ),
      submission_review(
        review_status,
        reviewed_at,
        reviewer_notes,
        reviewer:profiles!submission_review_reviewer_id_fkey(first_name, last_name)
      )
    `,
    )
    .in('submission_review.review_status', ['Approved', 'Rejected']);
  const { data, error } = await (role === 'manager'
    ? query.eq('request.created_by', id)
    : query);
  if (error) throw error;

  const approvals = (data ?? []).map((submission): ApprovalItem => {
    const request = submission.request;
    const review = submission.submission_review.find(
      ({ review_status }) => review_status !== 'Pending',
    );
    return {
      id: submission.request_submission_id,
      status: review?.review_status ?? 'Pending',
      title: request.report_title || 'Untitled report',
      submittedBy: fullName(request.assignee) || 'Unknown',
      dueDate: request.due_at ? new Date(request.due_at) : null,
      submittedAt: submission.submitted_at
        ? new Date(submission.submitted_at)
        : null,
      reviewedAt: review?.reviewed_at ? new Date(review.reviewed_at) : null,
      reviewer: (review && fullName(review.reviewer)) || null,
      notes: submission.notes,
      reviewerNotes: review?.reviewer_notes ?? null,
      file: submission.file
        ? {
            name: submission.file.name,
            type: submission.file.file_type,
            path: submission.file.file_path,
          }
        : null,
    };
  });

  return {
    pending: approvals
      .filter((a) => a.status === 'Pending')
      .sort(
        (a, b) =>
          (b.submittedAt?.getTime() ?? 0) - (a.submittedAt?.getTime() ?? 0),
      ),
    reviewed: approvals
      .filter((a) => a.status !== 'Pending')
      .sort(
        (a, b) =>
          (b.reviewedAt?.getTime() ?? 0) - (a.reviewedAt?.getTime() ?? 0),
      ),
  };
}

function fullName(person: PersonName | null): string {
  return [person?.first_name, person?.last_name].filter(Boolean).join(' ');
}
