# FindSupervisors — Plan (v2)

**Goal:** a web app that helps you find potential PhD supervisors who show signs of
active research and active funding, shows their contact email, and writes a
personal, human-sounding sponsorship email for each professor you choose.

**Cost rule:** every part uses a free tool or a free tier. Limits were checked in
December 2026.

**Architecture (v2, updated):** a local-first web app with a thin server proxy.
- The browser does CV text extraction and keeps your profile, shortlist, drafts,
  tracker, and cache in IndexedDB/localStorage. No database account is needed.
- The server (Next.js API routes, free on Vercel Hobby or Cloudflare) hides API
  keys, paces requests, caches answers, and fails over between free AI providers.
- You can add keys in the app at `/settings` (kept only in this browser) or set
  them as server environment variables. Either way works.

---

## 1. What the app does

1. You set your name and department once (profile bar). Optionally add
   publications or upload a CV.
2. You filter by university (ROR-backed), country, research area with
   subcategories (Domain → Field → Subfield → Topic), keyword, and other
   factors: recency, seniority, h-index/citations, funding signal, recruiting
   signal, funding runway.
3. Results are ranked professor cards. Each card shows activity and funding
   scores with their parts.
4. A deep-dive drawer shows: research fingerprint, recent papers with summaries
   (Semantic Scholar TLDR), funding and grants, online activity (Bluesky, GitHub,
   arXiv, lab page recruiting or sabbatical signals), email with source and
   confidence, and a "why you match" callout.
5. CV mode (optional): the CV is parsed in the browser (PDF/DOCX). You see the
   text, can scrub phone/address, then the app extracts topics, methods, and
   publications, and searches/reranks professors with reasons.
6. Email Studio: a two-step, fact-grounded draft. It cites 1–2 of the
   professor's real papers, 1–2 of your publications, and asks about funded PhD
   openings. Checks run on the draft. You edit, copy, and open it in your mail
   app. Nothing is sent automatically.
7. Tracker: shortlist → drafted → sent → replied → interview, follow-up dates,
   and a one-click follow-up email. Export as CSV/JSON.

---

## 2. Honest limits

- **No free source says "this professor has a funded PhD slot".** Funding is a
  *signal*: verified grants (NIH, NSF, UKRI, CORDIS), OpenAlex award links on
  papers, and funder mentions. A grant proves capacity, not an open seat, and
  not eligibility for your nationality. Always check end date and group page.
- **Activity score is not reply probability.** It measures public freshness and
  engagement. Raw evidence is always shown so you can judge.
- **No free API gives all professor emails.** The app uses a transparent
  waterfall and labels every result. Some professors will show "Not found".
- **Free AI tiers and privacy.** Gemini's free tier may use input to improve
  Google products outside the EEA, Switzerland, and UK, and reviewers may read
  it. Groq and OpenRouter have their own free-tier policies. CV text is sent
  only after you see it, phone/address can be removed, and it is not stored on
  a server. Choose your provider in settings.
- **Google Scholar and X/Twitter are excluded.** No free API, and scraping
  breaks their terms. The app uses OpenAlex, Semantic Scholar, ORCID, arXiv,
  PubMed, Bluesky, and GitHub.
- **No bulk sending.** Drafts only. Send 10–15 well-researched emails a week
  yourself. This keeps your reputation and avoids spam filters.
- **Free limits are real.** OpenAlex: $1/day with a free key (about 1,000
  searches or 10,000 filtered lists; single lookups free). Without a key you
  share $0.10/day per IP. The app caches and counts spend. LLM providers fall
  back in order: Gemini → Groq → OpenRouter.

---

## 3. Free tool stack

