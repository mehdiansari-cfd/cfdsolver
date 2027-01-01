# Security

## Report a problem

Open a [GitHub issue](https://github.com/mehdiansari-cfd/eulerslab/issues) that says you found a security problem, **without the details**. We will arrange a private way to share them. Please don't test against other people's accounts or data.

Only the current version on `main` is supported.

## How the site is protected

| Area | What is in place | Checked by |
|---|---|---|
| Without an account | Simulations run in the browser. No case or result is uploaded, and links that open a case keep it after the `#`, which browsers don't send. Saving to an account or asking the AI assistant does send data. | `test.js`, code review |
| Third-party scripts | React, ReactDOM, Babel and the Supabase client are pinned to exact versions with SHA-384 integrity hashes. | `test.js` |
| Headers | Content-Security-Policy, `nosniff`, referrer, permissions and opener policies (`vercel.json`, mirrored in `_headers`). | `test.js` |
| Database | Row Level Security on every table. Logged-out visitors have no table access. Users can't change their plan, or read another user's rows. | `supabase/tests/rls.js` |
| Courses | Students can't read answer keys or write scores. The database grades. Invite codes are 48-bit random values that the instructor can reset. | `supabase/tests/courses.js` |
| AI function | Needs a signed-in user confirmed as 18 or older. Takes the daily quota before calling Gemini. Never logs questions or answers. | `supabase/tests/ai.js` |
| Untrusted input | Cases from links, files, the cloud or the AI all pass through `normalizeCase`. User text is never inserted as HTML. | `test.js`, code review |
| Secrets | The Gemini key and `service_role` key live only on the server. GitHub secret scanning and push protection are on. | History search, January 2027 |

Accounts, courses and the site's own AI service are switched off on the public site today. Their protections were tested against a local copy of the backend.

## Known limits

- The CSP allows inline scripts and `eval`, because the lab compiles its interface in the browser (no build step). It is a second line of defence here, not the main one.
- Someone who adds their own Gemini key keeps it in that browser's local storage. Anyone with access to the browser profile can read it.
- Assignment scores are for practice. A student can use the open lab in another tab.
