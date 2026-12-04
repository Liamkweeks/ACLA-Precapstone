# User administration

Breadcrumbs stores one role per user in `public.user_roles`. The `admin` role grants access to **Administration**. The other roles are `employee`, `manager`, and `auditor`.

## Administration Edge Function

`admin-accounts` is a server-side TypeScript HTTP handler that Supabase runs in its Deno-based Edge Runtime. The Administration page calls it through `supabase.functions.invoke('admin-accounts')`. The handler verifies the request’s access token, checks the caller’s current `admin` role in PostgreSQL, and returns a JSON response. [Page source](../src/ui/screens/adminPage.ts) · [Function source](functions/admin-accounts/index.ts)

- `list` loads Auth accounts with their profiles, roles, and manager assignments.
- `create` creates a Supabase Auth account and saves its profile and role. New Employee accounts require a manager, which the handler writes in the initial employee insert.
- `details` updates the profile, role, and manager assignment in PostgreSQL.
- `sign-in` updates the account’s email or password through Supabase Auth.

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

Apply `migrations/20261202000300_global_report_tags.sql` after the role and manager report migrations. Managers maintain the shared tag catalog. Employees and managers can apply or remove tags on reports visible to them under the existing request policies. Renaming or deleting a tag updates its report and file associations.

The migration imports each existing nonblank request tag value as one tag because the old field had no delimiter. It preserves the original text column and all existing tag names. New report tags are stored in `request_tags`.

If New Request reports that the server couldn’t find the request submission function, check it in the Supabase SQL Editor.

```sql
SELECT to_regprocedure('public.create_tagged_request(text,uuid,text,text[])');
```

A `NULL` result means the expected function is missing. Check whether the shared report tags migration has been applied. If the expected function exists and submission still gives `PGRST202`, run `NOTIFY pgrst, 'reload schema';` and retry. [PostgREST schema cache](https://docs.postgrest.org/en/stable/references/schema_cache.html#schema-cache-reloading)

## Deployed access rules snapshot

[`rls-audit.csv`](rls-audit.csv) records the Supabase SQL Editor export supplied for the Administration review. It includes all tables in the export, their owners, table grants, RLS flags, and policy expressions. Rows with `null` policy fields record tables without a policy. The CSV is a point-in-time reference for comparing future access changes.
