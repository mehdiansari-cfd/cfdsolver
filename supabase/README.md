# Supabase

This directory holds the local configuration for your Supabase project, along with the migrations, functions, and seed data you add over time. Commit it to version control, but leave out local CLI state such as `.temp/` and any file with secrets, like `functions/.env`.

Run `supabase --help` to see what the CLI can do, or read the [local development guide](https://supabase.com/docs/guides/local-development).

[Supabase](https://supabase.com) is an open source Postgres development platform.

## Euler’s Lab

- `migrations/`: the schema. `profiles`, `projects` and `ai_usage`, with Row Level Security on every table (PRODUCT-PLAN.md §7.1).
- `functions/ai-assist/`: the AI assistant's server side (PRODUCT-PLAN.md §7.2). `index.ts` checks the sign-in, the 18+ flag and the daily quota, then calls Gemini. `core.js` holds the prompts and request checks, and is shared with the browser and `test.js`.
- `tests/ai.js`: checks the function against a **local** stack, with `fake-gemini.js` standing in for Google. No key needed.
- `tests/rls.js`: checks the policies against a **local** stack. It refuses any non-local URL.

```bash
npx supabase@3.6.0 start      # needs Docker; applies migrations/
node supabase/tests/rls.js
node supabase/tests/courses.js     # courses, assignments and grading
node supabase/tests/ai.js
npx supabase@3.6.0 stop
```

Secrets never go in this folder: the `service_role` key stays in the Supabase dashboard, and later function secrets are set with `supabase secrets set`.

### AI assistant settings

| Secret | Default | |
|---|---|---|
| `GEMINI_API_KEY` | none (required) | From Google AI Studio |
| `GEMINI_MODEL` | `gemini-3.8-flash` | |
| `AI_DAILY_LIMIT` | `20` | Requests per user per UTC day |
| `AI_DAILY_LIMIT_PRO` | same as `AI_DAILY_LIMIT` | The same, for accounts whose `profiles.plan` is `pro` |

To try real answers locally, put `GEMINI_API_KEY=...` in `supabase/.env.local` (gitignored) and run
`npx supabase@3.6.0 functions serve --env-file supabase/.env.local`. On the hosted project:

```bash
npx supabase@3.6.0 db push --remote
npx supabase@3.6.0 secrets set --env-file supabase/.env.local
npx supabase@3.6.0 functions deploy ai-assist
```

Before turning the assistant on for the public, use a **paid-tier** Gemini key. Google's terms (effective 23 March 2026) allow only
paid services for apps offered in the EEA, Switzerland or the UK, and on the free tier Google may use prompts to improve its products. The privacy draft promises the paid tier.

`config.jsonc` only drives the local stack. On the hosted project, set the site URL (`https://eulerslab.vercel.app/`) and the redirect URL (`https://eulerslab.vercel.app/**`) in the dashboard.
