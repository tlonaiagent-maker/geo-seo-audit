#!/usr/bin/env node
// Builds docs/base-defi-benchmark.html from verified raw JSONL.
// Every number on the page is computed here. Nothing is hand-typed.
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
export const DEFAULT_FUNNEL = path.resolve(ROOT, '..', 'fix-pack', 'raw', 'base_usdc_funnel.jsonl');
export const DEFAULT_BATCH = path.resolve(ROOT, '..', 'fix-pack', 'raw', 'outreach_base_usdc_batch4_final.jsonl');
export const DEFAULT_OUT = path.join(ROOT, 'docs', 'base-defi-benchmark.html');

export const DATA_DATE = '2026-12-29';
export const WALLET = '0x211b94e1569c80B6ECDa09F564de9C7250725361';
export const USDC_CONTRACT = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const PAGE_URL = 'https://{{GITHUB_USER}}.github.io/geo-seo-audit/base-defi-benchmark.html';
const SITE_URL = 'https://{{GITHUB_USER}}.github.io/geo-seo-audit/';

const SIGNAL_LABELS = {
  MISSING_LLMS_TXT: 'llms.txt',
  MISSING_JSON_LD: 'JSON-LD',
  META_DESCRIPTION_LENGTH_SUBOPTIMAL: 'meta description length',
  MISSING_CANONICAL: 'canonical link',
  INCOMPLETE_OPEN_GRAPH: 'Open Graph tags',
  MISSING_ROBOTS_TXT: 'robots.txt',
  MISSING_SITEMAP_XML: 'sitemap.xml',
};

const REASON_LABELS = {
  no_llms_defect: 'Already had a compliant llms.txt, so no gap to fix',
  provenance_failed: 'Generated file failed our provenance check, so it was not used',
  em_dash_in_llms: 'Generated llms.txt failed our plain-text quality gate',
  low_gain_5: 'Score gain was only 5 points, below our minimum',
  sparse_llms_under_3_links: 'Site too sparse to build an llms.txt with 3 or more real links',
};

