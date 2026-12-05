import '../../styles/requests.css';
import ReportCard, { formatDueDate } from '../components/ReportCard';
import { addReportBackButton } from '../router';
import {
  getReportFileExtension,
  REPORT_FILE_EXTENSIONS,
  REPORT_FILE_MAX_MB,
} from '../../utils/reportFiles';
import { requestUpdateEvent } from '../../utils/requestUpdates';
import { currentUser } from '../../utils/userDetails';
import { supabase } from '../../utils/supabase';

interface ReportRequest {
  id: string;
  reportType: string;
  requestedBy: string;
  assignedTo: string;
  dueDate: Date | null;
  instructions: string | null;
  submitted: boolean;
  review: ReviewDecision | undefined;
}

type ReviewDecision = {
  review_status: 'Approved' | 'Rejected';
  reviewer_notes: string | null;
};

type RequestProfile = {
  first_name: string | null;
  last_name: string | null;
};

type RequestRow = {
  request_id: string;
  report_title: string | null;
  due_at: string | null;
  instructions: string | null;
  requester: RequestProfile | null;
  assignee: RequestProfile | null;
  request_submission: {
    submission_review: ReviewDecision[];
  }[];
};

const DATABASE_FILE_TYPES: Partial<Record<string, string>> = {
  csv: 'CSV',
  xlsx: 'other',
};

