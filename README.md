# ACLA-Precapstone

## Development account switcher

Run `npm start` from `Breadcrumbs`, sign in, and press one of the four account buttons in the sidebar. Each button signs in to the configured Supabase project and loads that account's permissions.

The default account emails are `employee@supabase.com`, `manager@supabase.com`, `auditor@supabase.com`, and `admin@supabase.com`. If a development project uses different emails, override them in `Breadcrumbs/.env.development.local` and restart the app.

```dotenv
VITE_DEV_EMPLOYEE_EMAIL=
VITE_DEV_MANAGER_EMAIL=
VITE_DEV_AUDITOR_EMAIL=
VITE_DEV_ADMIN_EMAIL=
```

