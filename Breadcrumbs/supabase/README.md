# User administration

Breadcrumbs stores one role per user in `public.user_roles`. The `admin` role grants access to **Administration**. The other roles are `employee`, `manager`, and `auditor`.

For local app setup, see [Run Breadcrumbs locally](../../README.md#run-breadcrumbs-locally). Use the team's configured Supabase project for the prototype. The migrations in this directory build on its existing schema.

## Administration Edge Function

`admin-accounts` is a server-side TypeScript HTTP handler that Supabase runs in its Deno-based Edge Runtime. The Administration page calls it through `supabase.functions.invoke('admin-accounts')`. The handler verifies the request’s access token, checks the caller’s current `admin` role in PostgreSQL, and returns a JSON response. [Page source](../src/ui/screens/adminPage.ts) · [Function source](functions/admin-accounts/index.ts)

Ordinary sign-in uses Supabase Auth directly. With pre-created manager and employee accounts, you can demo requesting, submitting, and reviewing reports without deploying `admin-accounts`. Deploy it to use the in-app **Administration** screen for managing other users.

- `list` loads Auth accounts with their profiles, roles, and manager assignments.
- `create` creates a Supabase Auth account and saves its profile and role. New Employee accounts require a manager, which the handler writes in the initial employee insert.
- `details` updates the profile, role, and manager assignment in PostgreSQL.
- `sign-in` updates the account’s email or password through Supabase Auth.

Apply [`20261207173536_allow_unassigned_employees.sql`](migrations/20261207173536_allow_unassigned_employees.sql) so an administrator can clear an employee's manager assignment when editing the account or changing its role.

The function uses the service-role key for Auth administration and a server-side database connection for SQL. Both credentials stay in the Edge Function environment. To view the deployed source or runtime logs, open **Edge Functions → admin-accounts → Code** or **Logs** in the Supabase Dashboard.

## Set up the admin function

1. Apply `migrations/20261202000000_unify_user_roles.sql` to the app's Supabase project. It adds the `admin` role and migrates users who held the legacy admin flag.
2. From the `Breadcrumbs` directory, deploy `admin-accounts` to that project.

   ```sh
   supabase functions deploy admin-accounts --remote=YOUR_PROJECT_REF --use-api
   ```

3. After deployment, remove the legacy metadata flag in the project's SQL Editor.

   ```sql
   UPDATE auth.users
   SET raw_app_meta_data = raw_app_meta_data - 'breadcrumbs_admin'
   WHERE raw_app_meta_data ? 'breadcrumbs_admin';
   ```

## Add the first admin

If the project has no admin yet, copy the existing user's UUID from **Authentication → Users**, then run this in the SQL Editor.

```sql
BEGIN;

INSERT INTO public.profiles (user_id)
VALUES ('REPLACE_WITH_AUTH_USER_UUID')
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.user_roles (user_id, role)
VALUES ('REPLACE_WITH_AUTH_USER_UUID', 'admin')
ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role;

COMMIT;
```

Sign out and back in to see **Administration**. From there, an admin can assign roles to other users.

## Shared report tags

Apply `migrations/20261202000300_global_report_tags.sql` after the role and manager report migrations. Apply `migrations/20261204092720_employees_create_shared_tags.sql` to let employees create shared tags from Reports. Managers can create, rename, and delete tags. Employees and managers can apply or remove tags on reports visible to them under the existing request policies. Renaming or deleting a tag updates its report and file associations.

The migration imports each existing nonblank request tag value as one tag because the old field had no delimiter. It preserves the original text column and all existing tag names.

In **Reports → Submit Request**, managers can add multiple tags from the shared catalog. The `create_tagged_request` function saves the request and its `request_tags` rows in one transaction. After an employee submits a file, `request_submission` links that file to the same request, so its report tags are available through the request ID.

Apply [`20261205195413_request_due_date.sql`](migrations/20261205195413_request_due_date.sql) after the shared report tags migration to support the optional due date on the New Request form.

If New Request reports that the server couldn’t find the request submission function, check both signatures in the Supabase SQL Editor. Requests with a due date use the five-argument signature.

```sql
SELECT to_regprocedure('public.create_tagged_request(text,uuid,text,text[])');
SELECT to_regprocedure('public.create_tagged_request(text,uuid,text,text[],date)');
```

A `NULL` result for the four-argument signature points to the shared report tags migration. A `NULL` result for the five-argument signature points to the due-date migration. If the expected function exists and submission still gives `PGRST202`, run `NOTIFY pgrst, 'reload schema';` and retry. [PostgREST schema cache](https://docs.postgrest.org/en/stable/references/schema_cache.html#schema-cache-reloading)

## Report submissions and approvals

Apply [`20261204091051_report_reviews_and_unique_submissions.sql`](migrations/20261204091051_report_reviews_and_unique_submissions.sql) to give each request one submission and each submission one final decision. The migration preserves existing submissions and reviews. If your project already has duplicates, resolve them before applying the migration.

Managers open attachments and record a decision for requests they created. The database records the manager, decision time, and optional notes. Apply [`20261204100617_auditor_admin_report_access.sql`](migrations/20261204100617_auditor_admin_report_access.sql) to let auditors and administrators read requests, submissions, and attached files at every report status. Breadcrumbs retrieves private attachments through authenticated Storage requests.

## Audit Log

Apply [`20261204101516_report_audit_log.sql`](migrations/20261204101516_report_audit_log.sql) after the report and tag migrations. Auditors and administrators can search and filter report activity. The migration includes existing requests, submissions, and decisions that have timestamps. It records report removals and tag changes from deployment onward. For older submissions, it uses the report's assigned employee as the submitter.

## Report notifications

To deploy notifications while deferring shared tags, run only [`20261203000000_request_notifications.sql`](migrations/20261203000000_request_notifications.sql) in the Supabase SQL Editor. It works with the original request and submission tables. Leave `20261202000300_global_report_tags.sql` pending. A `supabase db push` can apply other pending migrations, including shared tags. If you track deployments with the CLI, record version `20261203000000` as applied after the SQL succeeds. [Supabase migration tracking](https://supabase.com/docs/guides/deployment/database-migrations)

A new request alerts the assigned employee, and a report submission by that employee alerts the manager who created the request. Final approval or rejection alerts the assigned employee, who can open the decision and reviewer notes from the alert or from Reports. Deploy the updated worker and apply [`20261205200659_employee_review_notifications.sql`](migrations/20261205200659_employee_review_notifications.sql) after the notifications and report reviews migrations to enable decision alerts for future reviews. The app shows unread alerts at sign-in and refreshes them through Realtime and polling. Opening or dismissing an alert marks it as read across sessions.

The database queues an email alongside each in-app alert. The worker sends through the Gmail API to the recipient's confirmed Supabase Auth email. Notification emails use the report title as the subject and include the request instructions and due date when available. Submission emails include the submission notes and attach the file from the private `report_files` bucket when available. When the attachment is unavailable or exceeds the email size limit, the message directs the recipient to the submission in Breadcrumbs. Decision emails include the result and any reviewer notes. [Gmail sending API](https://developers.google.com/workspace/gmail/api/guides/sending)

### Enable email delivery

1. In a Google Cloud project, enable the Gmail API. In **Google Auth Platform**, configure the consent screen and create a **Web application** OAuth client with `https://developers.google.com/oauthplayground` as an authorized redirect URI. For a personal Gmail account and an app in **Testing**, choose **External** and add that Gmail address under **Test users**. [Google OAuth client setup](https://developers.google.com/identity/protocols/oauth2/web-server#creatingcred)
2. In [Google's OAuth 2.0 Playground](https://developers.google.com/oauthplayground/), open the settings gear, choose **Use your own OAuth credentials**, and enter that client ID and secret. Authorize `https://www.googleapis.com/auth/gmail.send` while signed in as the sender. Click **Exchange authorization code for tokens** and copy the **Refresh token**. External Google OAuth apps in **Testing** get refresh tokens that expire after seven days. Use this setup for a short demo and review Google's publishing and verification requirements for ongoing use. [Google refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)
3. As a Supabase Owner or Administrator, add these values in **Edge Functions → Secrets**. `SUPABASE_DB_URL` is supplied by Supabase. [Supabase production secrets](https://supabase.com/docs/guides/functions/secrets#production-secrets)

   | Secret name                  | Value                                                                                                           |
   | ---------------------------- | --------------------------------------------------------------------------------------------------------------- |
   | `GMAIL_OAUTH_CLIENT_ID`      | The client ID from Google Cloud.                                                                                |
   | `GMAIL_OAUTH_CLIENT_SECRET`  | The client secret from the same Google OAuth client.                                                            |
   | `GMAIL_OAUTH_REFRESH_TOKEN`  | The **Refresh token** from the OAuth Playground.                                                                |
   | `NOTIFICATION_FROM_EMAIL`    | The bare Gmail address that approved access, such as `your-account@gmail.com`.                                  |
   | `NOTIFICATION_WORKER_SECRET` | The existing `notification_worker_secret` value from Supabase Vault, or a long random secret for a new project. |

4. Deploy the worker from `Breadcrumbs`.

   ```sh
   supabase functions deploy request-notification-emails --project-ref YOUR_PROJECT_REF --use-api
   ```

5. If the `request-notification-emails` job already exists, switch it to **Active** in **Cron → Jobs** after the secrets are saved. For a new project, enable Supabase Cron and `pg_net`. Add `notification_project_url` and `notification_worker_secret` to Vault with the project URL and the same worker secret used in Edge Function Secrets. Then run this SQL to check the queue every minute. [Scheduling Edge Functions](https://supabase.com/docs/guides/functions/schedule-functions)

   ```sql
   SELECT cron.schedule('request-notification-emails', '* * * * *', $$
     SELECT net.http_post(
       url := (SELECT decrypted_secret FROM vault.decrypted_secrets
               WHERE name = 'notification_project_url') || '/functions/v1/request-notification-emails',
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'X-Notification-Secret', (SELECT decrypted_secret FROM vault.decrypted_secrets
                                   WHERE name = 'notification_worker_secret')
       ),
       body := '{}'::jsonb,
       timeout_milliseconds := 40000
     );
   $$);
   ```

Test by assigning a request to an employee test account with a confirmed email and checking its inbox after the next scheduled run. In `private.request_notification_emails`, `sent_at` records Gmail accepting the message. Check `last_error` and `failed_at` for failures. The worker retries temporary rejections. If a timeout or interruption leaves delivery unconfirmed, check the sender's Gmail Sent folder before retrying the job manually to avoid duplicate email.

## Deployed access rules snapshot

[`rls-audit.csv`](rls-audit.csv) records the Supabase SQL Editor export supplied for the Administration review. It includes all tables in the export, their owners, table grants, RLS flags, and policy expressions. Rows with `null` policy fields record tables without a policy. The CSV is a point-in-time reference for comparing future access changes.