export async function requestsView(root: HTMLElement, requestId?: string) {
  const user = currentUser!;
  let requests: ReportRequest[] = [];
  let selectedId: string | null = requestId ?? null;
  let loadVersion = 0;

  root.innerHTML = /*html*/ `
    <section class="split-page" aria-labelledby="requests-title">
      <header class="report-detail-heading"><h2 id="requests-title">Requests</h2></header>
      <div class="requests-layout split-layout">
        <section class="requests-list-section" aria-labelledby="requested-reports-title">
          <h2 id="requested-reports-title">Requested Reports</h2>
          <p class="requests-status" role="status">Loading requests…</p>
          <div id="request-list" class="report-card-list"></div>
        </section>
        <section class="split-panel" id="submission-card" aria-label="Report submission">
          <p class="split-placeholder">Request details will appear here.</p>
        </section>
      </div>
    </section>
  `;

  if (requestId)
    addReportBackButton(root.querySelector('.report-detail-heading')!);

  const status = root.querySelector<HTMLParagraphElement>('.requests-status')!;
  const list = root.querySelector<HTMLDivElement>('#request-list')!;
  const card = root.querySelector<HTMLElement>('#submission-card')!;

  async function refreshRequests() {
    const version = ++loadVersion;
    try {
      const loaded = await getRequests(user, requestId);
      if (!root.isConnected || version !== loadVersion) return;

      const knownIds = new Set(requests.map((request) => request.id));
      const selected = requests.find((request) => request.id === selectedId);
      const added = loaded.filter(
        (request) =>
          (!request.submitted || request.id === requestId) &&
          !knownIds.has(request.id),
      );
      requests = [...added, ...requests];
      status.hidden = true;

      // Keep the selected request and any file or notes the employee is working on.
      const review =
        selected?.submitted &&
        loaded.find((request) => request.id === selectedId)?.review;
      const hasNewReview =
        review && selected?.review?.review_status !== review.review_status;
      if (hasNewReview && selected) selected.review = review;
      if (selectedId === null) selectedId = requests[0]?.id ?? null;
      renderList();
      if (!selected || hasNewReview) renderForm();
    } catch (err) {
      console.error('Failed to load requests:', err);
      if (root.isConnected && version === loadVersion && !status.hidden) {
        status.textContent = 'Unable to load report requests.';
      }
    }
  }

  root.addEventListener(requestUpdateEvent, () => void refreshRequests());
  void refreshRequests();

  function renderList() {
    const visibleRequests = requests.filter(
      (request) => !request.submitted || request.id === requestId,
    );
    if (visibleRequests.length === 0) {
      list.innerHTML = `<p class="requests-status" role="status">No report requests awaiting submission.</p>`;
      return;
    }

    list.innerHTML = visibleRequests
      .map(
        (r) => /*html*/ `
      <button class="request-card-btn ${r.id === selectedId ? 'selected' : ''}" data-id="${escapeHtml(r.id)}">
        ${ReportCard(
          escapeHtml(r.reportType),
          'request',
          !r.submitted,
          escapeHtml(r.requestedBy),
          r.dueDate,
        )}
      </button>
    `,
      )
      .join('');

    list
      .querySelectorAll<HTMLButtonElement>('.request-card-btn')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedId = btn.dataset.id ?? null;
          renderList();
          renderForm();
        });
      });
  }

  function renderForm(alreadySubmitted = false) {
    const request = requests.find((r) => r.id === selectedId);

    if (!request) {
      const message =
        selectedId === requestId
          ? 'This report request is unavailable.'
          : 'Select a request to submit or view a report.';
      card.innerHTML = `<p class="split-placeholder">${message}</p>`;
      return;
    }

    const details = /*html*/ `
      <div class="review-info-section">
        <span class="review-info-text">Report: ${escapeHtml(request.reportType)}</span>
        <span class="review-info-text">Requested by: ${escapeHtml(request.requestedBy)}</span>
        ${user.role !== 'employee' ? `<span class="review-info-text">Assigned to: ${escapeHtml(request.assignedTo)}</span>` : ''}
        <span class="review-info-text">Due by: ${formatDueDate(request.dueDate)}</span>
        ${request.review ? `<span class="review-info-text">Decision: ${escapeHtml(request.review.review_status)}</span>` : ''}
      </div>
      ${request.review?.reviewer_notes ? `<h2>Reviewer notes</h2><p class="instructions-text">${escapeHtml(request.review.reviewer_notes)}</p>` : ''}
      ${
        request.instructions
          ? `<h2>Instructions</h2>
        <p class="instructions-text">${escapeHtml(request.instructions)}</p>`
          : ''
      }
    `;

    if (request.submitted || user.role !== 'employee') {
      card.innerHTML = /*html*/ `
        <h2>${request.submitted ? 'Report Submission' : 'Request Details'}</h2>
        ${request.submitted ? `<p class="empty-text">${escapeHtml(request.reportType)} ${alreadySubmitted ? 'was already submitted in another session.' : 'has been submitted.'}</p>` : ''}
        ${details}
      `;
      return;
    }

    card.innerHTML = /*html*/ `
      <form id="submit-form" novalidate>
        <h2>Report Submission</h2>
        ${details}

        <h2>Report File</h2>
        <div id="dropzone" class="dropzone" tabindex="0">
          <span class="dropzone-icon" aria-hidden="true">&#8679;</span>
          <span class="dropzone-text">Drag and drop your report here</span>
          <span>or</span>
          <button type="button" id="browse-button" class="file-button">Browse files</button>
          <span class="dropzone-types">${REPORT_FILE_EXTENSIONS.map((t) => t.toUpperCase()).join(', ')} · max ${REPORT_FILE_MAX_MB} MB</span>
          <input id="file-input" type="file" accept="${REPORT_FILE_EXTENSIONS.map((t) => '.' + t).join(',')}" hidden />
        </div>

        <div id="selected-file"></div>

        <h2>Additional Notes</h2>
        <textarea id="notes" class="text-input-box" rows="3" placeholder="Add additional notes here"></textarea>

        <p id="form-error" class="form-error" hidden></p>

        <div class="review-buttons">
          <button type="button" id="cancel-button">Cancel</button>
          <button type="submit" id="submit-button">Submit</button>
        </div>
      </form>
    `;

    const form = card.querySelector<HTMLFormElement>('#submit-form')!;
    const dropzone = card.querySelector<HTMLDivElement>('#dropzone')!;
    const fileInput = card.querySelector<HTMLInputElement>('#file-input')!;
    const selectedFile = card.querySelector<HTMLDivElement>('#selected-file')!;
    const notes = card.querySelector<HTMLTextAreaElement>('#notes')!;
    const error = card.querySelector<HTMLParagraphElement>('#form-error')!;
    const submitButton =
      form.querySelector<HTMLButtonElement>('#submit-button')!;
    let chosenFile: File | null = null;

    card
      .querySelector('#browse-button')!
      .addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });
    fileInput.addEventListener('change', () => {
      if (fileInput.files?.[0]) pickFile(fileInput.files[0]);
    });

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragging');
    });
    dropzone.addEventListener('dragleave', () =>
      dropzone.classList.remove('dragging'),
    );
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragging');
      const file = e.dataTransfer?.files[0];
      if (file) pickFile(file);
    });

    card.querySelector('#cancel-button')!.addEventListener('click', () => {
      chosenFile = null;
      renderForm();
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (selectedId !== request.id || submitButton.disabled) return;
      if (!chosenFile) {
        showError('Choose a report file before submitting.');
        return;
      }

      submitButton.disabled = true;
      submitButton.textContent = 'Submitting…';
      form.inert = true;
      list.inert = true;
      error.hidden = true;

      let submitted: boolean;
      try {
        submitted = await submitReport(
          request.id,
          chosenFile,
          notes.value.trim() || null,
        );
      } catch (err) {
        console.error('Report submission failed:', err);
        showError('Could not save your report submission. Please try again.');
        return;
      } finally {
        form.inert = false;
        list.inert = false;
        submitButton.disabled = false;
        submitButton.textContent = 'Submit';
      }

      request.submitted = true;
      renderList();
      renderForm(!submitted);
    });

    function pickFile(file: File) {
      const ext = getReportFileExtension(file.name);
      if (!REPORT_FILE_EXTENSIONS.includes(ext)) {
        showError(
          `This file type isn't allowed. Use ${REPORT_FILE_EXTENSIONS.map((t) => t.toUpperCase()).join(', ')}.`,
        );
        return;
      }
      if (file.size > REPORT_FILE_MAX_MB * 1024 * 1024) {
        showError(`This file is over ${REPORT_FILE_MAX_MB} MB.`);
        return;
      }
      chosenFile = file;
      error.hidden = true;

      selectedFile.innerHTML = /*html*/ `
        <div class="review-info-file">
          <div class="review-file-details">
            <span>${escapeHtml(file.name)}</span>
            <span>${formatSize(file.size)} · Ready to upload</span>
          </div>
          <button type="button" id="remove-file" class="file-button">Remove</button>
        </div>
      `;
      selectedFile
        .querySelector('#remove-file')!
        .addEventListener('click', () => {
          chosenFile = null;
          fileInput.value = '';
          selectedFile.innerHTML = '';
        });
    }

    function showError(message: string) {
      error.textContent = message;
      error.hidden = false;
    }
  }
}

