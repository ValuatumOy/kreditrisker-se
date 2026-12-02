# Build, test and deploy

The Swedish site builds company pages the same way as the Finnish and Danish
directories: a list of every company, a batch of companies whose data changed,
pages built only for the batch, and the result copied on top of an S3 bucket
behind CloudFront. What is different is testing, which no longer goes through
Jenkins.

## Data flow

```
get_static_params (Go, DB)      staticparams.txt        every company: fid, slug, name, SNI, orgnr
                                staticparams_batch.txt  the batch: the companies in COMPANIES; if empty, those updated
                                                        since SINCE; COMPANIES=all: every company, up to 10,000 rows
        │
scripts/fetch.ts                for each batch fid: POST /rest/modeldata + GET /rest/company/:id
        │                       → map (src/lib/valuatum/map.ts) → validate → publish
        │                       merges with the previous index state, drops companies not in staticparams.txt
        ▼
data/build/pages.jsonl          full records, only the batch
data/build/index.jsonl          one slim row per company in the directory (also the next run's state)
data/build/rejected.jsonl       batch companies that failed mapping or validation, with reasons
data/build/removed.txt          S3 prefixes of companies that left the directory
        │
SE_DATA_SOURCE=build astro build
        ▼
dist/                           batch company pages + every hub, ranking, sitemap
```

Hubs, rankings, sitemaps, related links and redirects use the index rows, so a
batch of 50 companies still produces complete hub pages and sitemaps. API
responses are cached per fid in `data/api-cache/` (only the variables the mapper
reads, without board members), so rebuilds do not call the API again.

## 1. Local preview, seconds

```bash
export PUBLIC_VALUATUM_API_BASE_URL=https://<swedish-backend>   # or put both in .env
export SECRET_VALUATUM_API_TOKEN=...
npm run preview:companies -- 556987-6542 900123
```

Arguments are orgnrs (looked up in `data/params/staticparams.txt`, a copy of the
full list) or fids. The command fetches them, starts the dev server and prints
each company's URL. Template changes reload instantly; no rebuild needed. To
ask an AI agent for a preview, ask it to run this and screenshot the pages.

## 2. Shared test link, about a minute (Vercel)

Bitbucket is the primary repository as of 2026-10-09:
`git@bitbucket.org:valuatum/kreditrisker-se.git`, branch `main`. Both GitHub
branches and their complete Git history were copied; pull-request discussions
remain on GitHub.

