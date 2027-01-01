# PRODUCT-PLAN.md: Euler’s Lab, from repo to public website

> **For a Claude Code session in `mehdiansari-cfd/eulerslab`.**
> Put this file in the repo root next to `CLAUDE.md`. Start the session with:
>
> *"Read CLAUDE.md and PRODUCT-PLAN.md. Work on Phase 0 only. Show me a plan, wait for my approval, then make one commit per task."*
>
> Work through the plan **one phase at a time**. Each phase ends with a working, deployable site. Don't start a phase until the one before it is merged and live.

---

## 1. What we are building and why

**Euler’s Lab** is a free, browser-based gas-dynamics lab for **students and instructors**. Paid **Pro** features come later on top of it.

- **The problem.** Students learn shocks, expansion fans and nozzle flow from equations and static textbook plots. Instructors patch the gaps with MATLAB scripts and old Java applets. Small labs and new groups plan shock-tube runs with spreadsheets or a grad student's script, which leaves when that student does.
- **What we offer.** Validated compressible-flow physics that runs instantly in the browser with nothing to install: shock tube, nozzle, shock-tube facility designer, 2D flows and verification. It comes with worked tutorials, assignable exercises and an AI tutor that explains results.
- **Why trust us over a chatbot's script.** Every result is checked against exact solutions and the NPARC Sajben experiment, with grid-convergence error bands and 27 automated tests (see README → Validation). The pitch is *"numbers you can trust and cite."*

**Primary users.** Students: free, and our growth engine. Instructors: assign modules, possibly paid later. Small research groups: the facility designer, saved projects and reports.

**Business model (later, not now).** Freemium. The solver stays free forever. Pro adds the AI assistant, cloud-saved projects, PDF/report export, assignments and no ads. Pricing and payments are deliberately **out of scope** until Phase 6.

---

## 2. Ground rules for this work

1. **`CLAUDE.md` still applies in full.** Above all §0: buildless and dependency-free. The math files (`gas.js`, `solver.js`, `nozzle.js`, `boundary.js`, `facility.js`, `verify.js`, `solver2d.js`, `case.js`) **must not change** for website reasons. If a phase seems to need a change there, stop and ask.
2. **One flagged exception.** Accounts need the Supabase JS client. Load it **from a CDN with an exact pinned version** in one new file (`account.js`). Never add npm, a bundler or a build step. Following CLAUDE.md §0, raise this with me before adding it.
3. **Progressive enhancement.** Every page must still work when the user isn't logged in, when the backend is down, and when opened over `file://`. Accounts and AI are add-ons, never a requirement to run a simulation.
4. **Secrets never reach the browser.** The Gemini key lives only in Supabase Edge Function secrets. The Supabase URL and **anon** key are public by design (Row Level Security protects the data), so they may sit in `config.js`. Never commit the `service_role` key or any `.env` file. Add `.env*` and `supabase/.temp` to `.gitignore`.
5. **Keep `node test.js` green** after every commit. New pure logic, such as validating an AI-generated case, gets tests that use Node built-ins only.
6. **Cache-busting.** Bump `?v=YYYYMMDD` on local `.js`/`.css` links in every page that loads a changed file (CLAUDE.md §10).

---

## 3. Architecture and hosting

```
 Browser (static files, no build)
 ├─ index.html, lab.html, index2d.html      existing pages
 ├─ learn/*.html, calculators/*.html        new static SEO pages
 ├─ account.js  (supabase-js via pinned CDN) login, projects, settings
 └─ assistant.js                            AI panel UI → calls Edge Function
        │  HTTPS (user's JWT)
        ▼
 Supabase (backend as a service)
 ├─ Auth            email magic link + Google sign-in
 ├─ Postgres + RLS  profiles, projects, ai_usage (later: courses, assignments)
 ├─ Edge Functions  ai-assist  (holds GEMINI_API_KEY, rate-limits, calls Gemini)
 └─ Storage         exported reports (later)
        │
        ▼
 Google Gemini API   (free tier to start; paid tier before handling lab data)
```

