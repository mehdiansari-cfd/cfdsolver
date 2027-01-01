# Search and backlinks

What is set up, what the site owner has to do, and where links could come from. Nothing here has been sent or posted.

## What the site does

`test.js` fails if any of this breaks:

- Every page meant for search has one H1, headings in order, its own title (60 characters at most) and description (160 at most), a canonical address, sharing tags and schema markup.
- `sitemap.xml` lists exactly those pages. No internal link is broken.

Pages kept out of search on purpose (`noindex`): sign-in, account, projects, courses and assignments (private), practice questions (the page is empty without a `?m=` module), the plans draft, the 404 page and `docs/og-image.html`. Project notes (`*.md`) send `X-Robots-Tag: noindex`.

File names stay as they are (`learn/normal-shock.html`). They are short and readable, the site has to work from a folder with no server, and changing addresses only costs redirects.

## Search Console (site owner)

Connect the custom domain first (`docs/LAUNCH.md`, part 1); otherwise this has to be repeated.

1. Open https://search.google.com/search-console and add the site. With a custom domain, choose **Domain** and add the DNS record Google shows. On `eulerslab.vercel.app`, choose **URL prefix** and the **HTML tag** method, then put the tag in the `<head>` of `index.html` and deploy. The tag is public, not a secret.
2. Sitemaps → submit `sitemap.xml`.
3. URL inspection → test `/`, `/lab.html` and `/learn/normal-shock.html`. The lab's screenshot should show plots, not "Loading the lab…". Request indexing for each.
4. After two to four weeks, read Pages (what is indexed and why not), Performance (queries and positions) and Core Web Vitals (needs enough visitors to show anything).
5. Bing: https://www.bing.com/webmasters can import the site from Search Console.

## Backlinks

One link from a course page or a respected list is worth more than a hundred from directories. Never buy or swap links, post the same text in many places, or use link-building services.

### Ready now (an hour or two)

| Where | What to do |
|---|---|
| This repository | Set the About link to the main site. It points to the GitHub Pages copy today. |
| GitHub: `lento234/awesome-fluid-dynamics` | Pull request under "Educational" or "Finite Volume Methods". Read its `CONTRIBUTING.md` first. |
| GitHub: `djeada/Computational-Fluid-Dynamics-CFD-Resources` | Pull request in its tools or learning section. |
| Your own profiles | University page, LinkedIn, ORCID, Google Scholar, GitHub profile. |

### After the soft launch

| Where | What to offer |
|---|---|
| Instructors of gas dynamics and CFD courses | The teaching modules (`teach.html`). Write to 10–15 people whose course pages already link to calculators or applets. Many of those are old Java applets that browsers no longer run, so a working replacement helps them. |
| CFD Online | A forum post, then ask about the "CFD codes" wiki page. Its source archive takes only public-domain or GPL code, so link to this MIT project rather than uploading it. |
| r/CFD, r/AerospaceEngineering, Hacker News ("Show HN") | The post in `docs/LAUNCH.md`, part 5. One place at a time, and answer the comments. |
| MERLOT | Submit the tutorials and modules as teaching material. Check its submission rules first. |

### Slower, and the most valuable

- **A citable release.** Archive a tagged version with Zenodo to get a DOI, and add it to `CITATION.cff`.
- **Journal of Open Source Education (JOSE).** A short paper on the lab as teaching software. It needs an OSI-approved licence (MIT is one), a feature-complete tool and a statement of need. Use by a real class first makes the case much stronger.
- **Pages people cite.** The Sajben comparison (`validation.html`) and the exact Sod values (`learn/sod-shock-tube.html`) are the kind of reference others link to. Good next ones: a table of the exact solutions for all five Riemann presets, and a tutorial on Riemann solvers, which `learn/` still lacks.

### Email to an instructor (draft)

> Subject: A browser shock tube for your gas dynamics course
>
> Dear Professor [name],
>
> Your [course] page links to [tool]. I've built a free lab that covers similar ground in the browser, with nothing to install: shock tubes, nozzles and normal-shock calculators, plotted against exact solutions.
>
> There are three ready-made exercises with checked answers: https://eulerslab.vercel.app/teach.html. How it is tested, and where it stops being reliable: https://eulerslab.vercel.app/validation.html
>
> If it's useful, you're welcome to link to it or use it in class. I'd also like to hear about anything that looks wrong.
>
> [your name]

### What to track

Once a month, in Search Console: linking sites (Links → Top linking sites), pages indexed, and clicks to `learn/` and `calculators/`. Write the next page for a query that already shows impressions.