Vercel is connected to the GitHub copy. The full sync chain was verified on
2026-10-09: commit `5c0f514` was pushed only to Bitbucket, pipeline
[#1](https://bitbucket.org/valuatum/kreditrisker-se/pipelines/results/1) succeeded
in 11 seconds, GitHub matched the commit, and Vercel showed it as Ready. The project is
on the Hobby plan: Vercel's [private-repository rules](https://vercel.com/docs/git#using-hobby-teams)
require Pro for direct deployment from a private Bitbucket workspace repository.
`bitbucket-pipelines.yml` runs one-way synchronization from Bitbucket to
GitHub: each branch push updates the same GitHub branch, and tag pushes copy the
same tag. GitHub then triggers Vercel as before. Branch/tag deletions are not
mirrored, and force-pushes are not used. Make code changes in Bitbucket; if GitHub
has diverged, the sync fails instead of overwriting those commits.

Pipelines was enabled on 2026-10-09. Its SSH key is managed in Bitbucket's
Pipelines > SSH Keys settings; the public key is registered only on
`ValuatumOy/kreditrisker-se` as the read/write deploy key
`Bitbucket kreditrisker-se mirror`. Bitbucket manages the SSH host fingerprint
for `github.com`; the displayed RSA fingerprint was checked against GitHub's
published fingerprint. The private key stays in Bitbucket. Normal updates need only:

```bash
git push origin main
```

Check the Bitbucket pipeline result if GitHub or Vercel does not update. If the
sync fails, the last successful Vercel deployment stays available. The existing
local checkout retains a `github` remote for recovery; direct GitHub pushes are
not part of the normal workflow.

Every push to the GitHub copy builds a Vercel preview with its own URL
(`vercel.json` runs `npm run build:vercel`). It renders the committed sample:

- `data/sample/staticparams.txt`: currently one real company, S M Entreprenad
  Aktiebolag. Expand the sample to cover sparse data, stale data, negative equity,
  bankruptcy, K2/K3, broken fiscal years, long names and group accounts.
- `data/sample/api-cache/<fid>.json`: their cached API responses

so previews need no API access. To refresh the sample: run `npm run fetch`
with `BUILD_STATIC_PARAMS_FILE=data/sample/staticparams.txt
SE_API_CACHE_DIR=data/sample/api-cache SE_API_REFRESH=1` and commit. Until the
sample exists, previews show the synthetic fixtures.

Previews are always `noindex` (SE_INDEXING is off). Turn on Vercel
Authentication for preview *and* production deployments before real company
data is committed; the Vercel site is a test environment, not the public site.

## 3. Production (Jenkins → S3 + CloudFront)

`jenkins/kreditrisker-se.groovy`, nightly like the Danish job. To publish pages,
open the job, type the organisationsnummer into COMPANIES and press Build; every
other parameter already defaults to a production run.

Setup, once (nothing in the Jenkinsfile needs editing):

- AWS: `cd aws-infra && npx cdk deploy KreditriskerSiteStackProd --exclusively`
  (deployed 2026-10-09; site on its CloudFront domain until kreditrisker.se is
  in Route 53). The job reads bucket, distribution, state URI and site origin
  from the stack outputs; the stack grants the agent role `sweden-process-role`
  access to them.
- Jenkins job: Pipeline script from SCM, the Bitbucket repo, branch `*/main`,
  script path `jenkins/kreditrisker-se.groovy`, the same Bitbucket credential
  as the other Valuatum jobs.
- Jenkins credential `kreditrisker-se-api-token` (Secret text): the
  sweden.valuatum.com API token.
- Agent label `sweden-build` (profinder-environment `jenkins/new-environment.sh`):
  it reaches sweden-db. The job installs Node 22 in its workspace if the agent
  has none.


1. Get static params (Go tool `build/bin/get_static_params_arm64`, `--accounts "Bolagsverket data import"`),
   then `scripts/select-batch.ts` picks the batch from `COMPANIES` (no file upload; empty = changed, `all` = every company)
2. Fetch (restores the index state from `STATE_URI`, a private S3 key; uses `SE_API_REFRESH=1` so the selected batch always reads fresh REST data instead of a previous workspace cache; `data/api-cache/` is cleared before and after, because the agent keeps its 20 GB workspace between runs and the cache would grow by one file per company)
3. Build (`SE_DATA_SOURCE=build`), then verify touched company HTML and prepare
   gradual company sitemaps (`SE_COMPANY_SITEMAP=verified`)
4. Deploy: withdraw affected company sitemap URLs and save a conservative
   index checkpoint before changing targets; upload HTML and delete `removed.txt`
   prefixes; publish final sitemap segments and index only after targets and
   CloudFront invalidation complete, then save the final index state.
5. Update search: `scripts/search-db.ts` builds the search database from the
   whole index, the job builds `search/Dockerfile` (the agent needs Docker), pushes
   the image and points the Lambda at it (docs/AWS-SETUP.md), then prunes the
   Docker build cache and dangling images so they do not fill the agent's disk

`COMPANIES=all` is limited to 10,000 rows. Larger builds require a separately verified, bounded process; the limit is a safeguard, not a capacity guarantee.

The site build writes the Swedish report comparison files at
`/rapportunderlag/<sni>.json`. A file contains only medians and counts grouped by
SNI 2025 and exact twelve-month financial period. Each metric requires ten
company values. The directory is rebuilt and synced in full with each published
site build. The regular fetch adds financing costs, ROI and relative indebtedness
to refreshed index rows when the reporting period can be matched.

For existing rows, use a fresh directory export from the Swedish build job and
select a bounded subset of its original TSV rows. Backfill a copy of the
verified index using the normal Swedish modeldata connection.

```sh
node --env-file-if-exists=.env scripts/backfill-report-peers.ts index.jsonl selected-models.tsv enriched-index.jsonl
```

The script matches the source revision, company, SNI and fiscal period before
copying values. It reads ten models per request and writes a new local index.
The output can be used as `SE_INDEX_IN` in a test build. Start with a small
batch to measure the source response and metric coverage.

The same serialized job runs once a week, on Wednesday between 1 and 2 am Finnish
time (`TZ=Europe/Helsinki`, `H 1 * * 3`), after the Monday weekly import of
Bolagsverket filings (about 5,500 a week, about 8 hours) has finished. Timer runs select
up to `AUTOMATIC_BATCH_SIZE` (10,000 in `src/lib/valuatum/params.ts`),
splitting capacity between existing legacy/changed profiles and unpublished
companies, then filling spare capacity from either backlog. They compare source
save times with `IndexRow.rv`, the revision actually rendered and HTML-verified;
`up` remains the directory-wide source save time. Missing `rv` means legacy;
`rv: null` means successfully rendered when the source save revision was unknown,
so those profiles are built once rather than selected forever.

Automatic runs never remove company rows or pages outside their selected batch.
An empty automatic batch skips fetch, build, deployment and search. Timer
artifacts retain the exact batch and rejection/warning lists without duplicating
the full directory or index checkpoint. Manual `COMPANIES` modes are unchanged.
Use `COMPANIES=auto` to run the same bounded selection manually. Interrupted
deployments and rejected refreshes clear the affected rendered revisions so a
later automatic run can repair an unchanged-source rebuild too.
Within each existing/new cohort, selection reserves 80% for five-digit nonzero
industry codes and 20% for unknown/unallocated codes, filling spare capacity
from either side. Known codes are spread across two-digit SNI divisions rather
than taking the first NACE-sorted rows. Stable organisation-number ordering and
the rotation (by half-hour slot of the run time) advance within sectors and unknowns even after rejections.
Small batches carry fractional reservations across slots, so a one-company
batch still reaches unknowns. Manual `new:N` uses the same industry selection;
exact-company and changed-company selections keep their original scope.
Selection rotates between runs to prevent a rejected prefix from blocking a
larger backlog. Rejections remain retryable: if every remaining candidate fits
in one batch and all are rejected, that batch will retry on every run until
the data/API issue is fixed; no rejection is recorded as a successful render.

The production job requires a nonempty existing index. A named-company run stops before deployment if the source list would remove company pages. Industry, municipality and bankruptcy directories are rebuilt in full and synchronized with deletion of obsolete list pages; company pages and assets are never sync-deleted.

Before enabling the verified sitemap pipeline, deploy the site stack's narrow
`cloudfront:GetInvalidation` grant to the build role. It lets Jenkins wait for
cache invalidations on this site's distribution; no other resources change.

Search: the static `/sok/index.json` is emitted only up to 50,000 companies. For
the full directory `PUBLIC_SE_SEARCH_ENDPOINT` is `/api/search`, the search
Lambda, which returns the same `SearchHit[]`.

## Variable mapping (company view variables, 2026-10-12)

The Bokslut table and the key ratios use the variables of the Valuatum company
view (CV) pages in sweden-db, so the site, the CV pages and the credit reports show
the same figures. The variable of each contract field is in `src/lib/valuatum/map.ts`,
the row order, subtotals and Swedish labels in `src/config/statement.ts`. The source tables:

| Section | CV table (CVSVTABLE) |
|---|---|
| Resultaträkning | 450 `income_statement_with_currency` |
| Balansräkning, tillgångar | 447 `assets` |
| Balansräkning, eget kapital och skulder | 11638 `equity_and_liabilities` |
| Nyckeltal | 442 `cr_profitability`, 444 `cr_solvency`, 445 `cr_liquidity`; growth and employees from 17088 `cr_volume` |

The table shows every CV row that a Bolagsverket linking rule can fill, in CV order, with
the CV subtotals in bold and their items indented. The rows add up (checked for all 56
cached companies, 204 years; `statementGaps` in `tests/helpers.ts`). Left out are:

- CV rows that no Swedish linking rule fills (leasing, exchange differences,
  extraordinary items, discontinued operations …); they are always empty.
- Sub-rows that repeat their parent: the depreciation breakdown, and the loans from
  credit institutions under their total. Also `cr_cash_and_cash_eq_total` (= Kassa och
  bank), `cr_pre_tax_profit` (= the result after financial items) and
  `bs_additional_cash_result`, which the REST API does not return.
- The interest-bearing and non-interest-bearing liability analysis below the balance
  sheet, and the owner/minority split of the year's result after it.

Bruttoresultat (`cr_gross_profit`) is shown only when it equals net sales plus the rows
above it in every shown year (`addsUp` in `src/config/statement.ts`); that holds for 53
of the 63 cached companies. In function-format reports (Kostnad för sålda varor) it leaves
out the other operating income that the CV lists above it, and some filings give
Bruttoresultat without the costs behind it, so the table would jump from net sales to it.

Associates' share of the operating result (`cr_net_income_from_associates`) is listed
above EBITDA: the CV shows it below depreciation, but EBITDA includes it. The
"Övrigt, ej specificerat" rows (`cr_input_*`) are the part of a Bolagsverket subtotal
the annual report does not break down.

A row that shows 0 or is missing in every shown year is hidden, as on the CV pages;
the four income-statement subtotals, inventories, total assets, equity, untaxed
reserves and the liability totals always show.

Amounts arrive in millions and are stored in kronor with the source's sign (costs
negative). The key ratios are taken as they are; the site computes none of them, and
the formulas on `/metod/` describe the CV definitions (sweden-db `DYNAMICVARIABLE`).
The backend stores no zeros, so a statement item absent from a period is 0, as on the CV
pages. Only key ratios the source leaves out are `missing` (`not_in_source`).
Period length and end come from `cr_fiscal_period_length` and `cr_fiscal_year_end`
(e.g. 20250430, so broken fiscal years are right).