| Layer | Pick | Free allowance | Role |
|---|---|---|---|
| Scholarly spine | **OpenAlex API** (free key) | $1/day; singleton free; list $0.10/1K; search $1/1K | Professors, institutions by ROR, works, funders, awards, 4-level topic tree |
| Paper TLDRs and fallback | **Semantic Scholar Graph API** (free key optional) | ~1 req/s | TLDR summaries, abstracts, fallback recent papers |
| Grant verification | **NIH RePORTER V2**, **NSF Award Search** | Free, no key | US grants with amounts and end dates |
| Grant verification | **UKRI GtR API v3** (`/api/v3/awards`), **CORDIS search JSON** | Free, no key | UK and EU projects |
| Profile cross-check | **ORCID public API**, **PubMed E-utilities**, **arXiv** | Free | Public email, affiliation emails in papers, recent preprints |
| Online activity | **Bluesky public API**, **GitHub REST API** | No key; GitHub 60/hr | Recent posts and commits |
| Web search and page reader | **Exa** ($10/mo credit, no card) + **Jina Reader** (`r.jina.ai`, keyless 20 RPM) | Free credits | Faculty/lab page lookup, recruiting text, email extraction |
| CV text extraction | `pdfjs-dist` + `mammoth` in the browser | Free library | No upload for text extraction |
| AI | **Gemini free tier** (default), **Groq** and **OpenRouter** free models as failover | Per-provider daily caps | CV parsing, topic mapping, email drafting |
| Email finding | ORCID, PubMed papers, faculty page, **Hunter.io** (50/mo), pattern guess with DNS MX + **Mailboxlayer** (100/mo) | Free sources first | Email with confidence label |
| App | **Next.js + TypeScript + Tailwind** | Free | UI and thin API proxy |
| Storage | Browser **IndexedDB/localStorage** + JSON export | Unlimited local | Profile, cache, shortlist, drafts, tracker |
| Hosting | **Vercel Hobby** (personal) or Cloudflare Pages/Workers | Free tier | Public URL, keys in env vars |

---

## 4. Features

### 4.1 Profile bar (always visible)
Name, department, university, email, degree, target start term, target
countries, statement, keywords, and publications (title, year, venue, summary,
link). Stored in localStorage. CV upload sits next to it.

### 4.2 Search and filters
- **University:** type-ahead over OpenAlex institutions (ROR IDs, country).
- **Country:** pick one or more; resolves to top institutions in that country.
- **Specialization cascade:** Domain → Field → Subfield → Topic, built from
  OpenAlex. Plus a keyword box.
- **Other factors:** published in last 3/6/12/24 months; seniority estimate
  (early career / established / senior); minimum h-index; minimum citations;
  funding signal (any funded work, funded in last 12 months); recruiting signal
  (prioritise pages that say "open positions", "prospective students", etc.);
  sort by activity, funding, citations, newest.

### 4.3 Funding and verification engine
1. OpenAlex works: funders/awards linked to recent papers, funded years,
   last/corresponding author on funded work, author `awards_count`.
2. External grants by PI name + institution:
   - US: NIH RePORTER (project end date, award amount, active flag).
   - US: NSF Award Search (start/end, obligated amount).
   - UK: UKRI GtR v3 awards (title, funder, value, dates, status).
   - EU: CORDIS search JSON (project title, acronym, dates).
3. Funding badge, never fake precision:
   - **Verified active grant** — from a grant API, end date in the future.
   - **Recent grant history** — verified grant ended in the last 24 months, or
     OpenAlex award links on recent papers.
   - **Paper-reported funding** — funders named on recent papers only.
   - **Unknown** — nothing found (manual check still advised).