// stops text from the database being read as html
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function getRequests(
  user: NonNullable<typeof currentUser>,
  requestId?: string,
): Promise<ReportRequest[]> {
  const query = supabase
    .from('request')
    .select<string, RequestRow>(
      `
      request_id,
      report_title,
      due_at,
      instructions,
      requester:profiles!request_created_by_fkey(first_name,last_name),
      assignee:profiles!request_assigned_to_fkey(first_name,last_name),
      request_submission(submission_review(review_status, reviewer_notes))
      `,
    )
    .in('request_submission.submission_review.review_status', [
      'Approved',
      'Rejected',
    ])
    .order('created_at', { ascending: false });

  if (user.role === 'employee') {
    query.eq('assigned_to', user.id);
  } else if (requestId) {
    query.eq('request_id', requestId);
  } else if (user.role === 'manager') {
    query.eq('created_by', user.id);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data.map((request) => ({
    id: request.request_id,
    reportType: request.report_title || 'Untitled report',
    requestedBy: requestProfileName(request.requester) || 'Unknown',
    assignedTo: requestProfileName(request.assignee) || 'Unassigned',
    dueDate: request.due_at ? new Date(request.due_at) : null,
    instructions: request.instructions,
    submitted: request.request_submission.length > 0,
    review: request.request_submission[0]?.submission_review[0],
  }));
}

function requestProfileName(profile: RequestProfile | null) {
  return [profile?.first_name, profile?.last_name].filter(Boolean).join(' ');
}

async function submitReport(
  requestId: string,
  file: File,
  notes: string | null,
): Promise<boolean> {
  // Use the file row's ID in the upload path to avoid filename collisions.
  const fileId = crypto.randomUUID();
  const extension = getReportFileExtension(file.name);
  const filePath = `test_dir/${fileId}.${extension}`;
  const bucket = supabase.storage.from('report_files');

  const { error: uploadError } = await bucket.upload(filePath, file);
  if (uploadError) throw uploadError;

  let duplicate = false;
  try {
    const { error: fileError } = await supabase.from('file').insert({
      file_id: fileId,
      name: file.name,
      file_type: DATABASE_FILE_TYPES[extension] ?? extension,
      file_path: filePath,
      date_created: new Date(file.lastModified).toISOString().slice(0, 10),
    });
    if (fileError) throw fileError;

    const { error: submissionError, status } = await supabase
      .from('request_submission')
      .insert({ request_id: requestId, file_id: fileId, notes });
    if (!submissionError) return true;

    duplicate =
      submissionError.code === '23505' &&
      submissionError.message.includes('request_submission_request_id_key');

    if (status === 0 || status >= 500) {
      // Check for a saved submission if the response may have been lost.
      const { data } = await supabase
        .from('request_submission')
        .select('request_submission_id')
        .eq('file_id', fileId)
        .maybeSingle();
      if (data) return true;
    }
    throw submissionError;
  } catch (err) {
    try {
      // The foreign key blocks this delete if the file is linked to a submission.
      const { error: deleteError } = await supabase
        .from('file')
        .delete()
        .eq('file_id', fileId);
      if (deleteError) throw deleteError;

      const { error: removeError } = await bucket.remove([filePath]);
      if (removeError) throw removeError;
    } catch (cleanupError) {
      console.error('Report upload cleanup failed:', cleanupError);
    }
    if (duplicate) return false;
    throw err;
  }
}