The API cache (`data/api-cache/`, `data/sample/api-cache/`) keeps only these
variables. Files written before the change carry no `cacheVersion: 2` and are fetched
again; with no API access (Vercel), refresh the committed sample first.

Register data (`/rest/company`) comes from the Bolagsverket import
(profinder-environment `parsing-worker-lambda`) under the Finnish COMPANYDATA keys:
`YHTIOMUOTO` (form code, AB …), `PERUSTETTU` (DD-MM-YYYY), `TILAKOODI` (1 / L),
`MENETTELY` + `MENETTELY_PVM` (ongoing konkurs, likvidation, rekonstruktion),
`LOPETTAMISSYY` + `LOPETTAMIS_PVM` (deregistration), and `KOTIPAIKKA` (kommun of the
registered seat in the annual report; about 80 % of companies have one). The industry
is the SNI 2025 code (`industryCode`, 5 digits; `0000` = not allocated) with its
Swedish name in `industryTree.name.sv`.

Still open:

1. **Accounting framework (K2/K3/IFRS) and filing date.** Needed for the
   comparability rules and sitemap `lastmod`.
2. **Kommun for the companies whose annual report names no seat**, or a town
   instead of a kommun. SCB's company register (kommunSate) would cover all, but
   needs an API key.

Missing municipality data does not block company indexing or rankings. The company
is simply absent from municipality hubs. SNI `0000` is left unclassified; those
profiles are generated but remain below the current index threshold.

