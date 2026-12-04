import { supabase } from "../../utils/supabase";
import "../../styles/reports.css";
import "../../styles/auditLog.css";

const actionLabels = {
  requested: "Request sent",
  submitted: "Report submitted",
  approved: "Report approved",
  rejected: "Report rejected",
  removed: "Report removed",
  tag_added: "Tag added",
  tag_removed: "Tag removed",
  tag_renamed: "Tag renamed",
} as const;

interface AuditEvent {
  event_id: number;
  occurred_at: string;
  action: keyof typeof actionLabels;
  report_title: string;
  actor_id: string | null;
  actor_name: string | null;
  detail: string | null;
}

const pageSize = 50;
const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function auditLogView(root: HTMLElement) {
  root.innerHTML = /*html*/ `
    <section class="audit-log" aria-labelledby="audit-log-title">
      <header class="reports-header">
        <h1 class="reports-title" id="audit-log-title">Audit Log</h1>
      </header>
      <div class="reports-controls">
        <label class="reports-field" for="audit-search">
          Report name
          <input type="search" class="reports-input" id="audit-search">
        </label>
        <label class="reports-field" for="audit-action">
          Activity
          <select class="reports-input" id="audit-action">
            <option value="">All activity</option>
            ${Object.entries(actionLabels).map(([action, label]) => `<option value="${action}">${label}</option>`).join("")}
          </select>
        </label>
      </div>
      <p class="audit-log-status" role="status"></p>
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

  const search = root.querySelector<HTMLInputElement>("#audit-search")!;
  const action = root.querySelector<HTMLSelectElement>("#audit-action")!;
  const table = root.querySelector<HTMLTableElement>(".audit-log table")!;
  const list = table.tBodies[0];
  const status = root.querySelector<HTMLElement>(".audit-log-status")!;
  const more = root.querySelector<HTMLButtonElement>(".audit-log-more")!;
  let cursor: number | undefined;
  let activeRequest: AbortController | undefined;
  let searchTimer: number | undefined;

  function refresh(delay = 0) {
    activeRequest?.abort();
    window.clearTimeout(searchTimer);
    cursor = undefined;
    list.replaceChildren();
    more.hidden = true;
    status.textContent = "Loading activity…";
    searchTimer = window.setTimeout(() => void load(), delay);
  }

  async function load() {
    if (!root.isConnected) return;
    const request = new AbortController();
    activeRequest = request;
    table.setAttribute("aria-busy", "true");
    more.hidden = true;
    status.textContent = "Loading activity…";

    const title = search.value.trim();
    const query = supabase
      .from("report_audit_events")
      .select<string, AuditEvent>("event_id, occurred_at, action, report_title, actor_id, actor_name, detail")
      .order("event_id", { ascending: false })
      .limit(pageSize + 1)
      .abortSignal(request.signal);
    if (cursor !== undefined) query.lt("event_id", cursor);
    if (action.value) query.eq("action", action.value);
    if (title) query.ilike("report_title", `%${title.replace(/[\\%_]/g, "\\$&")}%`);

    const { data, error } = await query;
    if (request.signal.aborted || !root.isConnected) return;
    table.removeAttribute("aria-busy");
    if (error) {
      console.error("Could not load report activity:", error);
      status.textContent = "Could not load audit activity.";
      more.textContent = "Retry";
      more.hidden = false;
      return;
    }

    const events = data.slice(0, pageSize);
    const rows = document.createDocumentFragment();
    for (const event of events) {
      const row = document.createElement("tr");
      row.className = "reports-row";
      const time = document.createElement("time");
      time.dateTime = event.occurred_at;
      time.textContent = dateTime.format(new Date(event.occurred_at));
      row.insertCell().append(time);
      const activity = row.insertCell();
      activity.textContent = actionLabels[event.action];
      if (event.detail) {
        const detail = document.createElement("span");
        detail.className = "audit-log-detail";
        detail.textContent = event.detail;
        activity.append(detail);
      }
      row.insertCell().textContent = event.report_title;
      row.insertCell().textContent = event.actor_name || (event.actor_id ? "Unknown user" : "—");
      for (const cell of row.cells) cell.className = "reports-cell";
      rows.append(row);
    }
    list.append(rows);
    cursor = events.at(-1)?.event_id ?? cursor;
    status.textContent = list.rows.length ? "" : "No audit activity matches your filters.";
    more.textContent = "Load more";
    more.hidden = data.length <= pageSize;
  }

  search.addEventListener("input", () => refresh(250));
  action.addEventListener("change", () => refresh());
  more.addEventListener("click", () => void load());
  void load();
}
