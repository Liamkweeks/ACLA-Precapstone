import postgres from 'npm:postgres@3.4.10';
import { getGmailAccessToken, isMailbox, sendGmailMessage } from './gmail.ts';

const db = postgres(Deno.env.get('SUPABASE_DB_URL')!, {
  max: 1,
  prepare: false,
  idle_timeout: 20,
});

const workerSecret = Deno.env.get('NOTIFICATION_WORKER_SECRET');
const from = Deno.env.get('NOTIFICATION_FROM_EMAIL')?.trim() ?? '';
const gmailCredentials = {
  clientId: Deno.env.get('GMAIL_OAUTH_CLIENT_ID')?.trim() ?? '',
  clientSecret: Deno.env.get('GMAIL_OAUTH_CLIENT_SECRET')?.trim() ?? '',
  refreshToken: Deno.env.get('GMAIL_OAUTH_REFRESH_TOKEN')?.trim() ?? '',
};
const maxAttempts = 6;
const unconfirmed = 'Gmail send started; delivery unconfirmed';

const messages = {
  'request-created': {
    subject: 'Breadcrumbs | New report request',
    text: 'A report request was assigned to you. Open Requests in Breadcrumbs to view it.',
  },
  'report-submitted': {
    subject: 'Breadcrumbs | Report submitted',
    text: 'An employee submitted a report for one of your requests. Open Approvals in Breadcrumbs to review it.',
  },
};

type EmailJob = {
  notification_id: string;
  attempts: number;
  kind: keyof typeof messages;
  email: string | null;
};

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
      case when account.email_confirmed_at is not null and
        role.role = case notification.kind when 'request-created' then 'employee' else 'manager' end
        then nullif(btrim(account.email), '') end as email
    from claimed
    join public.request_notifications as notification on notification.id = claimed.notification_id
    join auth.users as account on account.id = notification.recipient_id
    left join public.user_roles as role on role.user_id = notification.recipient_id
  `;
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
      let result: Awaited<ReturnType<typeof sendGmailMessage>> = {
        error: 'No valid confirmed email for the intended recipient',
        retryable: false,
      };
      if (job.email && isMailbox(job.email)) {
        const [started] = await db`
          update private.request_notification_emails
          set last_error = ${unconfirmed},
              next_attempt_at = greatest(next_attempt_at, now() + interval '1 minute')
          where notification_id = ${job.notification_id} and attempts = ${job.attempts}
            and failed_at is null and sent_at is null and next_attempt_at > now()
          returning notification_id
        `;
        if (!started) continue;
        result = await sendGmailMessage(
          token,
          from,
          job.email,
          job.notification_id,
          messages[job.kind],
        );
      }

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
