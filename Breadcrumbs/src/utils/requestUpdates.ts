import { supabase } from "./supabase";

export const requestUpdateEvent = "employee-requests-updated";
export const submissionUpdateEvent = "manager-submissions-updated";

const topic = "request-updates";
const pollInterval = 5_000;

export function broadcastRequestUpdate() {
  return broadcastUpdate("request-created");
}

export function broadcastSubmissionUpdate() {
  return broadcastUpdate("report-submitted");
}

async function broadcastUpdate(event: string) {
  try {
    // Recipients use RLS-filtered reads. The signal carries no request or submission data.
    await supabase.channel(topic).httpSend(event, {}, { timeout: 2_000 });
  } catch {
    // Recipients can still pick up the update on their next poll.
  }
}

export function watchEmployeeRequests(userId: string, onNewRequest: () => void) {
  return watchUpdates("request-created", async () => {
    const { data, error } = await supabase
      .from("request")
      .select("request_id")
      .eq("assigned_to", userId)
      .order("created_at", { ascending: false })
      .order("request_id", { ascending: false })
      .limit(100);
    if (error) throw error;
    return data.map(({ request_id }) => request_id);
  }, onNewRequest);
}

export function watchManagerSubmissions(userId: string, onNewSubmission: () => void) {
  return watchUpdates("report-submitted", async () => {
    const { data, error } = await supabase
      .from("request_submission")
      .select("request_submission_id, request!inner(created_by)")
      .eq("request.created_by", userId)
      .order("submitted_at", { ascending: false, nullsFirst: false })
      .order("request_submission_id", { ascending: false })
      .limit(100);
    if (error) throw error;
    return data.map(({ request_submission_id }) => request_submission_id);
  }, onNewSubmission);
}

function watchUpdates(event: string, loadIds: () => Promise<string[]>, onNew: () => void) {
  const seen = new Set<string>();
  let initialized = false;
  let stopped = false;
  let checking = false;
  let checkAgain = false;

  async function check() {
    if (stopped) return;
    if (checking) {
      checkAgain = true;
      return;
    }

    checking = true;
    try {
      const ids = await loadIds();
      if (stopped) return;

      const hasNew = ids.some((id) => !seen.has(id));
      for (const id of ids) seen.add(id);
      if (initialized && hasNew) onNew();
      initialized = true;
    } catch (error) {
      console.debug("Could not check report updates:", error);
    } finally {
      checking = false;
      if (checkAgain) {
        checkAgain = false;
        void check();
      }
    }
  }

  const channel = supabase.channel(topic);
  channel.on("broadcast", { event }, () => void check());
  channel.subscribe((status) => {
    if (status === "SUBSCRIBED") void check();
  });

  const timer = window.setInterval(() => void check(), pollInterval);
  void check();

  return async () => {
    stopped = true;
    window.clearInterval(timer);
    try {
      await supabase.removeChannel(channel);
    } catch (error) {
      console.debug("Could not disconnect request updates:", error);
    }
  };
}