| Piece | Choice | Why | Cost to start |
|---|---|---|---|
| Front-end hosting | **Cloudflare Pages** connected to the GitHub repo (GitHub Pages also works, since it already hosts the demo) | Static, auto-deploys on push, custom domain, custom headers (CSP), free analytics | Free |
| Domain | e.g. `eulerlab.app` / `eulerlab.io` (decide) | Credibility, SEO, email | ~₹800–3,000/yr |
| Backend | **Supabase** | Auth, Postgres, Edge Functions and storage in one place. Open source (Postgres), so less lock-in than Firebase | Free tier |
| AI model | **Google Gemini API**, called only from the Edge Function | Strong model with a free tier. Check the current rate limits and data-use terms: free-tier prompts may be used by Google | Free → paid |
| Fallback AI option | "Bring your own key" setting (the user pastes their own Gemini key, kept in their browser only) | Costs us nothing | Free |
| Analytics | Cloudflare Web Analytics (cookie-free) | No cookie banner needed for analytics | Free |
| Auth emails | Supabase built-in → custom SMTP (e.g. Resend) at launch | The built-in sender has low limits | Free tier |
| Payments (Phase 6) | Stripe, or Razorpay for Indian customers | Later | — |
| Ads (optional, later) | AdSense on learn pages only, never inside the lab; hidden for Pro | Low revenue, so treat as an extra | — |

---

## 4. Site map: pages and their content

| URL | Status | Content | Login? |
|---|---|---|---|
| `/` (`index.html`) | **rework** | Landing page: one-line value statement, live Sod hero (keep), the three audiences (students / instructors / labs) with a CTA each, "why trust it" strip (validation, tests, GCI), links to Learn and the Lab | No |
| `/lab.html` | **extend** | Existing 1D lab (shock tube, nozzle, facility, verify) plus: account button in the top bar, **Save to cloud / Open** next to the existing Save/Load case, **Ask AI** panel | No (save/AI need login) |
| `/index2d.html` | **extend** | Existing 2D lab with the same account bar and AI panel | No |
| `/learn/` | **new** | Index of tutorials, grouped as Basics / Shock tubes / Nozzles / Numerics | No |
| `/learn/<topic>.html` | **new** | One static HTML tutorial per search topic (list in §6). Each one: plain-text explanation, equations, a worked example with numbers, an "Open this case in the lab" button (deep link that loads a case JSON), and 2–3 self-check questions | No |
| `/calculators/` | **new** | Small single-purpose calculators built on `gas.js` (normal shock, isentropic flow, reflected shock / shock-tube equation). Each is a fast, indexable page that links into the full lab | No |
| `/validation.html` | **new** | The README's Verification & Validation section as a web page: Sajben plots, GCI table, test list. This is our trust page | No |
| `/teach.html` | **new (Phase 4)** | For instructors: ready-made modules, how to assign them, a sample syllabus mapping, "request a course pilot" contact | No |
| `/login.html` | **new** | Magic-link email + Google sign-in | — |
| `/account.html` | **new** | Profile, **Privacy settings** (training opt-in toggle, off by default), AI usage left today, optional own Gemini key, export my data, delete my account | Yes |
| `/projects.html` | **new** | List of saved cases: open in lab, rename, duplicate, delete, export JSON/CSV | Yes |
| `/pricing.html` | **later (Phase 6)** | Free vs Pro table. Until then, a "Pro is coming, join the waitlist" form | No |
| `/about.html` | **new** | Who built it, method references (Toro, Anderson, Teschner), GitHub link, how to cite (add `CITATION.cff`) | No |
| `/privacy.html`, `/terms.html` | **new** | Plain-language legal pages (§9) | No |
| `/contact.html` | **new** | Contact / feedback form (a Supabase table or a simple email link) | No |
| `/404.html` | **new** | Friendly not-found page with links | No |

