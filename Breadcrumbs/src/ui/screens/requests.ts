import "../../styles/requests.css";
import ReportCard from "../components/ReportCard";
import { broadcastSubmissionUpdate, requestUpdateEvent } from "../../utils/requestUpdates";
import { currentUser, loadUserDetails } from "../../utils/userDetails";
import { supabase } from "../../utils/supabase";

interface ReportRequest {
  id: string;
  reportType: string;
  requestedBy: string;
  dueDate: string | null;
  instructions: string;
  submitted: boolean;
}

const ALLOWED_TYPES = ["pdf", "docx", "xlsx", "csv", "txt"];
const DATABASE_FILE_TYPES: Partial<Record<string, string>> = {
  csv: "CSV",
  xlsx: "other",
};
const MAX_SIZE_MB = 25;

export async function requestsView(root: HTMLElement) {
  let requests: ReportRequest[] = [];
  let selectedId: string | null = null;
  let loadVersion = 0;

  root.innerHTML = /*html*/ `
    <section class="split-page" aria-labelledby="requests-title">
      <h2 id="requests-title">Requests</h2>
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

  const status = root.querySelector<HTMLParagraphElement>(".requests-status")!;
  const list = root.querySelector<HTMLDivElement>("#request-list")!;
  const card = root.querySelector<HTMLElement>("#submission-card")!;

  async function refreshRequests() {
    const version = ++loadVersion;
    try {
      const loaded = await getRequests();
      if (!root.isConnected || version !== loadVersion) return;

      const knownIds = new Set(requests.map((request) => request.id));
      const added = loaded.filter(
        (request) => !request.submitted && !knownIds.has(request.id),
      );
      requests = [...added, ...requests];
      status.hidden = true;

      // Keep the selected request and any file or notes the employee is working on.
      const firstSelection = selectedId === null && requests.length > 0;
      if (firstSelection) selectedId = requests[0].id;
      renderList();
      if (firstSelection) void renderForm();
    } catch (err) {
      console.error("Failed to load requests:", err);
      if (root.isConnected && version === loadVersion && !status.hidden) {
        status.textContent = "Unable to load report requests.";
      }
    }
  }

  root.addEventListener(requestUpdateEvent, () => void refreshRequests());
  void refreshRequests();

  function renderList() {
    const pendingRequests = requests.filter((request) => !request.submitted);
    if (pendingRequests.length === 0) {
      list.innerHTML = `<p class="requests-status" role="status">No report requests awaiting submission.</p>`;
      return;
    }

    list.innerHTML = pendingRequests
      .map(
        (r) => /*html*/ `
      <button class="request-card-btn ${r.id === selectedId ? "selected" : ""}" data-id="${escapeHtml(r.id)}">
        ${ReportCard(
          escapeHtml(r.reportType),
          "request",
          true,
          escapeHtml(r.requestedBy),
          r.dueDate ? new Date(r.dueDate) : null,
        )}
      </button>
    `,
      )
      .join("");

    list
      .querySelectorAll<HTMLButtonElement>(".request-card-btn")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          selectedId = btn.dataset.id ?? null;
          renderList();
          renderForm();
        });
      });
  }

  async function renderForm() {
    const request = requests.find((r) => r.id === selectedId);
    let requestedByName: string;

    if (!request) {
      card.innerHTML = `<p class="split-placeholder">Select a request to submit or view a report.</p>`;
      return;
    }

    if (request.submitted) {
      card.innerHTML = /*html*/ `
        <h2>Report Submission</h2>
        <p class="empty-text">${escapeHtml(request.reportType)} has been submitted.</p>
      `;
      return;
    }

    try {
      const { profile } = await loadUserDetails(request.requestedBy);
      requestedByName = `${profile.first_name} ${profile.last_name}`;
    } catch (error) {
      requestedByName = request.requestedBy;
      console.error("Could not load user details", error);
    }

    if (selectedId !== request.id || request.submitted || list.inert) return;

    card.innerHTML = /*html*/ `
      <form id="submit-form" novalidate>
        <h2>Report Submission</h2>
        <div class="review-info-section">
          <span class="review-info-text">Report: ${escapeHtml(request.reportType)}</span>
          <span class="review-info-text">Requested by: ${escapeHtml(requestedByName)}</span>
          <span class="review-info-text">Due by: ${formatDate(request.dueDate)}</span>
        </div>

        ${
          request.instructions
            ? `
          <h2>Instructions</h2>
          <p class="instructions-text">${escapeHtml(request.instructions)}</p>
        `
            : ""
        }

        <h2>Report File</h2>
        <div id="dropzone" class="dropzone" tabindex="0">
          <span class="dropzone-icon" aria-hidden="true">&#8679;</span>
          <span class="dropzone-text">Drag and drop your report here</span>
          <span>or</span>
          <button type="button" id="browse-button" class="file-button">Browse files</button>
          <span class="dropzone-types">${ALLOWED_TYPES.map((t) => t.toUpperCase()).join(", ")} · max ${MAX_SIZE_MB} MB</span>
          <input id="file-input" type="file" accept="${ALLOWED_TYPES.map((t) => "." + t).join(",")}" hidden />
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

    const form = card.querySelector<HTMLFormElement>("#submit-form")!;
    const dropzone = card.querySelector<HTMLDivElement>("#dropzone")!;
    const fileInput = card.querySelector<HTMLInputElement>("#file-input")!;
    const selectedFile = card.querySelector<HTMLDivElement>("#selected-file")!;
    const notes = card.querySelector<HTMLTextAreaElement>("#notes")!;
    const error = card.querySelector<HTMLParagraphElement>("#form-error")!;
    const submitButton =
      form.querySelector<HTMLButtonElement>("#submit-button")!;
    let chosenFile: File | null = null;

    card
      .querySelector("#browse-button")!
      .addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInput.click();
      }
    });
    fileInput.addEventListener("change", () => {
      if (fileInput.files?.[0]) pickFile(fileInput.files[0]);
    });

    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dragging");
    });
    dropzone.addEventListener("dragleave", () =>
      dropzone.classList.remove("dragging"),
    );
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragging");
      const file = e.dataTransfer?.files[0];
      if (file) pickFile(file);
    });

    card.querySelector("#cancel-button")!.addEventListener("click", () => {
      chosenFile = null;
      renderForm();
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (selectedId !== request.id || submitButton.disabled) return;
      if (!chosenFile) {
        showError("Choose a report file before submitting.");
        return;
      }

      submitButton.disabled = true;
      submitButton.textContent = "Submitting…";
      form.inert = true;
      list.inert = true;
      error.hidden = true;

      try {
        await submitReport(request.id, chosenFile, notes.value.trim() || null);
      } catch (err) {
        console.error("Report submission failed:", err);
        showError("Could not save your report submission. Please try again.");
        return;
      } finally {
        form.inert = false;
        list.inert = false;
        submitButton.disabled = false;
        submitButton.textContent = "Submit";
      }

      request.submitted = true;
      void broadcastSubmissionUpdate();
      renderList();
      renderForm();
    });

    function pickFile(file: File) {
      const ext = getFileExtension(file);
      if (!ALLOWED_TYPES.includes(ext)) {
        showError(
          `This file type isn't allowed. Use ${ALLOWED_TYPES.map((t) => t.toUpperCase()).join(", ")}.`,
        );
        return;
      }
      if (file.size > MAX_SIZE_MB * 1024 * 1024) {
        showError(`This file is over ${MAX_SIZE_MB} MB.`);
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
        .querySelector("#remove-file")!
        .addEventListener("click", () => {
          chosenFile = null;
          fileInput.value = "";
          selectedFile.innerHTML = "";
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
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDate(iso: string | null) {
  if (!iso) return "Not set";
  return new Date(iso).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function getRequests() {
  // returns an array of ReportRequest objects
  let userId = currentUser?.id;
  const requestObject = await supabase
    .from("request")
    .select(
      `
      request_id, 
      report_title, 
      created_by, 
      due_at, 
      instructions,
      request_submission (request_submission_id)
      `,
    )
    .eq("assigned_to", userId)
    .order("created_at", { ascending: false });
  const { data, error } = requestObject;
  if (error) throw error;
  let requests: ReportRequest[] = [];
  for (const request of data) {
    let submissionIdExists: boolean = false;
    if (request.request_submission.length != 0) {
      submissionIdExists = true;
    }
    let newRequest: ReportRequest = {
      id: request.request_id,
      reportType: request.report_title,
      requestedBy: request.created_by,
      dueDate: request.due_at,
      instructions: request.instructions,
      submitted: submissionIdExists,
    };
    requests.push(newRequest);
  }
  return requests;
}

async function submitReport(requestId: string, file: File, notes: string | null) {
  // Use the file row's ID in the upload path to avoid filename collisions.
  const fileId = crypto.randomUUID();
  const extension = getFileExtension(file);
  const filePath = `test_dir/${fileId}.${extension}`;
  const bucket = supabase.storage.from("report_files");

  const { error: uploadError } = await bucket.upload(filePath, file);
  if (uploadError) throw uploadError;

  try {
    const { error: fileError } = await supabase.from("file").insert({
      file_id: fileId,
      name: file.name,
      file_type: DATABASE_FILE_TYPES[extension] ?? extension,
      file_path: filePath,
      date_created: new Date(file.lastModified).toISOString().slice(0, 10),
    });
    if (fileError) throw fileError;

    const { error: submissionError, status } = await supabase
      .from("request_submission")
      .insert({ request_id: requestId, file_id: fileId, notes });
    if (!submissionError) return;

    if (status === 0 || status >= 500) {
      // Check for a saved submission if the response may have been lost.
      const { data } = await supabase
        .from("request_submission")
        .select("request_submission_id")
        .eq("file_id", fileId)
        .maybeSingle();
      if (data) return;
    }
    throw submissionError;
  } catch (err) {
    try {
      // The foreign key blocks this delete if the file is linked to a submission.
      const { error: deleteError } = await supabase
        .from("file")
        .delete()
        .eq("file_id", fileId);
      if (deleteError) throw deleteError;

      const { error: removeError } = await bucket.remove([filePath]);
      if (removeError) throw removeError;
    } catch (cleanupError) {
      console.error("Report upload cleanup failed:", cleanupError);
    }
    throw err;
  }
}

function getFileExtension(file: File) {
  return file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase();
}
