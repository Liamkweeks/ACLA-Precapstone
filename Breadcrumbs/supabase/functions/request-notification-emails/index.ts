import postgres from 'npm:postgres@3.4.10';
import { getGmailAccessToken, isMailbox, sendGmailMessage } from './gmail.ts';
import type { Attachment } from './gmail.ts';

const db = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
  max: 1,
  prepare: false,
  idle_timeout: 20,
});

const workerSecret = Deno.env.get('NOTIFICATION_WORKER_SECRET');
const storageUrl = Deno.env.get('SUPABASE_URL');
const storageKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const from = Deno.env.get('NOTIFICATION_FROM_EMAIL')?.trim() ?? '';
const gmailCredentials = {
  clientId: Deno.env.get('GMAIL_OAUTH_CLIENT_ID')?.trim() ?? '',
  clientSecret: Deno.env.get('GMAIL_OAUTH_CLIENT_SECRET')?.trim() ?? '',
  refreshToken: Deno.env.get('GMAIL_OAUTH_REFRESH_TOKEN')?.trim() ?? '',
};
const maxAttempts = 6;
const maxAttachmentBytes = 25 * 1024 * 1024;
const unconfirmed = 'Gmail send started; delivery unconfirmed';

const messages = {
  'request-created': {
    heading: 'A report request was assigned to you.',
    action: 'Open Requests in Breadcrumbs to view the request.',
  },
  'report-submitted': {
    heading: 'An employee submitted a report for one of your requests.',
    action: 'Open Approvals in Breadcrumbs to review the submission.',
  },
  'report-reviewed': {
    heading: 'Your report was reviewed.',
    action: 'Open Reports in Breadcrumbs to view the decision.',
  },
};

type EmailJob = {
  notification_id: string;
  attempts: number;
  kind: keyof typeof messages;
  email: string | null;
  report_title: string | null;
  instructions: string | null;
  due_date: string | null;
  requested_by: string | null;
  submitted_by: string | null;
  submitted_at: string | null;
  notes: string | null;
  file_name: string | null;
  file_path: string | null;
  review_status: 'Approved' | 'Rejected' | null;
  reviewer_notes: string | null;
};

type AttachmentResult =
  | { attachment: Attachment }
  | { notice: string }
  | { error: string; retryable: true };

async function getAttachment(job: EmailJob): Promise<AttachmentResult> {
  const unavailable = {
    notice:
      'The attachment is unavailable by email. You can review the submission in Breadcrumbs.',
  };
  const oversized = {
    notice:
      'The attachment is too large to email. You can open it in Breadcrumbs.',
  };
  const path = job.file_path?.split('/');
  if (
    !path ||
    path.some((segment) => !segment || segment === '.' || segment === '..')
  ) {
    return unavailable;
  }
  if (!storageUrl || !storageKey) {
    return {
      error: 'Report attachment storage is not configured',
      retryable: true,
    };
  }

  try {
    const object = path.map(encodeURIComponent).join('/');
    const response = await fetch(
      new URL(
        `/storage/v1/object/authenticated/report_files/${object}`,
        storageUrl,
      ),
      {
        headers: { apikey: storageKey, Authorization: `Bearer ${storageKey}` },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404) return unavailable;
      return {
        error: `Report attachment storage HTTP ${response.status}`,
        retryable: true,
      };
    }
    if (Number(response.headers.get('content-length')) > maxAttachmentBytes) {
      await response.body?.cancel();
      return oversized;
    }
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > maxAttachmentBytes) return oversized;

    const name = job.file_name?.replace(/[\r\n/\\]+/g, '_').trim() || 'Report';
    return { attachment: { name, bytes } };
  } catch {
    return { error: 'Could not download report attachment', retryable: true };
  }
}