All pages share `lab.css` tokens (light and dark themes), one shared header and footer (copied markup, since there's no build step), and phone layouts that follow CLAUDE.md §10.

---

## 5. How people use it (key flows)

**Student (free, no account)**
1. Finds `/learn/reflected-shock.html` on Google, reads the worked example and clicks **Open in lab**.
2. The lab loads that case, the student changes the pressure ratio and watches the waves move.
3. Optionally signs in to save the case or ask the AI tutor: *"Why did the contact surface slow down?"*

**Researcher or small lab (account; Pro later)**
1. Opens the **Facility** workspace and enters driver/driven gases, a target T₅/p₅ and lengths.
2. Uses **Design p₄** (existing `facilityDesignP4`) to hit the target Mₛ, then reads the x–t diagram, test time and what limits it.
3. Asks the AI: *"How can I get a longer test time at the same T₅?"* The answer is grounded in the current case and results.
4. **Saves to cloud**, then exports CSV/JSON (a PDF report comes later) for the lab notebook.

**Instructor (Phase 4)**
1. Picks modules (Sod, nozzle back-pressure sweep, reflected shock) on `/teach.html` and creates a course assignment.
2. Shares a link. Students run the case and answer the questions, which are auto-checked against the solver's own outputs.
3. The instructor sees completion and scores. The AI acts as a hint-only tutor in assignment mode.

---

## 6. SEO plan (built in from Phase 1)

- **Content is the strategy.** Write static HTML tutorial pages that target real searches. Start with: normal shock calculator, isentropic flow relations, Sod shock tube problem, exact Riemann solver explained, converging-diverging nozzle flow regimes, shock in a nozzle, reflected shock conditions, shock tube equation (p₄/p₁ vs Mₛ), tailored interface condition, HLLC vs Roe vs HLL, MUSCL and minmod limiter, CFL condition, grid convergence index (GCI) explained.
- **Make the pages readable by Google.** Tutorial text must be real HTML in the page, not rendered by React or Babel. The lab pages are JS-heavy, so give them a descriptive `<noscript>` block and a static intro paragraph.
- **Per page:** a unique `<title>` (≤ 60 chars) and meta description (≤ 155), one `<h1>`, a canonical URL, Open Graph and Twitter tags with a preview image, and JSON-LD (`WebApplication` on the lab, `Article`/`HowTo` on tutorials).
- **Site-wide:** `sitemap.xml`, `robots.txt`, fast load (no large images, lazy-load media), good results on phones, internal links (every tutorial ↔ related calculator ↔ lab case).
- **After launch:** add the domain to Google Search Console and submit the sitemap. Check which queries bring impressions and write more of those pages.
- **Off-site:** GitHub topics (see `docs/REPO-METADATA.md`), the README linking to the domain, short demo GIFs (`docs/CAPTURE.md`) for Reddit (r/CFD, r/AerospaceEngineering, r/EngineeringStudents), LinkedIn and engineering Discords.

---

## 7. Backend design (Supabase)

### 7.1 Tables (SQL migration files in `supabase/migrations/`)

```sql
-- profiles: one row per user, created by trigger on auth.users insert
create table profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text,
  role text check (role in ('student','instructor','researcher','other')),
  training_opt_in boolean not null default false,   -- OFF unless the user turns it on
  plan text not null default 'free',                -- 'free' | 'pro' (Phase 6)
  created_at timestamptz default now()
);

-- projects: saved cases; case_json is exactly what case.js already saves/loads
create table projects (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users on delete cascade,
  name text not null,
  workspace text not null check (workspace in ('shocktube','nozzle','facility','verify','2d')),
  case_json jsonb not null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- ai_usage: per-user daily counter for rate limiting
create table ai_usage (
  user_id uuid references auth.users on delete cascade,
  day date not null default current_date,
  count int not null default 0,
  primary key (user_id, day)
);
```

- **Row Level Security on every table.** Users can only select, insert, update or delete rows where `owner = auth.uid()` (or `id = auth.uid()` for profiles). `ai_usage` is written only by the Edge Function (service role), and users can read only their own rows.
- Phase 4 adds `courses`, `assignments` and `submissions`, with instructor/student policies.
- Account deletion removes everything through `on delete cascade`. "Export my data" returns profile + projects as JSON.

### 7.2 Edge Function `ai-assist` (`supabase/functions/ai-assist/index.ts`)

TypeScript runs on Supabase's Deno runtime. This is backend code, so it is outside the browser buildless rule, and it is deployed with the Supabase CLI.

1. Verify the user's JWT. Reject anonymous requests.
2. Check and increment `ai_usage` against the daily limit (e.g. 20/day free; configurable through an env var).
3. Receive `{ mode, question, case_json, results_summary }`. **Never send raw field arrays.** The browser sends a compact summary: key states, Mₛ, p₅, T₅, test time, regime, warnings.
4. Build the prompt from a fixed system prompt (`prompts/system.md`) plus the case and summary, then call Gemini with `GEMINI_API_KEY` from function secrets.
5. Return text. For `mode = "setup"`, return a **case JSON**. The browser then validates it with `case.js`'s existing validation before loading it, and never trusts it blindly.
6. Log only counts and timestamps. Store no prompt or answer text unless `training_opt_in = true`.

**AI modes**
- `explain` explains what happened in this run and why (waves, regime, divergence, warnings).
- `setup` turns plain English into a case: *"helium driver into argon at 5 kPa, I want T₅ ≈ 1500 K"* becomes case JSON.
- `tutor` gives hints and questions but never the final numeric answer. This is forced on in assignment mode.

**System-prompt rules.** Stay inside compressible flow. Quote numbers only from the supplied results. Say when the frozen-chemistry or inviscid assumptions make an answer unreliable (CLAUDE.md §8.15, §8.16). Never invent experimental data.

### 7.3 Local development

- `supabase/config.toml`, `supabase/migrations/`, `supabase/functions/`, all committed.
- `supabase/.env.local` for `GEMINI_API_KEY` during local function testing, **gitignored**. Put it in production with `supabase secrets set GEMINI_API_KEY=...`.
- `config.js` (committed) holds `SUPABASE_URL` and `SUPABASE_ANON_KEY` (public by design), plus `AI_ENABLED` / `ACCOUNTS_ENABLED` flags so the static site can turn the features off.

---

## 8. Changes to the existing repo, file by file

| File | Change |
|---|---|
| `index.html` | Rework into the landing page (§4). Keep the live Sod hero. Add the shared header/footer, meta tags and JSON-LD |
| `lab.html`, `index2d.html` | Add the shared header with an account button; load `config.js`, `account.js`, `assistant.js` (after the existing scripts, keeping their order); add **Save to cloud / Open from cloud** next to the existing case buttons; add the **Ask AI** side panel; add meta tags and `<noscript>` text; support `?case=<url-or-project-id>` deep links |
| `labui.js` | Add UI-only components: `AccountButton`, `AssistantPanel` (chat-style, with Explain / Set up / Tutor tabs), `CloudCaseDialog`. No math here |
| `lab.css` | Styles for the new components and the content pages (article typography, callouts, tables), with both themes |
| `case.js` | **No physics changes.** Only add a pure `summarizeResults(result)` helper if one doesn't exist, which builds the compact AI summary, plus tests for it. Ask first |
| **new** `config.js` | Public config and feature flags |
| **new** `account.js` | Supabase client (pinned CDN), login/logout, session state, projects CRUD, settings. It is the **only** file that talks to Supabase tables |
| **new** `assistant.js` | Calls `ai-assist`, handles errors and rate limits; "bring your own key" mode calls Gemini directly using a key kept in `localStorage` (warn the user that it stays in this browser) |
| **new** `learn/`, `calculators/` | Static content pages (§4, §6) |
| **new** `validation.html`, `about.html`, `teach.html`, `login.html`, `account.html`, `projects.html`, `privacy.html`, `terms.html`, `contact.html`, `404.html` | See §4 |
| **new** `sitemap.xml`, `robots.txt`, `CITATION.cff`, `_headers` (Cloudflare: CSP, cache rules) | SEO, citation and security |
| **new** `supabase/` | Migrations, `ai-assist` function, prompts |
| `test.js` | Add tests for any new pure helpers and for validating AI-shaped case JSON (malformed / out-of-range inputs must be rejected) |
| `CLAUDE.md` | Add a short §13 "Website layer" describing the new files, the Supabase exception and the secret-handling rules |
| `README.md` | Point to the domain; add a short "Hosted version" section |
| `.gitignore` | `.env*`, `supabase/.temp`, `supabase/.branches` |

---

## 9. Legal and privacy (before public launch)

> Mehdi is not a lawyer, and neither is this plan. Get the final privacy policy and terms reviewed before launch.

- **Privacy policy in plain language.** Cover what we collect (email, saved cases, AI usage counts), why, where it is stored (Supabase region), who processes it (Supabase, Google Gemini, Cloudflare), how long we keep it, and how to export or delete it.
- **Training consent is opt-in.** The toggle in `/account.html` is **off by default**, can be changed any time, and explains plainly what turning it on means. Nothing is used for training while it is off.
- **Tell users AI prompts go to Google**, and that on the free API tier Google may use them. Move to the paid Gemini tier before encouraging labs to send research data.
- **Laws to check:** India's DPDP Act 2023 and its Rules, and the EU GDPR (any EU visitor). Note DPDP's stricter rules for users under 18: require users to confirm they are 18+, or handle parental consent.
- **Terms of use:** results are educational and preliminary-design estimates, "as is", with no warranty for safety-critical use. Users must not upload confidential data while training is on. Acceptable use and AI fair-use limits apply.
- **Cookies:** auth uses local storage and session cookies only, and analytics are cookie-free. Adding AdSense later **would** require a consent banner.
- **Licences:** the code is MIT (already there). Check the NPARC data attribution and the NASA-7 polynomial source citations on `/validation.html` and `/about.html`.

---

## 10. Phased roadmap

Each phase is one or more PRs, ends with `node test.js` green, is checked in a desktop and a phone browser, and is deployed.

**Phase 0: Prep (no visible change)**
- Connect the repo to Cloudflare Pages (or confirm GitHub Pages), with a preview deploy per PR.
- Add `config.js` with features off, the `.gitignore` entries, `_headers` and `404.html`.
- Extract the shared header/footer markup and the content-page styles into `lab.css`.
- Update CLAUDE.md §13.

**Phase 1: Public site and SEO (still no backend)**
- New landing page, `validation.html`, `about.html`, `privacy.html` (draft), `terms.html` (draft), `contact.html`.
- `learn/` with the first **5 tutorials** and `calculators/` with **3 calculators**, each deep-linking into the lab via `?case=`.
- Meta tags, JSON-LD, sitemap, robots, `CITATION.cff`. Buy the domain and set up Search Console.
- Record the GIFs from `docs/CAPTURE.md` for the landing page and README.

**Phase 2: Accounts and saved projects**
- Supabase project, migrations and RLS, then `account.js`, `login.html`, `account.html`, `projects.html`.
- Save/Open to cloud in both labs. Settings: training opt-in (off), export data, delete account.
- Test RLS by confirming user A cannot read user B's projects (scripted check against a local Supabase).

**Phase 3: AI assistant**
- `ai-assist` Edge Function with rate limits, then `assistant.js` and `AssistantPanel`.
- Build the modes in order: `explain` → `setup` (validated through `case.js`) → `tutor`.
- "Bring your own key" option. AI is off when `AI_ENABLED=false`.

**Phase 4: Teaching features**
- `teach.html`, courses/assignments/submissions tables, an assignment link flow and auto-checked questions against solver outputs.
- Pilot it free with 2–3 instructors (cold email + demo link) and collect feedback and testimonials.

**Phase 5: Pre-launch QA and legal**
- Cross-browser check (Chrome, Firefox, Safari, phones), Lighthouse (performance, accessibility and SEO ≥ 90), basic accessibility (keyboard, contrast).
- Security check: no secrets in the repo, RLS on every table, CSP headers, rate limits enforced, and the function rejects unauthenticated calls.
- Legal review of privacy and terms. Switch auth emails to custom SMTP. Set up backups (Supabase plan).
- Soft launch to a small group, then a public launch post.
- **Done (January 2027):** accessibility, speed, Firefox and security checks, plus a redesign. The rest of this list needs the site owner: see `docs/LAUNCH.md`.

**Phase 6: Monetisation (later)**
- Pricing page, Stripe/Razorpay checkout, `plan = 'pro'` gating (AI limits, PDF reports, assignments, no ads), and optionally AdSense on learn pages for free users only.
- **Built so far (January 2027):** a printable report (free), an AI limit that follows the plan on the server, and a draft plans page that nothing links to. **Waiting for decisions:** price, what Pro includes, payment provider, refund policy and paid hosting (`docs/LAUNCH.md`, part 6).

---

## 11. Open decisions for Mehdi

1. Name: **Euler’s Lab** (decided January 2027, to match `eulerslab.vercel.app`). Domain: still to buy.
2. ~~Front-end host~~ **Decided (January 2027): Vercel**, at `eulerslab.vercel.app`; GitHub Pages only redirects there. Its free plan is for non-commercial use, so Phase 6 needs a paid plan or another host.
3. Should Phase 1 include the 2D lab in the polish, or focus on the 1D workspaces first?
4. AI daily limit for free users (suggested: 20 requests/day), and whether to ship "bring your own key" in Phase 3.
5. Minimum age policy: 18+ only, or allow under-18 students with parental consent (more legal work)?
6. Which 5 tutorials to write first (suggested: normal shock, Sod problem, CD nozzle regimes, reflected shock, shock-tube equation).
