# Supabase

This directory holds the local configuration for your Supabase project, along with the migrations, functions, and seed data you add over time. Commit it to version control, but leave out local CLI state such as `.temp/` and any file with secrets, like `functions/.env`.

Run `supabase --help` to see what the CLI can do, or read the [local development guide](https://supabase.com/docs/guides/local-development).

[Supabase](https://supabase.com) is an open source Postgres development platform.

## Euler Lab

- `migrations/`: the schema. `profiles`, `projects` and `ai_usage`, with Row Level Security on every table (PRODUCT-PLAN.md §7.1).
- `tests/rls.js`: checks the policies against a **local** stack. It refuses any non-local URL.

```bash
npx supabase@3.6.0 start      # needs Docker; applies migrations/
node supabase/tests/rls.js
npx supabase@3.6.0 stop
```

Secrets never go in this folder: the `service_role` key stays in the Supabase dashboard, and later function secrets are set with `supabase secrets set`.
`config.jsonc` only drives the local stack. On the hosted project, set the site URL and redirect URLs in the dashboard.