function reportMessage(job: EmailJob) {
  const { heading, action } = messages[job.kind];
  const subject = job.report_title?.trim() || 'Untitled report';
  const details = [
    `Report: ${subject}`,
    job.review_status && `Decision: ${job.review_status}`,
    job.kind === 'request-created' &&
      job.requested_by &&
      `Requested by: ${job.requested_by}`,
    job.due_date && `Due date: ${job.due_date}`,
    job.submitted_by && `Submitted by: ${job.submitted_by}`,
    job.submitted_at && `Submitted at: ${job.submitted_at}`,
    job.file_name && `File: ${job.file_name}`,
  ]
    .filter(Boolean)
    .join('\n');

  const text = [
    heading,
    details,
    job.instructions?.trim() &&
      `Request instructions:\n${job.instructions.trim()}`,
    job.notes?.trim() && `Submission notes:\n${job.notes.trim()}`,
    job.reviewer_notes?.trim() &&
      `Reviewer notes:\n${job.reviewer_notes.trim()}`,
    action,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { subject, text };
}

async function claimEmails() {
  // A worker can stop after Gmail accepted an email and before the database recorded it.
  await db`
    update private.request_notification_emails
    set failed_at = now(), last_error = coalesce(last_error, 'Retry limit reached')
    where sent_at is null and failed_at is null and next_attempt_at <= now()
      and (attempts >= ${maxAttempts} or last_error = ${unconfirmed})
  `;

  return db<EmailJob[]>`
    with due as (
      select notification_id
      from private.request_notification_emails
      where sent_at is null and failed_at is null and next_attempt_at <= now()
        and attempts < ${maxAttempts}
        and last_error is distinct from ${unconfirmed}
      order by next_attempt_at, notification_id
      limit 5 for update skip locked
    ), claimed as (
      update private.request_notification_emails as job
      set attempts = job.attempts + 1,
          first_attempt_at = coalesce(job.first_attempt_at, now()),
          next_attempt_at = now() + make_interval(mins => 1 << job.attempts)
      from due
      where job.notification_id = due.notification_id
      returning job.notification_id, job.attempts
    )
    select claimed.*, notification.kind,
      case when account.email_confirmed_at is not null and (
        (notification.kind = 'request-created' and role.role = 'employee'
          and report.assigned_to = account.id)
        or (notification.kind = 'report-submitted' and role.role = 'manager'
          and report.created_by = account.id and submission.request_submission_id is not null)
        or (notification.kind = 'report-reviewed' and role.role = 'employee'
          and report.assigned_to = account.id and review.submission_review_id is not null)
      ) then nullif(btrim(account.email), '') end as email,
      report.report_title, report.instructions,
      (report.due_at at time zone 'UTC')::date::text as due_date,
      nullif(btrim(concat_ws(' ', requester.first_name, requester.last_name)), '') as requested_by,
      nullif(btrim(concat_ws(' ', submitter.first_name, submitter.last_name)), '') as submitted_by,
      submission.submitted_at::text, submission.notes, submitted_file.name as file_name,
      uploaded_object.name as file_path, review.review_status, review.reviewer_notes
    from claimed
    join public.request_notifications as notification on notification.id = claimed.notification_id
    join auth.users as account on account.id = notification.recipient_id
    join public.request as report on report.request_id = notification.request_id
    left join public.user_roles as role on role.user_id = notification.recipient_id
    left join public.profiles as requester on requester.user_id = report.created_by
    left join public.request_submission as submission
      on notification.kind in ('report-submitted', 'report-reviewed')
      and submission.request_submission_id = notification.submission_id
      and submission.request_id = report.request_id
    left join public.submission_review as review
      on notification.kind = 'report-reviewed'
      and review.request_submission_id = submission.request_submission_id
      and review.review_status in ('Approved', 'Rejected')
      and review.reviewer_id = report.created_by
    left join public.profiles as submitter
      on submission.request_submission_id is not null and submitter.user_id = report.assigned_to
    left join public.file as submitted_file on submitted_file.file_id = submission.file_id
    left join storage.objects as uploaded_object
      on notification.kind = 'report-submitted'
      and uploaded_object.bucket_id = 'report_files' and uploaded_object.name = submitted_file.file_path
      and uploaded_object.owner_id = report.assigned_to::text
  `;
}

async function sendEmail(token: string, job: EmailJob) {
  if (!job.email || !isMailbox(job.email)) {
    return {
      error: 'No valid confirmed email for the intended recipient',
      retryable: false,
    };
  }

  const message: ReturnType<typeof reportMessage> & {
    attachment?: Attachment;
  } = reportMessage(job);
  if (job.kind === 'report-submitted') {
    const file = await getAttachment(job);
    if ('error' in file) return file;
    if ('attachment' in file) message.attachment = file.attachment;
    else message.text += `\n\n${file.notice}`;
  }

  const [started] = await db`
    update private.request_notification_emails
    set last_error = ${unconfirmed},
        next_attempt_at = greatest(next_attempt_at, now() + interval '1 minute')
    where notification_id = ${job.notification_id} and attempts = ${job.attempts}
      and failed_at is null and sent_at is null and next_attempt_at > now()
    returning notification_id
  `;
  if (!started) return null;
  return sendGmailMessage(token, from, job.email, job.notification_id, message);
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }
  if (
    !workerSecret ||
    request.headers.get('X-Notification-Secret') !== workerSecret
  ) {
    return new Response('Unauthorized', { status: 401 });
  }
  if (
    !isMailbox(from) ||
    Object.values(gmailCredentials).some((value) => !value)
  ) {
    return new Response('Email delivery is not configured', { status: 503 });
  }

  try {
    const [ready] = await db`
      select 1 from private.request_notification_emails
      where sent_at is null and failed_at is null and next_attempt_at <= now()
      limit 1
    `;
    if (!ready) return Response.json({ processed: 0, sent: 0 });

    let token: string;
    try {
      token = await getGmailAccessToken(gmailCredentials);
    } catch (error) {
      console.error(
        'Could not authorize Gmail',
        error instanceof Error ? error.name : undefined,
      );
      return new Response('Could not authorize Gmail', { status: 503 });
    }

    const jobs = await claimEmails();
    let sent = 0;
    for (const job of jobs) {
      const result = await sendEmail(token, job);
      if (!result) continue;
      const { error, retryable } = result;
      const exhausted = !retryable || job.attempts >= maxAttempts;
      await db`
        update private.request_notification_emails
        set sent_at = case when ${error}::text is null then now() else sent_at end,
            failed_at = case when ${error}::text is not null and ${exhausted} then now() else failed_at end,
            last_error = ${error}
        where notification_id = ${job.notification_id} and attempts = ${job.attempts} and failed_at is null
      `;
      if (!error) sent++;
    }
    return Response.json({ processed: jobs.length, sent });
  } catch (error) {
    console.error(
      'Could not process notification emails',
      error instanceof Error ? error.name : undefined,
    );
    return new Response('Could not process notification emails', {
      status: 500,
    });
  }
});