Year-over-year ratio changes in the
key-figure cards are shown only between consecutive fiscal periods, and the growth
ranking only compares two consecutive 12-month years.

When updating an existing production dataset to these quality/calculation rules,
rebuild all affected profiles: an incremental batch retains old index rows and
profile HTML for companies outside the batch. A rebuild over 10,000 rows requires a separately verified process.

## First sample review (2026-10-09)

The committed `data/sample/api-cache/52.json` maps S M Entreprenad Aktiebolag
(556193-9215) to the fiscal period 2025-07-01–2026-06-30. The source has
net sales SEK 427,568,195, operating profit SEK 43,049,755 and 52 employees.
Growth is 20.9 %, soliditet 48.1 % and kassalikviditet 176 % (the site's own
formulas then; with the CV ratios since 2026-10-12: 20.9 %, 45.6 % and 213 %).
These agree with the preview; this checks the API-to-page mapping, not the
original annual report.

Follow-up data checks:

- Inspect the other imported companies, including missing municipality,
  SNI `0000`, bankruptcy and deregistration, sparse data and broken fiscal years.
- Confirm nonempty `MENETTELY_PVM` and `LOPETTAMIS_PVM` formats with real responses.
  The mapper accepts ISO dates. Deregistration currently takes precedence over an
  ongoing procedure; `LOPETTAMISSYY` is not displayed on the profile.