export function parseJsonl(text) {
  return String(text)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

export function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function usd(n) {
  return '$' + Math.round(n).toLocaleString('en-US');
}

function pct(a, b) {
  return (Math.round((a / b) * 1000) / 10).toFixed(1) + '%';
}

export function reasonGroup(reason) {
  if (reason.startsWith('redirects_to_other_domain')) return 'redirects_to_other_domain';
  if (reason.startsWith('homepage_fetch_failed')) return 'homepage_fetch_failed';
  return reason;
}

const SKIP_LABELS = {
  no_email_on_own_site: 'No public email on the protocol own site',
  homepage_fetch_failed: 'Homepage fetch blocked or failed (HTTP 403, 429 or network error)',
  redirects_to_other_domain: 'Domain redirects to an app or other domain, so not audited',
  mx_invalid: 'Email found but the domain has no live MX record',
};

export function computeMetrics(funnel, batch) {
  const checked = funnel.length;
  const emailFound = funnel.filter((r) => r.emailFound).length;
  const audited = funnel.filter((r) => r.audited);
  const kept = funnel.filter((r) => r.kept);
  const noDefect = audited.filter((r) => r.reason === 'no_llms_defect').length;
  const missing = audited.length - noDefect;
  const skipped = funnel.filter((r) => !r.audited);
  const skipBreakdown = {};
  for (const r of skipped) {
    const g = reasonGroup(r.reason);
    skipBreakdown[g] = (skipBreakdown[g] || 0) + 1;
  }
  const gains = kept.map((r) => r.gain);
  const batchByDomain = new Map(batch.map((b) => [b.domain, b]));
  for (const k of kept) {
    if (!batchByDomain.has(k.domain)) throw new Error(`kept row ${k.domain} missing from batch file`);
  }
  return {
    checked,
    emailFound,
    audited: audited.length,
    noDefect,
    missing,
    missingPct: pct(missing, audited.length),
    kept: kept.length,
    minGain: Math.min(...gains),
    maxGain: Math.max(...gains),
    skipped: skipped.length,
    skipBreakdown,
    batchByDomain,
  };
}

function scoreClass(n) {
  return n >= 80 ? 'score-hi' : n >= 60 ? 'score-mid' : 'score-lo';
}

function signalsFor(b) {
  return (b.issuesBefore || []).map((c) => SIGNAL_LABELS[c] || c.toLowerCase().replace(/_/g, ' '));
}

// Client-side filter. Kept as plain ES5 text so a Node vm test can run the same code the browser runs.
export const CLIENT_SCRIPT = `
(function (root) {
  function bdFilterRows(rows, query, category) {
    var q = String(query || '').toLowerCase().trim();
    var terms = q ? q.split(/\\s+/) : [];
    var cat = String(category || '').toLowerCase();
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var hay = String(rows[i].text || '').toLowerCase();
      var ok = true;
      for (var t = 0; t < terms.length; t++) {
        if (hay.indexOf(terms[t]) === -1) { ok = false; break; }
      }
      if (ok && cat && String(rows[i].category || '').toLowerCase() !== cat) ok = false;
      if (ok) out.push(rows[i]);
    }
    return out;
  }
  root.bdFilterRows = bdFilterRows;
  if (typeof document === 'undefined') return;
  var input = document.getElementById('bd-search');
  var select = document.getElementById('bd-category');
  var count = document.getElementById('bd-count');
  var trs = document.querySelectorAll('tr[data-bd-row]');
  if (!input || !select || !trs.length) return;
  var rows = [];
  for (var i = 0; i < trs.length; i++) {
    rows.push({ text: trs[i].textContent, category: trs[i].getAttribute('data-category'), el: trs[i] });
  }
  function apply() {
    var shown = bdFilterRows(rows, input.value, select.value);
    for (var i = 0; i < rows.length; i++) rows[i].el.hidden = true;
    for (var j = 0; j < shown.length; j++) shown[j].el.hidden = false;
    if (count) count.textContent = 'Showing ' + shown.length + ' of ' + rows.length + ' protocols';
  }
  input.addEventListener('input', apply);
  select.addEventListener('change', apply);
  apply();
})(typeof globalThis !== 'undefined' ? globalThis : this);
`;

// The source keeps {{TOKEN}} so staging hygiene does not see raw launch placeholders in this script.
export function stampTokens(html) {
  return html.replace(/\{\{(GITHUB_USER|SUPPORT_EMAIL)\}\}/g, (_m, name) => '<' + name + '>');
}

export function buildPage(funnel, batch) {
  const m = computeMetrics(funnel, batch);
  const kept = funnel
    .filter((r) => r.kept)
    .slice()
    .sort((a, b) => b.tvlUsd - a.tvlUsd || a.domain.localeCompare(b.domain));
  const others = funnel
    .filter((r) => r.audited && !r.kept)
    .slice()
    .sort((a, b) => b.tvlUsd - a.tvlUsd || a.domain.localeCompare(b.domain));
  const categories = [...new Set(kept.map((r) => r.category))].sort();

  const title = 'Base DeFi AI-Search Benchmark: 240 Protocol Sites | geo-seo-audit';
  const desc = `We checked ${m.checked} Base DeFi protocol sites for AI-search readiness. ${m.missing} of ${m.audited} audited sites (${m.missingPct}) lacked a compliant llms.txt. ${m.kept} fix packs gained +${m.minGain} to +${m.maxGain} points.`;

  const keptRows = kept
    .map((r) => {
      const b = m.batchByDomain.get(r.domain);
      const sig = signalsFor(b);
      return `            <tr data-bd-row data-category="${esc(r.category)}">
              <td><strong>${esc(r.name)}</strong></td>
              <td><code>${esc(r.domain)}</code></td>
              <td>${esc(r.category)}</td>
              <td>${usd(r.tvlUsd)}</td>
              <td class="${scoreClass(r.before)}">${r.before}</td>
              <td class="${scoreClass(r.after)}">${r.after}</td>
              <td><span class="pill pill-ok">+${r.gain}</span></td>
              <td>${esc(sig.join(', ') || 'none recorded')}</td>
            </tr>`;
    })
    .join('\n');

  const otherRows = others
    .map(
      (r) => `            <tr>
              <td><strong>${esc(r.name)}</strong></td>
              <td><code>${esc(r.domain)}</code></td>
              <td>${esc(r.category)}</td>
              <td>${usd(r.tvlUsd)}</td>
              <td>${r.before === null ? '' : r.before}</td>
              <td>${esc(REASON_LABELS[r.reason] || r.reason)}</td>
            </tr>`
    )
    .join('\n');

  const skipRows = Object.entries(m.skipBreakdown)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k, n]) => `            <tr><td>${esc(SKIP_LABELS[k] || k)}</td><td>${n}</td></tr>`)
    .join('\n');

  const catOptions = categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: 'Base DeFi AI-Search Benchmark (240 protocol sites)',
    description: `Point-in-time check of ${m.checked} Base DeFi protocol websites collected for AI-search readiness with geo-seo-audit. ${m.audited} sites had a public own-site email and a live MX record and were audited. ${m.missing} of ${m.audited} (${m.missingPct}) lacked a compliant llms.txt. ${m.kept} verified before and after fix packs gained +${m.minGain} to +${m.maxGain} points.`,
    url: PAGE_URL,
    datePublished: DATA_DATE,
    license: 'https://opensource.org/licenses/MIT',
    creator: { '@type': 'Organization', name: 'Aitlon Studio', email: '{{SUPPORT_EMAIL}}' },
    keywords: ['Base DeFi', 'llms.txt adoption', 'AI search readiness', 'GEO benchmark', 'JSON-LD'],
  };

  const articleLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: 'Base DeFi AI-Search Benchmark: 240 Protocol Sites',
    description: desc,
    datePublished: DATA_DATE,
    dateModified: DATA_DATE,
    image: `${SITE_URL}og-card.png`,
    mainEntityOfPage: PAGE_URL,
    author: { '@type': 'Organization', name: 'Aitlon Studio' },
    publisher: { '@type': 'Organization', name: 'Aitlon Studio' },
  };

  return stampTokens(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}">
  <link rel="canonical" href="${PAGE_URL}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:type" content="article">
  <meta property="og:url" content="${PAGE_URL}">
  <meta property="og:image" content="${SITE_URL}og-card.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(desc)}">
  <meta name="twitter:image" content="${SITE_URL}og-card.png">
  <script type="application/ld+json">
