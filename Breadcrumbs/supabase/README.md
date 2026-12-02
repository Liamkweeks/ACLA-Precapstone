# User administration

Breadcrumbs stores one role per user in `public.user_roles`. The `admin` role grants access to **User Admin**. The other roles are `employee`, `manager`, and `auditor`.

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

Sign out and back in to see **User Admin**. From there, an admin can assign roles to other users.