4. Show grant end date and "runway" in months. Warn when runway is under 12
   months. Show recruiting and negative lab-page text ("not accepting
   students", "on sabbatical").

### 4.4 Online activity score (0–100) — "Activity & Responsiveness Proxy"
Formula is shown in the app with each part's points and evidence:
- **Publication/preprint recency — 35:** days since last work/preprint.
- **Grant activity — 25:** active verified grant, new grant in last 12 months,
  or funded paper within 12 months.
- **Public posts — 20:** Bluesky posts within 90 days, GitHub events within
  90 days (only when the account is matched by name plus affiliation/bio).
- **Lab page freshness/recruiting — 10:** recruiting phrases or fetched official
  page; negative phrases zero it and raise a red flag.
- **Senior/corresponding author role — 10:** last or corresponding author on
  recent work.
Labels: High 70+, Medium 40–69, Low under 40. Weights are documented in
`src/lib/score.ts`.

### 4.5 Professor deep-dive drawer
Identity and links (OpenAlex, ORCID, homepage), research fingerprint (top
topics, recent vs older shift), recent papers (title, date, venue, citations,
OA PDF, TLDR, last/corresponding badges, select for email), funding and grants
(with source links and runway), frequent co-authors and institutions
(partnerships for personalisation), activity panel, email block, alignment
callout against your profile, "Draft email" button.

### 4.6 CV mode (optional)
1. Pick PDF/DOCX (max 5 MB). Text extraction runs in the browser.
2. Show the text. One click strips phone numbers and emails/address-like lines.
3. "Extract with AI" returns JSON: name, department, degree, interests,
   methods, keywords, publications, summary. Keyword fallback if no AI key.
4. You review and edit fields; they fill your profile.
5. "Search from my CV" maps interests/keywords to OpenAlex topics, runs the
   search, and reranks by overlap with your profile. Each card shows **why you
   match** (shared topics, keywords, paper words).

### 4.7 Email Studio (two-step, fact-grounded)
- **Step 1 — evidence packet:** selected professor papers (title, year, venue,
  short finding), the professor's recent recruiting/grant/partnership facts,
  your name, department, publications, and the alignment bridge.
- **Step 2 — draft:** strict style rules: 150–210 words, first person, short
  sentences, one clear question. Tone: direct, warm, or technical. No invented
  facts. Banned phrases: "I hope this email finds you well", "delve", "esteemed",
  "cutting-edge", "fascinating journey", "testament", "keen interest",
  "groundbreaking", "tapestry", "utmost enthusiasm", "prestigious".
- **Structure:** subject line with target term, shared topic, your name; opener
  on a specific paper; short intro with one publication and result; the
  connection; the funded-PhD ask; low-friction close.
- **Checks:** word count, professor paper cited, your publication cited (when
  you have one), PhD/funding ask, no banned phrase, at least one question.
  Failed draft is regenerated once; remaining issues are shown.
- **Fact sources:** clickable DOI/grant/page links beside the draft.
- **Actions:** edit, copy, open in mail app (`mailto:`), save draft, regenerate
  with a custom note. No auto-send.

### 4.8 Tracker and follow-up
Saved professors with status, notes, follow-up date (default 12 days after
sending), overdue highlight, CSV/JSON export. Drafts stored locally. One-click
follow-up generator writes a 3-sentence bump from the original draft.

---

## 5. Email waterfall (cheapest first, every result labelled)

1. **ORCID public record** — public email only if the researcher made it public.
2. **Recent paper metadata** — PubMed affiliation strings (institutional
   domains only, filtered against free-mail providers).
3. **Official faculty/lab page** — Exa search (if key) + Jina Reader/fetch;
   reads `mailto:` and obfuscated `name [at] uni [dot] edu`.
4. **Hunter.io** — name + institution domain, when a key exists; cached.
5. **Pattern guess** — learn format from found emails on the same domain,
   else `first.last`; check domain MX; verify with Mailboxlayer if key exists.
   Always labelled **Guessed**, never "Verified".
6. **Manual** — paste an email; the app checks format/domain and can verify.

Labels: **Verified** (faculty page or verified by Mailboxlayer), **Found**
(ORCID, paper, Hunter, source page), **Guessed** (pattern), **Not found**
(with faculty directory / OpenAlex link to check manually).

---

## 6. Screens

| Route | Content |
|---|---|
| `/` | Profile bar, filters, results, deep-dive drawer, Email Studio, quota meter |
| `/saved` | Shortlist, tracker, drafts, follow-up generator, export |
| `/settings` | API keys (test each), AI provider and models, your profile and publications, data export/import/clear |

---

## 7. Code map

- `src/app/api/*` — thin proxy routes: `search`, `professor`, `email/find`,
  `cv/extract`, `match`, `draft`, `followup`, `taxonomy`, `topics`,
  `institutions`, `keys/test`, `health`, `usage`.
- `src/lib/server/*` — `openalex`, `taxonomy`, `grants`, `semantic`, `orcid`,
  `pubmed`, `activity`, `websearch`, `emailfinder`, `llm`, `score`, `draft`,
  `cache`, `budget`, `keys`, `http`.
- `src/lib/*` — shared types, client API wrapper (adds key headers), IndexedDB
  cache, localStorage store, CV text extraction.
- `src/components/*` — UI pieces.
- Keys: request headers `x-fs-key-*` from Settings, else server env vars
  (`OPENALEX_API_KEY`, `SEMANTIC_SCHOLAR_API_KEY`, `GEMINI_API_KEY`,
  `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `EXA_API_KEY`, `JINA_API_KEY`,
  `HUNTER_API_KEY`, `MAILBOXLAYER_API_KEY`). `.env.example` lists them.

---

## 8. Quota and caching rules

- Server memory cache: taxonomy 30 days; works/queries 7 days; author profiles
  24 hours; grants 24 hours; email findings 30 days; activity 12 hours.
- Browser IndexedDB cache: same idea, so a page reload does not spend quota.
- OpenAlex guard: daily spend counter; filtered lists preferred over `search`;
  stop at $1/day (configurable), show the meter, return cached data with a
  clear message when the cap is hit.
- LLM failover: preferred provider first, then the others with keys. A clear
  error only when all fail or none are configured.

---

## 9. Build steps and status

- [x] Plan (v1) and free-tier checks.
- [x] Plan v2: local-first, grant APIs, Exa/Jina, activity formula, tracker.
- [x] Scaffold Next.js + TypeScript + Tailwind.
- [x] Server modules and proxy routes.
- [x] Search, deep dive, scores, email waterfall.
- [x] CV extraction and matching.
- [x] Email Studio, drafting checks, follow-up.
- [x] Saved/tracker page and Settings (BYOK keys, tests).
- [ ] Deploy (user action: Vercel/Cloudflare) and add real keys.
- [ ] Live check with real keys (CSV/CV/draft quality on real professors).

## 10. Sources (checked December 2026)

- OpenAlex keys, pricing, topics, works attributes, awards, institutions:
  https://help.openalex.org/api/authentication , https://help.openalex.org/access/pricing ,
  https://help.openalex.org/data/topics , https://help.openalex.org/data/works/attributes ,
  https://openalex.org/settings/api
- Gemini free tier: https://aistudio.google.com/docs/pricing ;
  Groq limits: https://console.groq.com/docs/rate-limits ;
  OpenRouter free models: https://openrouter.ai/docs/api_reference/limits
- UKRI GtR API v3: https://gtr.ukri.org/swagger , https://gtr.ukri.org/openapi.yaml ;
  NIH RePORTER: https://api.reporter.nih.gov/v2/projects/search ;
  NSF: https://api.nsf.gov/services/v1/awards.json ;
  CORDIS search JSON: https://cordis.europa.eu/search?format=json
- Semantic Scholar: https://www.semanticscholar.org/product/api ;
  ORCID visibility: https://support.orcid.org/hc/en-us/articles/360006897614-Visibility-settings ;
  Bluesky public API: https://docs.bsky.app
- Exa: https://exa.ai ; Jina Reader: https://jina.ai/reader ;
  Hunter: https://hunter.io ; Mailboxlayer: https://mailboxlayer.com/pricing
- Vercel Hobby: https://vercel.com/docs/plans/hobby