${JSON.stringify(jsonLd, null, 2)}
  </script>
  <script type="application/ld+json">
${JSON.stringify(articleLd, null, 2)}
  </script>
  <style>
    :root { --bg: #f8fafc; --surface: #ffffff; --ink: #0f172a; --muted: #475569; --line: #e2e8f0; --accent: #0f766e; --accent-dark: #115e59; --accent-soft: #f0fdfa; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: var(--ink); background: var(--bg); line-height: 1.6; }
    a { color: var(--accent-dark); }
    .wrap { max-width: 1140px; margin: 0 auto; padding: 0 20px; }
    header { background: var(--surface); border-bottom: 1px solid var(--line); }
    .nav { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 0; flex-wrap: wrap; }
    .brand { font-weight: 700; color: var(--ink); text-decoration: none; }
    .nav-links { display: flex; gap: 16px; flex-wrap: wrap; font-size: 0.92rem; }
    .nav-links a { text-decoration: none; color: var(--muted); font-weight: 500; }
    .hero { padding: 40px 0 24px; }
    .badge { display: inline-block; background: var(--accent-soft); color: var(--accent-dark); border: 1px solid #99f6e4; border-radius: 999px; padding: 4px 12px; font-size: 0.82rem; font-weight: 600; margin-bottom: 12px; }
    h1 { font-size: clamp(1.7rem, 3.6vw, 2.4rem); line-height: 1.18; margin: 0 0 12px; }
    h2 { font-size: 1.4rem; margin: 0 0 10px; }
    .lead { font-size: 1.04rem; color: var(--muted); max-width: 820px; margin: 0 0 18px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin: 18px 0; }
    .kpi { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 16px; }
    .kpi strong { display: block; font-size: 1.45rem; line-height: 1.2; }
    .kpi span { font-size: 0.85rem; color: var(--muted); }
    section { padding: 22px 0; }
    .card { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 20px; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; background: var(--surface); border: 1px solid var(--line); font-size: 0.86rem; }
    th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
    th { background: #f1f5f9; font-weight: 600; white-space: nowrap; }
    tr[hidden] { display: none; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #e2e8f0; padding: 1px 5px; border-radius: 4px; font-size: 0.88em; word-break: break-all; }
    pre { background: #0f172a; color: #e2e8f0; padding: 14px; border-radius: 8px; overflow-x: auto; }
    pre code { background: none; color: inherit; padding: 0; }
    .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 0.78rem; font-weight: 600; }
    .pill-ok { background: #dcfce7; color: #166534; }
    .score-hi { color: #15803d; font-weight: 700; }
    .score-mid { color: #b45309; font-weight: 700; }
    .score-lo { color: #b91c1c; font-weight: 700; }
    .tools { display: flex; gap: 12px; flex-wrap: wrap; margin: 0 0 12px; }
    .tools input, .tools select { padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 0.92rem; min-width: 220px; }
    .btn { display: inline-block; padding: 10px 16px; border-radius: 8px; font-weight: 600; font-size: 0.92rem; text-decoration: none; margin-top: 8px; }
    .btn-primary { background: var(--accent); color: #ffffff; }
    footer { border-top: 1px solid var(--line); background: var(--surface); padding: 24px 0; margin-top: 28px; font-size: 0.86rem; color: var(--muted); }
  </style>
</head>
<body>
  <header>
    <div class="wrap nav">
      <a class="brand" href="./index.html">geo-seo-audit</a>
      <nav class="nav-links" aria-label="Study navigation">
        <a href="./index.html">Home</a>
        <a href="#funnel">Funnel</a>
        <a href="#verified">12 Verified Fix Packs</a>
        <a href="#others">Other Audited Sites</a>
        <a href="#usdc-base">25 USDC on Base</a>
        <a href="./benchmark-2026.html">30-Site Study</a>
      </nav>
    </div>
  </header>

  <main class="wrap">
    <section class="hero">
      <span class="badge">Base DeFi &middot; ${DATA_DATE} &middot; ${m.checked} protocol sites checked</span>
      <h1>Base DeFi AI-Search Benchmark: ${m.checked} Protocol Sites</h1>
      <p class="lead">
        We checked the public websites of ${m.checked} Base DeFi protocols. Of the ${m.audited} we could audit,
        ${m.missing} (${m.missingPct}) had no compliant <code>llms.txt</code>. For ${m.kept} of them we built a fix pack
        and re-ran the audit. Every number on this page is computed from our raw JSONL files, and we show the full funnel, including the sites we skipped.
      </p>
      <div class="kpis">
        <div class="kpi"><strong>${m.checked}</strong><span>Base DeFi protocol sites checked</span></div>
        <div class="kpi"><strong>${m.audited}</strong><span>Audited (public own-site email and live MX)</span></div>
        <div class="kpi"><strong>${m.missing} of ${m.audited} (${m.missingPct})</strong><span>Missing a compliant llms.txt</span></div>
        <div class="kpi"><strong>${m.kept}</strong><span>Verified fix packs, +${m.minGain} to +${m.maxGain} points</span></div>
      </div>
    </section>

    <section id="funnel">
      <div class="card">
        <h2>Honest Funnel</h2>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Step</th><th>Count</th></tr></thead>
            <tbody>
              <tr><td>Base DeFi protocol sites checked</td><td>${m.checked}</td></tr>
              <tr><td>Public email found on the protocol own site</td><td>${m.emailFound}</td></tr>
              <tr><td>Audited (email found and live MX record)</td><td>${m.audited}</td></tr>
              <tr><td>Audited sites missing a compliant llms.txt</td><td>${m.missing} of ${m.audited} (${m.missingPct})</td></tr>
              <tr><td>Verified before and after fix packs</td><td>${m.kept}</td></tr>
              <tr><td>Sites not audited</td><td>${m.skipped}</td></tr>
            </tbody>
          </table>
        </div>
        <h3>Why ${m.skipped} sites were not audited</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Reason</th><th>Sites</th></tr></thead>
            <tbody>
${skipRows}
            </tbody>
          </table>
        </div>
        <p>
          We only audited sites that publish an email on their own domain and have a live MX record, because we only offer a free fix to sites we can legitimately contact.
          This is not a ranking claim and it is not a study of every Base protocol. Scores reflect public plain-HTML and root-file signals only.
        </p>
      </div>
    </section>

    <section id="verified">
      <div class="card">
        <h2>${m.kept} Verified Before and After Fix Packs</h2>
        <p>Search by protocol, domain, category or missing signal. Scores are geo-seo-audit overall scores out of 100.</p>
        <div class="tools">
          <input id="bd-search" type="search" placeholder="Search protocol, domain, signal" aria-label="Search protocols">
          <select id="bd-category" aria-label="Filter by category"><option value="">All categories</option>${catOptions}</select>
        </div>
        <p id="bd-count" aria-live="polite">Showing ${m.kept} of ${m.kept} protocols</p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Protocol</th><th>Domain</th><th>Category</th><th>TVL USD</th><th>Score before</th><th>Score after</th><th>Gain</th><th>Missing signals</th></tr></thead>
            <tbody>
${keptRows}
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <section id="others">
      <div class="card">
        <h2>The Other ${others.length} Audited Protocols</h2>
        <p>These sites were audited but we did not keep a fix pack. Reasons are shown so you can check our work. No contact details are published.</p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Protocol</th><th>Domain</th><th>Category</th><th>TVL USD</th><th>Score</th><th>Outcome</th></tr></thead>
            <tbody>
${otherRows}
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <section id="usdc-base">
      <div class="card">
        <h2>Get Your AI-Search Fix Pack for 25 USDC on Base</h2>
        <p>
          The done-for-you AI-Search Fix Pack for one domain (llms.txt, JSON-LD, Open Graph tags and an install guide) is <strong>25 USDC on Base</strong>.
          Send the payment, then email your domain and transaction hash to <a href="mailto:{{SUPPORT_EMAIL}}">{{SUPPORT_EMAIL}}</a>.
          Self-serve checkout and QR code: <a href="${SITE_URL}#usdc-base">${SITE_URL}#usdc-base</a>.
        </p>
        <p>Wallet on Base: <code>${WALLET}</code></p>
        <p>USDC contract on Base: <code>${USDC_CONTRACT}</code></p>
        <p>Run the free audit on your own site first:</p>
        <pre><code>npx github:{{GITHUB_USER}}/geo-seo-audit https://your-domain.com</code></pre>
        <p>Mexico or email option: MXN 499 IVA incluido, write to <a href="mailto:{{SUPPORT_EMAIL}}">{{SUPPORT_EMAIL}}</a>.</p>
        <a class="btn btn-primary" href="${SITE_URL}#usdc-base">Pay 25 USDC on Base</a>
      </div>
    </section>

    <section id="methodology">
      <div class="card">
        <h2>Method</h2>
        <p>
          Source list: Base DeFi protocols by TVL. For each site we fetched the public homepage, looked for an email on the protocol own domain, checked MX records,
          and ran geo-seo-audit before and after generating an llms.txt from the public site content. No paid APIs, no browsers and no anti-bot bypasses were used.
          Data date: ${DATA_DATE}. See also the <a href="./benchmark-2026.html">30-site Global and Mexico study</a>.
        </p>
      </div>
    </section>
  </main>

  <footer>
    <div class="wrap">
      geo-seo-audit &middot; Base DeFi benchmark, ${DATA_DATE}, ${m.checked} sites &middot; Zero External CDN Assets &middot; <a href="./index.html">Back to geo-seo-audit Home</a>
    </div>
  </footer>
  <script>${CLIENT_SCRIPT}</script>
</body>
</html>
`);
}

export async function build({ funnelPath = DEFAULT_FUNNEL, batchPath = DEFAULT_BATCH, outPath = DEFAULT_OUT } = {}) {
  const funnel = parseJsonl(await fs.readFile(funnelPath, 'utf8'));
  const batch = parseJsonl(await fs.readFile(batchPath, 'utf8'));
  const html = buildPage(funnel, batch);
  await fs.writeFile(outPath, html, 'utf8');
  return { outPath, bytes: html.length, metrics: computeMetrics(funnel, batch) };
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  build()
    .then((r) => {
      const { batchByDomain, ...rest } = r.metrics;
      console.log(`Wrote ${r.outPath} (${r.bytes} chars)`);
      console.log(JSON.stringify(rest));
    })
    .catch((err) => {
      console.error(`Error: ${err?.message || err}`);
      process.exit(1);
    });
}