- The unsupported 2017 taxonomy must be handled in the upstream importer. Do not
  treat a missing imported year as zero or compare across that gap as annual growth.
- Accounting framework and filing date remain unavailable. Fiscal-period dates,
  Swedish SNI labels, registration date, legal form and active status are mapped.

The backend's inherited ASP `DEFAULTID` and `calculate_adjusted_credit_score`
setting concern the Swedish backend, not this site's static page mapper.

## CloudFront company-page review (2026-10-09)

Reviewed the 51 profiles listed on
https://d3po43lod2ykoc.cloudfront.net/senast-uppdaterade/ and 111 distinct link
targets from their profiles. All returned HTTP 200; referenced anchors existed.
KPI values agreed with the financial tables. Growth, margins, equity ratio and
quick ratio were consistent with the displayed inputs, allowing for rounding to
tkr and whole percentages. This checks internal consistency of the published
pages. Apart from the committed S M Entreprenad sample, raw API bundles were
not available locally; the original annual reports were not verified.

- 26 profiles lack soliditet solely because `Obeskattade reserver` is missing.
- 24 profiles lack kassalikviditet solely because `Varulager` is missing.
- Five lack net sales: Aros Städ, EC Intressenter, Restaurang Zhang Kungshallen,
  Luni Metall and Vännäs Plåt. Their summaries omit sales and growth.
- 19 lack municipality; their profiles and industry links still work.
- All displayed periods are 12 months. Histories contain two to five periods;
  chart captions now state the actual count instead of always claiming five.
- In 23 periods across 14 companies, operating profit plus the displayed
  `Finansnetto` does not equal profit after financial items, beyond the possible
  1.5 tkr rounding difference. Brightec Group 2024 shows 1,581 + 6 versus 8,587
  tkr, a 7,000 tkr difference. Inspect `fundu_financial_income_and_expenses`,
  `ebit` and `cr_pre_tax_profit` against the original annual report; the financial
  net variable may omit investment results, but this is not yet confirmed.
  Do not force the rows to balance by deriving a replacement before checking
  the source variables' definitions.
- All profiles remain `noindex,follow`; no Swedish risk grades or report orders
  are enabled in this snapshot.

Before changing missing values to zero, ask the importer team whether absent
`cr_appropriations_total` and inventory variables represent omitted zero-valued
XBRL facts, unavailable data, or unsupported source tags. Obtain examples with
the original filing to distinguish these cases. Also verify raw `ns` for the
five sales omissions. Extreme percentages, such as Dag Nelker's operating
margin of −2,345.5 %, are compatible with the displayed small sales and loss;
they are not evidence of a calculation defect by themselves.

The mapper currently accepts EUR as well as SEK, while pages and absolute-value
rankings assume SEK. Confirm currencies in the live bundles; the published HTML
does not expose the source currency. If EUR models exist, their amount labels
and cross-company amount comparisons need a separate correction before launch.

UI checks used the actual profile component in a temporary local harness:
two-year and five-year histories, negative results, keyboard year selection and
Escape, touch selection, and clipboard success and permission-denied feedback.
Widths 320, 560, 720, 1080, 1100 and 1280 px had no page overflow. At 320 px with
200 % text and reduced-motion/transparency/high-contrast preferences, the page
also stayed within its viewport. Five-year line-chart edge targets measured
35.5 px before the fix and 47 px after; tooltip anchors stay on their data points.
The harness was removed. Existing tests: 53 passing. Sample production build:
34 pages, successful. A separate Astro type check was not run because
`@astrojs/check` is not installed. No AWS/Jenkins deployment was started.

### Answers to the data checks (2026-10-12)

Checked in sweden-db (ASP 1, 64 models, all SEK):

- Finansnetto still maps to `fundu_financial_income_and_expenses`. The 14-company gap against
  profit after financial items is handled separately and is not changed here.
