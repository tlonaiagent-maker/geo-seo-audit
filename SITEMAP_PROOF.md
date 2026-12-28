# Live 2-Site `--from-sitemap` Whole-Site Proof (`geo-seo-audit` v0.4.0)

- **Task:** COM-390 (Team agy Offer #2 v0.4.0 upgrade)
- **Run timestamp (UTC):** 2026-12-26T15:22:10.285Z
- **Command:** `nice -n 15 node scripts/test-sitemap-live.js` (plain HTTP only, `maxPages: 15`, `concurrency: 3`, zero proxies, zero headless browsers, zero WAF bypass)
- **Raw JSON evidence:** `raw/sitemap_proof.json`
- **Generated zero-CDN sample HTML:** `docs/samples/sitemap-audit-en.html` (source site: `cliento.mx`, 15135 bytes)

## Pro-Gate CLI Enforcement Check

- **Command:** `node bin/geo-seo-audit.js https://polar.sh --from-sitemap` (no `--pro-key`, empty `POLAR_LICENSE_KEY`)
- **Observed Exit Code:** **2** (Expected: `2`)
- **Verdict:** **PASS**
- **Stderr excerpt:** `Pro feature requested (--from-sitemap, --batch, --out-html, --out-csv, --out-llms, --out-robots, or --pack-dir), but Pro license validation failed: No Pro license key provided. Pass a valid Pro License`

## Live 2-Site Whole-Site Sitemap Results (`maxPages: 15`, `concurrency: 3`)

| Site | Cohort | Sitemap Source | Discovered | Audited | Succeeded (%) | Median Latency | Overall Site | Root GEO | Mean SEO | Non-200 | Slow (>2s) | Missing Title | Missing Desc | Missing H1 | Missing Canonical | Missing JSON-LD | Dup Titles | Dup Descs |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `polar.sh` | Global SaaS / Dev | `https://polar.sh/sitemap.xml` | 46 | 15 | 15/15 (100.0%) | 191 ms | 99/100 | 100/100 | 98/100 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| `cliento.mx` | Mexico SEO Agency (COM-383) | `https://www.cliento.mx/sitemap.xml` | 105 | 15 | 15/15 (100.0%) | 394 ms | 74/100 | 58/100 | 90/100 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |

### Detailed Findings: `polar.sh` (Global SaaS / Dev)

- **Sitemap:** `https://polar.sh/sitemap.xml` (sitemapindex=false, child sitemaps checked=0)
- **Total elapsed time:** 2101 ms
- **Root AI signals:** `/llms.txt`=Spec OK, `/llms-full.txt`=Present, AI bots allowed=6/6
- **Duplicate title groups:** 0
- **Duplicate meta description groups:** 0

| # | URL | HTTP | Latency | Page SEO | H1 | Canonical | JSON-LD | Defects / Error |
|---:|---|---:|---:|---:|---:|---|---:|---|
| 1 | `https://polar.sh/` | 200 | 122 ms | 100 | 1 | Yes | 1 | OK |
| 2 | `https://polar.sh/blog` | 200 | 307 ms | 80 | 1 | Yes | 1 | OK |
| 3 | `https://polar.sh/brand` | 200 | 228 ms | 100 | 1 | Yes | 1 | OK |
| 4 | `https://polar.sh/company` | 200 | 368 ms | 100 | 1 | Yes | 1 | OK |
| 5 | `https://polar.sh/docs` | 200 | 508 ms | 100 | 1 | Yes | 2 | OK |
| 6 | `https://polar.sh/downloads` | 200 | 187 ms | 90 | 1 | Yes | 1 | OK |
| 7 | `https://polar.sh/features/cost-insights` | 200 | 94 ms | 100 | 1 | Yes | 1 | OK |
| 8 | `https://polar.sh/features/credits` | 200 | 105 ms | 100 | 1 | Yes | 1 | OK |
| 9 | `https://polar.sh/features/discounts` | 200 | 222 ms | 100 | 1 | Yes | 1 | OK |
| 10 | `https://polar.sh/features/event-ingestion` | 200 | 270 ms | 100 | 1 | Yes | 1 | OK |
| 11 | `https://polar.sh/features/finance` | 200 | 228 ms | 100 | 1 | Yes | 1 | OK |
| 12 | `https://polar.sh/features/merchant-of-record` | 200 | 134 ms | 100 | 1 | Yes | 1 | OK |
| 13 | `https://polar.sh/features/meters` | 200 | 102 ms | 100 | 1 | Yes | 1 | OK |
| 14 | `https://polar.sh/features/seats` | 200 | 191 ms | 100 | 1 | Yes | 1 | OK |
| 15 | `https://polar.sh/features/subscriptions` | 200 | 143 ms | 100 | 1 | Yes | 1 | OK |

### Detailed Findings: `cliento.mx` (Mexico SEO Agency (COM-383))

- **Sitemap:** `https://www.cliento.mx/sitemap.xml` (sitemapindex=false, child sitemaps checked=0)
- **Total elapsed time:** 2984 ms
- **Root AI signals:** `/llms.txt`=Missing, `/llms-full.txt`=Missing, AI bots allowed=6/6
- **Duplicate title groups:** 0
- **Duplicate meta description groups:** 0

| # | URL | HTTP | Latency | Page SEO | H1 | Canonical | JSON-LD | Defects / Error |
|---:|---|---:|---:|---:|---:|---|---:|---|
| 1 | `https://www.cliento.mx/en/digital-education-strategy` | 200 | 703 ms | 82 | 1 | Yes | 1 | OK |
| 2 | `https://www.cliento.mx/publicidad-para-ecommerce` | 200 | 334 ms | 92 | 1 | Yes | 2 | OK |
| 3 | `https://www.cliento.mx/en/technology-partners` | 200 | 426 ms | 92 | 1 | Yes | 1 | OK |
| 4 | `https://www.cliento.mx/en/sales-enablement` | 200 | 415 ms | 92 | 1 | Yes | 1 | OK |
| 5 | `https://www.cliento.mx/en/hubspot-crm-implementation` | 200 | 487 ms | 92 | 1 | Yes | 2 | OK |
| 6 | `https://www.cliento.mx/cotiza-content-marketing` | 200 | 362 ms | 92 | 1 | Yes | 1 | OK |
| 7 | `https://www.cliento.mx/en/hubspot-crm` | 200 | 391 ms | 82 | 1 | Yes | 0 | MISSING_JSON_LD |
| 8 | `https://www.cliento.mx/gracias-por-ponerte-en-contacto-con-nosotros` | 200 | 245 ms | 92 | 1 | Yes | 1 | OK |
| 9 | `https://www.cliento.mx/publicidad-digital` | 200 | 402 ms | 92 | 1 | Yes | 2 | OK |
| 10 | `https://www.cliento.mx/politicas-de-privacidad` | 200 | 225 ms | 92 | 1 | Yes | 1 | OK |
| 11 | `https://www.cliento.mx/en/digital-strategy-for-logistics` | 200 | 461 ms | 82 | 1 | Yes | 1 | OK |
| 12 | `https://www.cliento.mx/en/privacy-policy` | 200 | 273 ms | 92 | 1 | Yes | 1 | OK |
| 13 | `https://www.cliento.mx/en/` | 200 | 487 ms | 92 | 1 | Yes | 1 | OK |
| 14 | `https://www.cliento.mx/en/facebook-ads` | 200 | 394 ms | 92 | 1 | Yes | 2 | OK |
| 15 | `https://www.cliento.mx/en/remarketing-campaigns-google-facebook` | 200 | 310 ms | 92 | 1 | Yes | 2 | OK |

## Honest Pass Mark Check

- Both live sites fetched cleanly over plain HTTP at `>= 80%` of sampled pages: **PASS**
- Pro gate exit code `2` verified without `--pro-key`: **PASS**
- Zero headless browsers, zero proxies, zero WAF/CAPTCHA bypasses, zero invented metrics.
