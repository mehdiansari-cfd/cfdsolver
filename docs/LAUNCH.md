# Launch kit

Work through this in order. Each switch can be turned off again on its own.

## 1. Before anything goes public

- [ ] A custom domain is connected: buy it, add it in Vercel (Project → Settings → Domains) and set the DNS records Vercel shows. Then replace `https://eulerslab.vercel.app/` in every page, `sitemap.xml`, `robots.txt` and this file in one commit, and set the old address to redirect.
- [ ] A lawyer or adviser has read `privacy.html` and `terms.html`. Then remove the "draft" notices.
- [ ] The site is verified in Google Search Console and the sitemap is submitted (`docs/SEO.md`).
- [ ] `main` is protected and requires the `node-tests` check (GitHub → Settings → Branches).
- [x] The repository's About link points to `https://eulerslab.vercel.app/`.
- [ ] Private vulnerability reporting is on (GitHub → Settings → Advanced Security). Then update `SECURITY.md`.
- [ ] The iPhone and Mac check below is done.

### iPhone and Mac check (10 minutes, Safari)

1. Open the start page. The density curve moves and nothing scrolls sideways.
2. Open the lab. A result appears within about 10 seconds.
3. Tap **Parameters**, choose **Lax**. The panel closes and the plots change.
4. Drag sideways on a plot: values appear. Drag up and down: the page scrolls.
5. Tap a number field. The page must not zoom in.
6. Open **Nozzle**, **Facility** and **2D field**. Each one finishes.
7. Switch to dark in Settings. Text stays readable everywhere.
8. Open `practice.html?m=sod` and answer question 1 with `0.303`. It says "Right."

Note the phone model and iOS version with anything that fails.

## 2. Switch on accounts

1. Create a Supabase project in the region you want. Put that region and the backup period into `privacy.html`.
2. Authentication → URL configuration: site URL `https://eulerslab.vercel.app/`, redirect URL `https://eulerslab.vercel.app/**`. Nothing else.
3. Authentication → SMTP: use your own mail provider. Supabase's built-in email is for testing only.
4. Turn on backups.
5. Apply the schema:
   ```bash
   npx supabase@3.6.0 link
   npx supabase@3.6.0 db push --remote
   ```
6. In **one** commit: set `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `ACCOUNTS_ENABLED: true` in `config.js`, add that exact Supabase origin to `connect-src` in both `vercel.json` and `_headers`, and bump `config.js?v=`.
7. On the live site: sign up with two addresses, save a project in each, and check neither can open the other's `?project=` link. Create a course, join it, answer a question, export your data, delete both accounts.

**Switch off:** set `ACCOUNTS_ENABLED: false` and deploy. The lab keeps working and saved data stays in the database.

## 3. Switch on the AI assistant

Accounts must be on first.

1. Get a **paid-tier** Gemini key and set a spending limit in Google's console.
2. Put it in `supabase/.env.local` (never commit it), then:
   ```bash
   npx supabase@3.6.0 secrets set --env-file supabase/.env.local
   npx supabase@3.6.0 functions deploy ai-assist
   ```
3. Set `AI_ENABLED: true` in `config.js`, and bump its `?v=`.
4. On the live site: ask for an explanation, a setup and a hint. Read the answers critically; the real model has not been tested yet.

**Switch off:** set `AI_ENABLED: false` and deploy. In a hurry, remove the key: `npx supabase@3.6.0 secrets unset GEMINI_API_KEY`.

## 4. Soft launch

Send to 5–10 people you know, including two instructors. Wait a week and fix what they report.

> Hi, I've built a free compressible-flow lab that runs in the browser: shock tubes, nozzles and a shock-tube design tool, plotted against exact solutions. Could you try one case you know well and tell me if anything is wrong or confusing? https://eulerslab.vercel.app/
>
> If you teach, there are three ready-made exercises here: https://eulerslab.vercel.app/teach.html

## 5. Public post

> **Euler’s Lab: a compressible-flow solver in a web page**
>
> I wrote a second-order finite-volume Euler solver in plain JavaScript. It runs shock tubes (including real gases and two gases), quasi-1D nozzles, reflected-shock tube design and 2D problems, with nothing to install.
>
> The part I care about most is checking: 1D results are plotted against the exact solution, there is an order-of-accuracy and GCI tool, and the nozzle solver is compared with the Sajben diffuser experiment. With a boundary-layer correction the weak shock lands at 1.54 H*, against a measured 1.35–1.49. The strong case separates, which the model can't handle, and the page says so.
>
> Limits: no viscosity in the time-marching solvers, frozen gas composition (fine to about 2500 K), 2D is ideal gas only.
>
> Lab: https://eulerslab.vercel.app/
> Code (MIT): https://github.com/mehdiansari-cfd/eulerslab
>
> I'd like to hear about wrong numbers most of all.

Places that fit: r/CFD, CFD Online forums, LinkedIn, Hacker News ("Show HN"). Read each site's self-promotion rules first.

## 6. Before charging money (Phase 6)

- [ ] Move off Vercel's free plan, which is for non-commercial use, or change host.
- [ ] Decide the price, what Pro includes, and the refund policy. Update the terms.
- [ ] Open a Stripe or Razorpay account. Take advice on tax and invoices where you live.
