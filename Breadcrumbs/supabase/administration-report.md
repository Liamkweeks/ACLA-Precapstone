# Administration Access Review

Breadcrumbs admins use **Administration** to find, create, and edit accounts. The `admin-accounts` Edge Function checks the caller’s current admin role before handling each action. New Employee accounts require a manager. The last admin must keep their role until another admin is assigned. A manager’s employees must be reassigned or unassigned before the manager can change roles. [Administration screen](../src/ui/screens/adminPage.ts) · [Edge Function](functions/admin-accounts/index.ts)

## Access findings

The exported RLS rules support the client’s profile and role reads. The export also shows that signed-in users can read all roles and modify profiles, submissions, reviews, and file records across accounts. Storage policies allow signed-in access without checking access to the associated report. The deployed tag rules still allow edits by all signed-in users. [RLS snapshot](rls-audit.csv) · [Tag migration](migrations/20261202000300_global_report_tags.sql)
