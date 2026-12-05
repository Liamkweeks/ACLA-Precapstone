# ACLA-Precapstone

## Run Breadcrumbs locally

Install Node.js 24 and npm. From the repository root, create `Breadcrumbs/.env.local` with the URL and publishable key from the team's Supabase project.

```dotenv
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
```

```sh
cd Breadcrumbs
npm ci
npm start
```

Breadcrumbs opens as an Electron desktop app. Sign in with a team-provided test account.

## Development account switcher

Run `npm start` from `Breadcrumbs`, sign in, and press one of the four account buttons in the sidebar. Each button signs in to the configured Supabase project and loads that account's permissions.

The default account emails are `employee@supabase.com`, `manager@supabase.com`, `auditor@supabase.com`, and `admin@supabase.com`. If a development project uses different emails, override them in `Breadcrumbs/.env.development.local` and restart the app.

```dotenv
VITE_DEV_EMPLOYEE_EMAIL=
VITE_DEV_MANAGER_EMAIL=
VITE_DEV_AUDITOR_EMAIL=
VITE_DEV_ADMIN_EMAIL=
```

