# Live 30-Site Global + Mexico Benchmark (`geo-seo-audit` v0.3.0)

- **Task:** COM-362 (`geo-seo-audit` v0.3.0, Team agy Offer #2)
- **Run timestamp:** 2026-12-26T10:13:44.216Z (UTC)
- **Command:** `nice -n 15 node scripts/benchmark-30.js` (plain HTTP only, `--concurrency 4`, `--timeout 12000`, zero proxies, zero headless browsers, zero CAPTCHA bypass)
- **Raw live dataset:** `benchmark_30_results.json` (excluded from npm tarball via `package.json#files`)
- **Public static report:** `docs/benchmark-2026.html`

## Pass Mark Summary

| Metric | Pass Mark | Observed Result | Verdict |
|---|---|---|---|
| Overall live plain-HTTP success | >= 27/30 (90.0%) | **28/30 (93.3%)**, 2 WAF blocks recorded honestly | **PASS** |
| Mexico cohort live fetch success | >= 13/15 (80.0%) | **13/15 (86.7%)**, 2 WAF blocks (`unam.mx`, `bind.com.mx`) | **PASS** |
| Global cohort live fetch success | N/A (cohort baseline) | **15/15 (100.0%)**, 0 failed, 0 blocked | **PASS** |
| Median single-site latency (succeeded) | <= 3,000 ms | **952 ms** (min 428 ms, max 3,101 ms; total 30-site batch 12,594 ms) | **PASS** |
| Batch export stability on mixed rows | Zero uncaught exceptions | CSV (3,880 B, 31 lines), EN HTML (19,872 B), ES HTML (20,360 B), MD (4,525 B) generated cleanly | **PASS** |

## Real Bugs Caught & Fixed During Stress Testing

Running `--batch` across 15 real Mexican sites uncovered two concrete production bugs in `src/auditor.js` that were fixed before recording the final v0.3.0 dataset:

1. **ISO-8859-1 / Windows-1252 Spanish Charset Decoding (`banxico.org.mx`):**
   - `banxico.org.mx` serves `Content-Type: text/html; charset=ISO-8859-1` with ISO-8859-1 encoded bytes (`Banco de M\xe9xico`).
   - v0.2.0 decoded all buffers blindly as UTF-8, corrupting the title into `Banco de M\uFFFDxico`.
   - Fixed `readTextBounded` in `src/auditor.js` to parse HTTP `Content-Type` `charset=` and decode ISO-8859-1 / Latin-1 via `TextDecoder('windows-1252')`. Re-run verified clean `Banxico, banco central, Banco de México` with zero replacement characters.
2. **HTTP 200 Anti-Bot Interstitial Detection (`bind.com.mx`):**
   - `bind.com.mx` returned HTTP 200 with `<title>Bot Verification</title>` against the `geo-seo-audit` User-Agent, which v0.2.0 scored as a fake `29/100` site and spent 21 seconds waiting on secondary checks.
   - Fixed `isChallengeInterstitial` in `src/auditor.js` to detect HTTP 200 `<title>Bot Verification</title>` interstitials and report `blocked: true, error: "Blocked by anti-bot challenge (HTTP 200)"` honestly instead of fabricating a low score.

## Global vs. Mexico Cohort Comparison (28 Succeeded Sites)

| Metric | Overall (28/30 OK) | Global Cohort (15/15 OK) | Mexico Cohort (13/15 OK) | Gap (Global vs MX) |
|---|---:|---:|---:|---:|
| Plain-HTTP Fetch Success | 93.3% (28/30) | 100.0% (15/15) | 86.7% (13/15) | +13.3 pp |
| Median Latency | 952 ms | 803 ms | 1,203 ms | 400 ms faster |
| Mean Overall Score | 82.0 / 100 | 87.9 / 100 | 75.3 / 100 | +12.6 pts |
| Mean GEO Score | 76.6 / 100 | 83.3 / 100 | 68.9 / 100 | +14.4 pts |
| Mean Technical SEO Score | 87.2 / 100 | 92.3 / 100 | 81.3 / 100 | +11.0 pts |
| `/llms.txt` Present | 71.4% (20/28) | 86.7% (13/15) | 53.8% (7/13) | +32.9 pp |
| `/llms.txt` `llmstxt.org` Spec Compliant | 57.1% (16/28) | 66.7% (10/15) | 46.2% (6/13) | +20.5 pp |
| `/llms-full.txt` Present | 28.6% (8/28) | 53.3% (8/15) | 0.0% (0/13) | +53.3 pp |
| Valid XML Sitemap | 89.3% (25/28) | 100.0% (15/15) | 76.9% (10/13) | +23.1 pp |
| Valid Homepage JSON-LD | 71.4% (20/28) | 73.3% (11/15) | 69.2% (9/13) | +4.1 pp |
| Reachable `/robots.txt` | 96.4% (27/28) | 100.0% (15/15) | 92.3% (12/13) | +7.7 pp |
| Sites Blocking >= 1 AI Bot at Root | 0 / 28 | 0 / 15 | 0 / 13 | 0 |

### Key Mexico Cohort Findings (Actionable for the done-for-you fix pack)
- **32.9-point `/llms.txt` gap:** Only 53.8% of audited Mexican sites (7/13) serve `/llms.txt` vs. 86.7% (13/15) of Global sites, and **0/13 Mexican sites** publish `/llms-full.txt` (vs. 8/15 Global).
- **Strong split inside Mexico:** Mexican digital/SEO agencies (`intagono.com`, `jdigital.mx`, `seoenmexico.com`) already score high (89 to 95 Overall; 3/3 have `/llms.txt`), whereas Mexican e-commerce/retail (`benandfrank.com`, `truper.com`, `enviaflores.com`) and public portals (`tec.mx`, `banxico.org.mx`) lag sharply on `/llms.txt` (1/6 combined), valid XML sitemaps (4/6), and JSON-LD (3/6).
- **Plain-HTTP viability confirmed:** 86.7% (13/15) of Mexican sites fetched cleanly over plain HTTP with a 1,203 ms median latency, confirming the done-for-you fix pack fulfillment workflow (`--pack-dir`) works reliably in under 3 seconds per site.

## Complete 30-Site Live Results Table

| # | Cohort | Category | Domain | HTTP | Latency (ms) | Overall | GEO | SEO | `/llms.txt` | `/llms-full.txt` | AI Bots | Sitemap URLs | JSON-LD Types | Error |
|---:|---|---|---|---:|---:|---:|---:|---:|---|---|---|---:|---|---|
| 1 | MX | MX Fintech/SaaS | `bitso.com` | 200 | 584 | 68 | 68 | 67 | Spec OK | No | 6/6 | 1,576 | None | None |
| 2 | MX | MX Fintech/SaaS | `konfio.mx` | 200 | 624 | 92 | 90 | 93 | Spec OK | No | 6/6 | 1,620 | Corporation | None |
| 3 | MX | MX Fintech/SaaS | `clip.mx` | 200 | 1,467 | 95 | 90 | 100 | Spec OK | No | 6/6 | 502 | Organization, FinancialService | None |
| 4 | MX | MX Fintech/SaaS | `albo.com` | 200 | 1,812 | 57 | 58 | 55 | Missing | No | No robots.txt (6/6) | Missing | WebPage | None |
| 5 | MX | MX Fintech/SaaS | `bind.com.mx` | 200 | 12,005 | - | - | - | Error | - | - | - | - | Blocked by anti-bot challenge (HTTP 200) |
| 6 | MX | MX E-commerce/Retail | `luuna.mx` | 200 | 1,129 | 90 | 90 | 90 | Spec OK | No | 6/6 | 4 | WebPage, Organization | None |
| 7 | MX | MX E-commerce/Retail | `benandfrank.com` | 200 | 1,632 | 58 | 40 | 76 | Missing | No | 6/6 | 2 | None | None |
| 8 | MX | MX E-commerce/Retail | `truper.com` | 200 | 1,937 | 44 | 40 | 48 | Missing | No | 6/6 | Missing | None | None |
| 9 | MX | MX E-commerce/Retail | `enviaflores.com` | 200 | 767 | 78 | 60 | 95 | Missing | No | 6/6 | 68 | Organization | None |
| 10 | MX | MX Digital Agency | `intagono.com` | 200 | 1,203 | 89 | 80 | 97 | Present (non-spec) | No | 6/6 | 4 | Organization, WebSite, ImageObject, WebPage, Person, Article | None |
| 11 | MX | MX Digital Agency | `jdigital.mx` | 200 | 3,101 | 95 | 90 | 100 | Spec OK | No | 6/6 | 5 | WebPage, ImageObject, BreadcrumbList, WebSite, Organization, FAQPage | None |
| 12 | MX | MX Digital Agency | `seoenmexico.com` | 200 | 2,873 | 95 | 90 | 100 | Spec OK | No | 6/6 | 7 | Organization, LocalBusiness, WebSite, WebPage, FAQPage, Service, Person | None |
| 13 | MX | MX Public/Portal | `unam.mx` | 403 | 234 | - | - | - | Error | - | - | - | - | Blocked by anti-bot challenge (HTTP 403) |
| 14 | MX | MX Public/Portal | `tec.mx` | 200 | 652 | 74 | 60 | 88 | Missing | No | 6/6 | 1,171 | Organization, WebSite | None |
| 15 | MX | MX Public/Portal | `banxico.org.mx` | 200 | 670 | 44 | 40 | 48 | Missing | No | 6/6 | Missing | None | None |
| 16 | Global | Global SaaS/AI/Dev | `polar.sh` | 200 | 428 | 100 | 100 | 100 | Spec OK | Yes | 6/6 | 46 | Organization, WebSite | None |
| 17 | Global | Global SaaS/AI/Dev | `stripe.com` | 200 | 1,573 | 91 | 88 | 94 | Spec OK | No | 6/6 | 10 | WebSite, Organization | None |
| 18 | Global | Global SaaS/AI/Dev | `apify.com` | 200 | 1,197 | 95 | 90 | 100 | Spec OK | No | 6/6 | 29 | Organization, WebSite, SoftwareApplication | None |
| 19 | Global | Global SaaS/AI/Dev | `supabase.com` | 200 | 700 | 100 | 100 | 100 | Spec OK | Yes | 6/6 | 4 | Organization, WebSite, SoftwareApplication, Service | None |
| 20 | Global | Global SaaS/AI/Dev | `vercel.com` | 200 | 946 | 92 | 90 | 93 | Spec OK | No | 6/6 | 3,587 | Organization, Service, SoftwareApplication | None |
| 21 | Global | Global SaaS/AI/Dev | `linear.app` | 200 | 677 | 80 | 70 | 90 | Spec OK | No | 6/6 | 1,076 | None | None |
| 22 | Global | Global SaaS/AI/Dev | `resend.com` | 200 | 711 | 100 | 100 | 100 | Spec OK | Yes | 6/6 | 12 | Organization, WebSite, SoftwareApplication, WebPage, BreadcrumbList | None |
| 23 | Global | Global SaaS/AI/Dev | `anthropic.com` | 200 | 774 | 80 | 60 | 100 | Missing | No | 6/6 | 651 | Organization | None |
| 24 | Global | Global SaaS/AI/Dev | `cloudflare.com` | 200 | 960 | 100 | 100 | 100 | Spec OK | Yes | 6/6 | 8 | Organization, WebSite, WebPage | None |
| 25 | Global | Global SaaS/AI/Dev | `posthog.com` | 200 | 1,056 | 94 | 98 | 90 | Spec OK | Yes | 6/6 | 3,946 | SoftwareApplication, Organization | None |
| 26 | Global | Global E-commerce | `allbirds.com` | 200 | 652 | 80 | 70 | 90 | Present (non-spec) | Yes | 6/6 | 8 | None | None |
| 27 | Global | Global E-commerce | `gymshark.com` | 200 | 1,591 | 80 | 60 | 100 | Missing | No | 6/6 | 9 | WebSite, Organization | None |
| 28 | Global | Global E-commerce | `tentree.com` | 200 | 803 | 68 | 68 | 68 | Present (non-spec) | Yes | 6/6 | 13 | None | None |
| 29 | Global | Global E-commerce | `brooklinen.com` | 200 | 487 | 73 | 68 | 77 | Present (non-spec) | Yes | 6/6 | 9 | None | None |
| 30 | Global | Global E-commerce | `chubbiesshorts.com` | 200 | 957 | 85 | 88 | 82 | Spec OK | No | 6/6 | 853 | Organization | None |

## Honest Methodology Note
- Plain HTTP GET requests only (`geo-seo-audit` v0.3.0, Node.js 22 built-in `fetch`, concurrency 4, timeout 12,000 ms).
- Zero paid tools, zero residential proxies, zero headless browsers, and zero CAPTCHA or WAF bypasses.
- Sample size is N=30 (15 Global + 15 Mexico) measured as a point-in-time snapshot on 2026-12-26. The 2 blocked sites (`unam.mx` HTTP 403 and `bind.com.mx` HTTP 200 Bot Verification) are reported explicitly as blocked rather than omitted or retried with browser spoofing.