- The backend never stores zero values (none among the 137,588 CURRENTDATA rows), and every
  model balance sheet balances. An absent `cr_appropriations_total` or inventory value in a
  period with a balance sheet is therefore 0, and the mapper reports it as 0. Soliditet and
  kassalikviditet now show for these companies. Since the CV variable change, every absent
  statement item of a period is 0, as the CV pages show it.
- The absence of net sales in the source is explained. Luni Metall and Vännäs Plåt file abbreviated income statements
  without a `Nettoomsattning` fact; their bruttoresultat is in other operating income. Aros Städ,
  Restaurang Zhang Kungshallen and EC Intressenter have no sales.

### Financial-table summary and follow-up (2026-10-14)

The Bokslut table initially shows the four main income-statement rows, seven balance-sheet
totals and all seven key-ratio/employee rows, plus gross profit when sales are uncertain.
`Visa alla bokslutsposter` expands the existing
table in place; `Visa färre bokslutsposter` returns to the overview. Every previously shown
detail remains available with the same values and order. The existing all-zero-row rule
still applies. Gross profit is also shown when sales are uncertain, even if the preceding
displayed components cannot reconstruct it. Without JavaScript and when printing, all rows are visible.
The source note now describes the omitted-source-item-to-zero convention rather than
claiming that an absent item is a verified zero in the original filing.

Rechecked the 14 companies with financial-item discrepancies in the October 9 review against
the current CloudFront HTML: operating profit plus every displayed intervening financial
component equals profit after financial items in all 42 visible fiscal periods, allowing
0.5 tkr rounding per displayed amount. Brightec's 2024 group-company income is now 7,000 tkr.
This closes the published-table discrepancy; it does not independently validate the
original annual reports, the CV/report unit conversions or all 51 CONVERTIBLE changes.

Net-sales ambiguity is handled locally by an agreed conservative display rule, without
changing zero storage or asking the importer team for a new flag. In each period, absent
`ns` with nonzero `cr_gross_profit` maps to `missing/not_in_source`. Positive and negative
gross profit both trigger it. Explicit source sales (including zero) take precedence;
absent sales with absent/zero gross profit keep the existing zero convention. No sales
amount is inferred from gross profit and no company-specific exceptions are used.
The profile summary names gross profit and explains that sales cannot be established.
KPIs, sales charts and the slim index use the same missing Value, so it cannot become a
zero sales claim or a value in the sales or sales-growth ranking. A missing sales KPI has
no growth delta. CV ratios themselves are not recalculated. The Bokslut overview includes gross profit
under its own label. This rule does not prove abbreviated reporting: Aros Städ's older
periods with other income and nonzero gross profit also become uncertain, although its
latest period with zero gross profit still shows zero sales.

Local original-filing verification is available with `npm run audit:statements`.
See [STATEMENT-AUDIT.md](STATEMENT-AUDIT.md) for the manual two-screen workflow,
the 14-value reconciliation and its limits. This tool is not part of the public build.

Remaining backend/method questions:
- Headcount on the site uses reported `cr_employees` as of 2026-10-21. `cr_employees_adjusted`
  may fall back to a payroll estimate (Magnus Thor 2023: 1,984.19128 instead of the visible
  source headcount 193). Missing reported headcount stays missing on the site. CV and
  Swedish reports must distinguish this estimate from an imported source headcount.
- Decide Swedish ratio definitions in the shared backend so CV, the site and reports agree.
- Verify the 51 CONVERTIBLE changes have reached CV and reports, and complete backend Swedish
  translations. The site's labels are already locally defined in Swedish.
- The business-id-dash change is a separate backend branch. Its production rollout still
  requires Swedish/PRH import checks and confirmation of any Jasper templates adding dashes.

Verification: 57 tests pass, including signed gross profit, explicit sales/zero precedence,
per-period isolation, summary wording and omitted sales-ranking values. Cached-sample
production build succeeds (34 pages).
The five-period S M Entreprenad table has 18 overview rows and 53 expanded rows. Enter/Space
toggle it while preserving focus; the control is 44 px tall. At 320 px, the page has no
horizontal overflow and the table retains its own horizontal scroll. Printing and disabled
JavaScript both expose all 53 rows. No AWS/Jenkins build was triggered; rebuild company
pages to release this UI and remap existing profiles on CloudFront. A rebuild over 10,000 rows requires a separately verified process.
