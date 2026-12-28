#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TARGET_FILES = [
  'src/config.js',
  'package.json',
  'server.json',
  'README.md',
  'docs/index.html',
  'docs/es/index.html',
  'docs/benchmark-2026.html',
  'docs/robots.txt',
  'docs/sitemap.xml',
  'docs/llms.txt',
  'docs/llms-full.txt',
];

export const FREE_LAUNCH_EXTRA_FILES = [
  'bin/geo-seo-audit.js',
  'src/mcp-server.js',
  'src/license.js',
  'docs/samples/llms.txt',
  'BENCHMARK_30.md',
  'SITEMAP_PROOF.md',
  'examples/geo-seo-ci.yml',
  '.actor/input_schema.json',
  'scripts/configure-launch.js',
  'scripts/test-sitemap-live.js',
  'tests/auditor.test.js',
  'tests/es-landing.test.js',
  'tests/generators.test.js',
  'tests/license.test.js',
  'tests/mcp.test.js',
  'tests/packaging.test.js',
  'tests/sitemap-ci.test.js',
  'tests/v042.test.js',
];

export const PLACEHOLDER_KEYS = [
  '<GITHUB_USER>',
  '<POLAR_ORG_ID>',
  '<POLAR_BENEFIT_ID>',
  '<POLAR_CHECKOUT_URL>',
  '<MERCADO_PAGO_URL>',
  '<SUPPORT_EMAIL>',
];

const GITHUB_USER_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@<>"']+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const UNSAFE_CHARS_RE = /[<>"'\r\n\t\s]/;
const REMAINING_PLACEHOLDER_RE =
  /<(GITHUB_USER|POLAR_ORG_ID|POLAR_BENEFIT_ID|POLAR_CHECKOUT_URL|MERCADO_PAGO_URL|SUPPORT_EMAIL)>/g;

export const FREE_LAUNCH_FILES_WITH_MAILTO = [
  'docs/index.html',
  'docs/es/index.html',
  'README.md',
  'docs/llms.txt',
  'docs/llms-full.txt',
];

export const FREE_LAUNCH_FORBIDDEN_URL_RE =
  /(?:buy\.example\.invalid|example\.invalid\/checkout|mpago\.la|paymentprovider\.com|mercadolibre\.com)/i;

export function printHelp() {
  console.log(`configure-launch.js - Stamp launch values into geo-seo-audit

Usage:
  node scripts/configure-launch.js \\
    --github-user <username> \\
    --polar-org-id <uuid> \\
    [--polar-benefit-id <uuidv4>] \\
    --polar-url <https://...> \\
    --mp-url <https://...> \\
    --support-email <email> \\
    [--dir <path>] [--dry-run]

Free launch mode (no checkout URLs or Pro org ID required):
  node scripts/configure-launch.js \\
    --github-user <username> \\
    --support-email <email> \\
    --free-launch \\
    [--dir <path>] [--dry-run]

Options:
  --github-user <user>        GitHub username or org (alphanumeric and hyphens)
  --polar-org-id <uuid>       example.invalid organization UUID (required unless --free-launch)
  --polar-benefit-id <uuid>   Optional example.invalid License Key Benefit UUIDv4 (defaults to empty string)
  --polar-url <url>           example.invalid Checkout Link URL (required unless --free-launch)
  --mp-url <url>              Payment provider Link de pago URL (required unless --free-launch)
  --support-email <email>     Public support email address
  --free-launch               Replace all paid checkout links with support email mailto lines
  --dir <path>                Target geo-seo-audit directory (defaults to package root)
  --dry-run                   Validate and preview changes without modifying files
  --help, -h                  Show this help text
`);
}

export function parseArgs(argv) {
  const defaultDir = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
  const args = {
    githubUser: '',
    polarOrgId: '',
    polarBenefitId: '',
    polarUrl: '',
    mpUrl: '',
    supportEmail: '',
    dir: defaultDir,
    dryRun: false,
    freeLaunch: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--dry-run') args.dryRun = true;
    else if (token === '--free-launch') args.freeLaunch = true;
    else if (token === '--github-user') args.githubUser = argv[++i] || '';
    else if (token === '--polar-org-id') args.polarOrgId = argv[++i] || '';
    else if (token === '--polar-benefit-id') args.polarBenefitId = argv[++i] || '';
    else if (token === '--polar-url') args.polarUrl = argv[++i] || '';
    else if (token === '--mp-url') args.mpUrl = argv[++i] || '';
    else if (token === '--support-email') args.supportEmail = argv[++i] || '';
    else if (token === '--dir') args.dir = path.resolve(argv[++i] || defaultDir);
    else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }

  return args;
}

function isValidHttpsUrl(raw) {
  if (typeof raw !== 'string' || !raw || UNSAFE_CHARS_RE.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname) && parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

export function validateOptions(opts) {
  const errors = [];
  if (!GITHUB_USER_RE.test(String(opts.githubUser || ''))) {
    errors.push('Invalid or missing --github-user (expected GitHub username: letters, digits, hyphens).');
  }
  if (!opts.freeLaunch) {
    if (!UUID_RE.test(String(opts.polarOrgId || ''))) {
      errors.push('Invalid or missing --polar-org-id (expected standard UUID format).');
    }
    const benefitId = typeof opts.polarBenefitId === 'string' ? opts.polarBenefitId.trim() : '';
    if (benefitId && !UUID_V4_RE.test(benefitId)) {
      errors.push('Invalid --polar-benefit-id (expected standard UUIDv4 format when provided).');
    }
    if (!isValidHttpsUrl(opts.polarUrl)) {
      errors.push('Invalid or missing --polar-url (expected clean https:// URL).');
    }
    if (!isValidHttpsUrl(opts.mpUrl)) {
      errors.push('Invalid or missing --mp-url (expected clean https:// URL).');
    }
  }
  if (!EMAIL_RE.test(String(opts.supportEmail || ''))) {
    errors.push('Invalid or missing --support-email (expected valid email address).');
  }
  if (!opts.dir || typeof opts.dir !== 'string') {
    errors.push('Invalid --dir path.');
  }
  return errors;
}

function replaceExact(text, from, to) {
  if (!text.includes(from)) return text;
  return text.split(from).join(to);
}

function replaceBetweenMarkers(text, startMarker, endMarker, replacement) {
  const start = text.indexOf(startMarker);
  if (start === -1) return text;
  const end = text.indexOf(endMarker, start);
  if (end === -1) return text;
  return text.slice(0, start) + replacement + text.slice(end + endMarker.length);
}

function buildFreeReadme() {
  return [
    '# geo-seo-audit (v0.4.2)',
    '',
    'Plain-HTTP AI-crawler `/robots.txt`, Technical SEO, XML sitemap, JSON-LD schema, and `llmstxt.org` compliance auditor and generator. Runs on Node.js 22+ with zero headless browsers, zero proxies, and one runtime dependency (`cheerio`).',
    '',
    '- **Website & Live Sample Reports:** https://<GITHUB_USER>.github.io/geo-seo-audit/',
    '- **2026 Global + Mexico Benchmark Study (N=30):** https://<GITHUB_USER>.github.io/geo-seo-audit/benchmark-2026.html',
    '- **Source Code:** https://github.com/<GITHUB_USER>/geo-seo-audit',
    '- **Pro & Fix Pack:** Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to [<SUPPORT_EMAIL>](mailto:<SUPPORT_EMAIL>).',
    '- **Support:** [<SUPPORT_EMAIL>](mailto:<SUPPORT_EMAIL>)',
    '',
    '## Verified Plain-HTTP Benchmarks (2026-12-26)',
    '',
    '- **v0.4.0 Whole-Site `--from-sitemap` Proof (`SITEMAP_PROOF.md`):** 15/15 pages audited cleanly (99/100 overall, 191 ms median) on a global SaaS benchmark target and `cliento.mx` 15/15 pages audited cleanly (74/100 overall, 394 ms median, catching missing JSON-LD subpages), plus free CI regression gates (`--fail-under`, `--fail-on-ai-block`, exit code `3`).',
    '- **30-Site Global + Mexico `--batch` Study (`BENCHMARK_30.md`, v0.4.0 compatible):** 28/30 fetched cleanly over plain HTTP (93.3% overall: 15/15 Global, 13/15 Mexico, 2 WAF blocks reported honestly), **952 ms** median single-site latency (12.6 s total batch), **86.7% Global vs. 53.8% Mexico** `/llms.txt` adoption, and a **14.4-point GEO score gap** (83.3 Global vs. 68.9 Mexico).',
    '- **20-Site Gate 1 Spot-Check (`BENCHMARK.md`):** 20/20 HTTP 200 (1,275 ms median latency) and 5/5 independent `curl` / Python `urllib` verification (100% match).',
    '',
    '## What It Checks',
    '',
    'For any public website URL, `geo-seo-audit` fetches the homepage, `/robots.txt`, `/sitemap.xml`, `/llms.txt`, and `/llms-full.txt` in parallel over plain HTTP and computes transparent 0 to 100 `geoScore`, `seoScore`, and `overallScore` values:',
    '',
    '- **AI Crawler Policy (`/robots.txt`):** Explicit allow/disallow matrix for `GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, and `CCBot`, plus declared sitemap URLs.',
    '- **Plain-HTML Technical SEO:** HTTP status, latency, ISO-8859-1/UTF-8 aware `<title>`, meta description, canonical link, `lang`, `<h1>` count, Open Graph, Twitter Card, and internal navigation links.',
    '- **Structured Data (JSON-LD):** Valid JSON-LD script blocks, schema `@type` detection, and malformed JSON reporting.',
    '- **XML Sitemap (`/sitemap.xml` or `robots.txt` Sitemap):** Reachability, valid XML (`urlset` or `sitemapindex`), and sampled URL count.',
    '- **LLM Discovery (`/llms.txt` and `/llms-full.txt`):** Presence (rejecting HTML soft-404 pages) and `llmstxt.org` Markdown compliance (`# Title`, `> Summary`, `## Section`, Markdown links).',
    '',
    '## Quick Start (CLI)',
    '',
    'Run directly with `npx` on Node.js 22+ (no global install needed):',
    '',
    '```bash',
    'npx -y geo-seo-audit https://example.com',
    'npx -y geo-seo-audit https://example.com --json',
    'npx -y geo-seo-audit https://bitso.com --lang es',
    '',
    '# Print copy-paste MCP config JSON (claude, cursor, vscode, windsurf)',
    'npx -y geo-seo-audit --mcp-config claude',
    '```',
    '',
    '### CI / CD Regression Gate (Free)',
    '',
    'Block deploys that accidentally disallow `GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, or `CCBot` in `/robots.txt`, or drop below your target score. CI gate failures exit cleanly with code **`3`**:',
    '',
    '```bash',
    'npx -y geo-seo-audit https://example.com --fail-under 80 --fail-on-ai-block',
    '```',
    '',
    'A copy-paste GitHub Actions workflow template for the free single-URL check is included at `examples/geo-seo-ci.yml`.',
    '',
    '### Pro Version (Coming Soon)',
    '',
    'Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to [<SUPPORT_EMAIL>](mailto:<SUPPORT_EMAIL>).',
    '',
    '## MCP Stdio Server (Claude Desktop, Cursor, Windsurf)',
    '',
    'Start the JSON-RPC 2.0 MCP stdio server with `npx -y geo-seo-audit --mcp`. It exposes three tools:',
    '',
    '- `audit_site_geo_seo`: Free single-URL GEO and Technical SEO audit.',
    '- `generate_llms_txt`: Generates an `llmstxt.org`-compliant `/llms.txt` draft and `/robots.txt` AI-crawler patch. Full Pro output is coming soon.',
    '- `audit_sitemap_geo_seo`: Discovers and audits same-origin pages from `/sitemap.xml` (free for up to 3 pages; Pro up to 250 pages is coming soon).',
    '',
    'Add this snippet to your MCP client config (`Claude Desktop`, `Cursor`, or `Windsurf`):',
    '',
    '```json',
    '{',
    '  "mcpServers": {',
    '    "geo-seo-audit": {',
    '      "command": "npx",',
    '      "args": ["-y", "geo-seo-audit", "--mcp"]',
    '    }',
    '  }',
    '}',
    '```',
    '',
    '## Pricing & Offers',
    '',
    '- **Free CLI, CI Gate & MCP (USD 0 / MXN 0):** Single-URL GEO and Technical SEO audit in terminal, JSON, or Markdown output, CI regression gates (`--fail-under`, `--fail-on-ai-block`), GitHub Actions workflow template (`examples/geo-seo-ci.yml`), plus the `audit_site_geo_seo` MCP tool.',
    '- **Pro Version & Done-for-You Fix Pack:** Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to [<SUPPORT_EMAIL>](mailto:<SUPPORT_EMAIL>).',
    '',
    '## Resumen en Español (México y LatAm)',
    '',
    '`geo-seo-audit` audita cualquier sitio web público por HTTP plano (sin navegadores pesados ni proxies) para revisar bloqueo de bots de IA en `/robots.txt`, SEO técnico HTML, `/sitemap.xml`, datos estructurados JSON-LD y cumplimiento `llmstxt.org`.',
    '',
    '- **Auditoría gratuita:** Ejecuta `npx -y geo-seo-audit https://tusitio.mx --lang es` desde tu terminal.',
    '- **Versión Pro próximamente y paquete listo para subir:** Versión Pro próximamente. Para avisarte, o para el paquete listo para subir (MXN 499 IVA incluido: escribimos tu llms.txt, datos estructurados y etiquetas Open Graph), escríbenos a [<SUPPORT_EMAIL>](mailto:<SUPPORT_EMAIL>).',
    '',
    '## Local Development & Testing',
    '',
    '```bash',
    'npm install',
    'npm test',
    'nice -n 15 node scripts/benchmark-30.js',
    '```',
    '',
    '## License & Support',
    '',
    'MIT License (see `LICENSE`). For support, email [<SUPPORT_EMAIL>](mailto:<SUPPORT_EMAIL>).',
    '',
  ].join('\n');
}

function buildFreeLlmsTxt() {
  return [
    '# geo-seo-audit v0.4.2',
    '',
    '> Plain-HTTP AI-crawler robots.txt, whole-site XML sitemap, JSON-LD schema, CI regression gate, and llmstxt.org technical SEO auditor + MCP stdio server for Node.js 22+ (1 runtime dependency: cheerio).',
    '',
    '## Documentation & Live Samples',
    '',
    '- [Landing Page & Quick Start](https://<GITHUB_USER>.github.io/geo-seo-audit/): CLI commands, MCP setup, benchmark summary, and contact info.',
    '- [Página en Español (México)](https://<GITHUB_USER>.github.io/geo-seo-audit/es/): Auditoría GEO y SEO técnico en México, prueba viva MX/LatAm y preguntas frecuentes.',
    '- [2026 Global + Mexico GEO & SEO Benchmark (N=30)](https://<GITHUB_USER>.github.io/geo-seo-audit/benchmark-2026.html): Verified 30-site plain-HTTP study (28/30 fetched, 952 ms median).',
    '- [Expanded Markdown Reference (llms-full.txt)](https://<GITHUB_USER>.github.io/geo-seo-audit/llms-full.txt): Full CLI flags, MCP tools, verified metrics, and contact details.',
    '- [Whole-Site Sitemap Audit Sample (EN HTML)](https://<GITHUB_USER>.github.io/geo-seo-audit/samples/sitemap-audit-en.html): Live 15-page `--from-sitemap` crawl of `cliento.mx`.',
    '- [Single-Site White-Label Sample (EN HTML)](https://<GITHUB_USER>.github.io/geo-seo-audit/samples/report-en.html): Live benchmark report (100/100 GEO + 100/100 SEO).',
    '- [Spanish Client Report Sample (ES HTML)](https://<GITHUB_USER>.github.io/geo-seo-audit/samples/report-es.html): Live `bitso.com` Spanish report.',
    '- [Generated llms.txt Sample](https://<GITHUB_USER>.github.io/geo-seo-audit/samples/llms.txt): Sample `llmstxt.org` Markdown export.',
    '',
    '## Source, Pro & Support',
    '',
    '- [GitHub Repository (MIT License)](https://github.com/<GITHUB_USER>/geo-seo-audit): Source code, tests, and GitHub Actions CI gate template.',
    '- [Pro version and fix pack](mailto:<SUPPORT_EMAIL>): Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to <SUPPORT_EMAIL>.',
    '- [Support Email](mailto:<SUPPORT_EMAIL>): Questions and support.',
    '',
  ].join('\n');
}

function buildFreeLlmsFullTxt() {
  return [
    '# geo-seo-audit v0.4.2 (Full Reference)',
    '',
    '> Plain-HTTP AI-crawler robots.txt, whole-site XML sitemap, JSON-LD schema, CI regression gate, and llmstxt.org technical SEO auditor and MCP stdio server built for Node.js 22+ with only one runtime dependency (`cheerio`).',
    '',
    '## Overview',
    '',
    '`geo-seo-audit` audits public websites over plain HTTP without headless browsers, proxies, or analytics telemetry. Every run checks `/robots.txt` for six AI crawlers (`GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, `CCBot`), validates `/sitemap.xml` (both `urlset` and `sitemapindex`), parses JSON-LD structured data, checks HTML SEO metadata, and validates `/llms.txt` and `/llms-full.txt` against `llmstxt.org`.',
    '',
    '- Landing page: https://<GITHUB_USER>.github.io/geo-seo-audit/',
    '- 30-site Global + Mexico study: https://<GITHUB_USER>.github.io/geo-seo-audit/benchmark-2026.html',
    '- GitHub repository: https://github.com/<GITHUB_USER>/geo-seo-audit',
    '- License: MIT',
    '- Support email: <SUPPORT_EMAIL>',
    '',
    '## CLI Flags & Usage',
    '',
    '```bash',
    '# Free single-site audit',
    'npx -y geo-seo-audit https://example.com',
    '',
    '# Free CI/CD regression gate (exits with code 3 on failure)',
    'npx -y geo-seo-audit https://example.com --fail-under 80 --fail-on-ai-block',
    '',
    '# Free Spanish terminal output',
    'npx -y geo-seo-audit https://tusitio.mx --lang es',
    '',
    '# Start local MCP stdio server',
    'npx -y geo-seo-audit --mcp',
    '```',
    '',
    'Key flags:',
    '- `--json`: emit machine-readable JSON output.',
    '- `--lang en|es`: switch terminal and generated report language (English or Spanish).',
    '- `--fail-under <0-100>`: free CI gate; exits with code `3` if overall score is below threshold.',
    '- `--fail-on-ai-block`: free CI gate; exits with code `3` if any of the 6 tracked AI bots is disallowed at root.',
    '- `--from-sitemap`: Pro whole-site crawl (coming soon).',
    '- `--max-pages <n>`: maximum pages to crawl in `--from-sitemap` mode (coming soon).',
    '- `--batch <file>`: Pro batch mode (coming soon).',
    '- `--out-html <file>`, `--out-csv <file>`, `--out-md <file>`, `--out-robots <file>`: Pro file exports (coming soon).',
    '- `--pack-dir <dir>`: Pro client delivery folder (coming soon).',
    '- `--brand <name>`: white-label brand header for Pro exports (coming soon).',
    '- `--pro-key <key>`: reserved for the coming Pro version; no license keys are issued today.',
    '- `--verify-key`: validates a Pro key without a target URL (reserved for the coming Pro version).',
    '- `--mcp-config [claude|cursor|vscode|windsurf]`: prints copy-paste MCP config JSON with a fixed key placeholder.',
    '- `--mcp`: starts MCP stdio JSON-RPC server.',
    '',
    '## MCP Server Tools',
    '',
    '- `audit_site_geo_seo`: Free tool that audits a single public URL and returns GEO score, SEO score, overall score, 6-bot AI crawler matrix, sitemap status, JSON-LD types, and `llms.txt` compliance.',
    '- `generate_llms_txt`: Free preview of `llms.txt` generation and `/robots.txt` patch.',
    '- `audit_sitemap_geo_seo`: Discovers and audits same-origin pages from `/sitemap.xml` (free for up to 3 pages; Pro up to 250 pages is coming soon).',
    '',
    '## Verified Benchmark Metrics (2026-12-26)',
    '',
    '30-site Global + Mexico plain-HTTP study (15 Global + 15 Mexico, collected 2026-12-26 with `v0.3.0`, concurrency 4, 12 s timeout, zero proxies):',
    '- Fetch success: 28 / 30 (93.3%: 15/15 Global, 13/15 Mexico; 2 WAF blocks on `unam.mx` and `bind.com.mx` reported honestly).',
    '- Median single-site latency: 952 ms (803 ms Global, 1,203 ms Mexico).',
    '- Mean GEO score: 83.3 Global vs 68.9 Mexico (14.4-point gap).',
    '- `/llms.txt` adoption: 86.7% Global (13/15) vs 53.8% Mexico (7/13).',
    '- `/llms-full.txt` adoption: 53.3% Global (8/15) vs 0.0% Mexico (0/13).',
    '- Valid XML sitemap: 100.0% Global (15/15) vs 76.9% Mexico (10/13).',
    '- Live v0.4.0 `--from-sitemap` sample (`cliento.mx`): 105 URLs discovered, 15/15 HTTP 200, 394 ms median, Overall Site 74/100.',
    '',
    '## Pro Version & Fix Pack',
    '',
    '1. **Free CLI & MCP (`USD 0`, MIT License):** Single-URL audit, free CI gates (`--fail-under`, `--fail-on-ai-block`), 6-bot AI matrix, JSON/Markdown/MCP output.',
    '2. **Pro & Done-for-You Fix Pack:** Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to <SUPPORT_EMAIL> (mailto:<SUPPORT_EMAIL>).',
    '',
  ].join('\n');
}

function transformIndexEn(text) {
  let out = text;

  out = replaceExact(
    out,
    `    "offers": [
      {
        "@type": "Offer",
        "name": "Free CLI & MCP Server",
        "price": "0",
        "priceCurrency": "USD",
        "availability": "https://schema.org/InStock",
        "url": "https://<GITHUB_USER>.github.io/geo-seo-audit/#quickstart"
      },
      {
        "@type": "Offer",
        "name": "Pro License (One-Time via example.invalid)",
        "price": "19",
        "priceCurrency": "USD",
        "availability": "https://schema.org/InStock",
        "url": "<POLAR_CHECKOUT_URL>"
      },
      {
        "@type": "Offer",
        "name": "Auditoria GEO + SEO Tecnico MX (Payment provider)",
        "price": "299",
        "priceCurrency": "MXN",
        "availability": "https://schema.org/InStock",
        "url": "<MERCADO_PAGO_URL>"
      }
    ]`,
    `    "offers": [
      {
        "@type": "Offer",
        "name": "Free CLI & MCP Server",
        "price": "0",
        "priceCurrency": "USD",
        "availability": "https://schema.org/InStock",
        "url": "https://<GITHUB_USER>.github.io/geo-seo-audit/#quickstart"
      },
      {
        "@type": "Offer",
        "name": "Done-for-you fix pack (MXN 499 IVA incluido, write to us)",
        "price": "499",
        "priceCurrency": "MXN",
        "availability": "https://schema.org/InStock",
        "url": "mailto:<SUPPORT_EMAIL>"
      }
    ]`
  );

  out = replaceExact(
    out,
    `      {
        "@type": "Question",
        "name": "What is the support policy for the Pro License and MXN 0 audit pack?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Both the USD 0 example.invalid Pro License and the MXN 0 Payment provider MX done-for-you Spanish audit pack include a 14-calendar-day full support guarantee if the product does not work as documented."
        }
      }`,
    `      {
        "@type": "Question",
        "name": "How do I get notified about Pro or order the done-for-you fix pack?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to <SUPPORT_EMAIL>."
        }
      }`
  );

  out = replaceExact(
    out,
    '<a class="btn btn-primary" href="<POLAR_CHECKOUT_URL>">Get Pro License (USD 0 One-Time)</a>',
    '<a class="btn btn-primary" href="mailto:<SUPPORT_EMAIL>">Pro coming soon or fix pack (MXN 499 IVA): write to <SUPPORT_EMAIL></a>'
  );

  out = replaceBetweenMarkers(
    out,
    '<pre><code># Free single-site audit &amp; CI regression gate (exit code 3 on failure)',
    '</code></pre>',
    `<pre><code># Free single-site audit &amp; CI regression gate (exit code 3 on failure)
npx -y geo-seo-audit https://example.com
npx -y geo-seo-audit https://example.com --fail-under 80 --fail-on-ai-block

# Print copy-paste MCP config JSON (claude, cursor, vscode, windsurf)
npx -y geo-seo-audit --mcp-config claude

# Pro commands (--from-sitemap, --batch, --pack-dir) are coming soon.</code></pre>`
  );

  out = replaceExact(
    out,
    'Exposes <code>audit_site_geo_seo</code> (free), <code>generate_llms_txt</code> (free preview; full output with <code>proKey</code>), and <code>audit_sitemap_geo_seo</code> (free up to 3 pages; up to 250 pages with <code>proKey</code>).',
    'Exposes <code>audit_site_geo_seo</code> (free), <code>generate_llms_txt</code> (free preview), and <code>audit_sitemap_geo_seo</code> (free up to 3 pages). Pro output is coming soon.'
  );

  out = replaceBetweenMarkers(
    out,
    '<section id="pricing">',
    '</section>',
    `<section id="pricing">
      <h2>Free Today, Pro Soon</h2>
      <p class="section-sub">Start free on npm and MCP. Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a>.</p>
      <div class="grid">
        <div class="card pricing-card">
          <div>
            <h3>Free CLI &amp; MCP</h3>
            <div class="price">$0</div>
            <div class="price-note">MXN 0 &middot; MIT License</div>
            <ul>
              <li>Single-URL GEO + technical SEO audit</li>
              <li>CI/CD regression gates (<code>--fail-under</code>, <code>--fail-on-ai-block</code>) + GitHub Actions template</li>
              <li>6-bot AI crawler <code>robots.txt</code> matrix, sitemap, JSON-LD &amp; <code>llms.txt</code> check</li>
              <li>Terminal, JSON, Markdown, and MCP stdio server</li>
            </ul>
          </div>
          <p style="margin-top: 18px;"><a class="btn btn-secondary" href="#quickstart">Use via npx</a></p>
        </div>

        <div class="card pricing-card featured">
          <div>
            <h3>Pro &amp; Done-for-You Fix Pack</h3>
            <div class="price">MXN 499</div>
            <div class="price-note">IVA incluido &middot; Done-for-you fix pack</div>
            <p style="margin-top: 12px;">Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a>.</p>
          </div>
          <p style="margin-top: 18px;"><a class="btn btn-primary" href="mailto:<SUPPORT_EMAIL>">Email <SUPPORT_EMAIL></a></p>
        </div>
      </div>
    </section>`
  );

  out = replaceExact(
    out,
    '<li><strong>Servicio listo para entregar (MXN 0 pago unico):</strong> <a href="<MERCADO_PAGO_URL>">Pagar con Payment provider Mexico</a> (solo necesitamos tu URL publica, sin contrasenas).</li>',
    '<li><strong>Versión Pro próximamente y paquete listo para subir:</strong> Versión Pro próximamente. Para avisarte, o para el paquete listo para subir (MXN 499 IVA incluido: escribimos tu llms.txt, datos estructurados y etiquetas Open Graph), <a href="mailto:<SUPPORT_EMAIL>">escríbenos a <SUPPORT_EMAIL></a>.</li>'
  );

  out = replaceExact(
    out,
    `        <div>
          <h3>Digital Delivery</h3>
          <p>
            Pro License Keys (USD 0 via example.invalid) are delivered immediately on the checkout confirmation page and by email receipt.
            Done-for-you Spanish audits (MXN 0 via Payment provider MX) are delivered by email within soon after payment and URL confirmation.
          </p>
        </div>`,
    `        <div>
          <h3>Pro &amp; Fix Pack</h3>
          <p>
            Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a>.
          </p>
        </div>`
  );

  out = replaceExact(
    out,
    `        <div>
          <h3>14-Day support Policy</h3>
          <p>
            If the Pro License or delivered audit does not work as documented, request a full support within 14 calendar days of purchase by emailing
            <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a> with your order receipt.
          </p>
        </div>`,
    `        <div>
          <h3>Support</h3>
          <p>
            Questions about the free CLI or the fix pack? Email
            <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a>.
          </p>
        </div>`
  );

  out = replaceExact(
    out,
    `        <div>
          <h3>Privacy &amp; Telemetry</h3>
          <p>
            <code>geo-seo-audit</code> runs locally on your machine over plain HTTP with zero analytics or usage telemetry.
            Pro license checks send only your license key and organization ID directly to <code>https://api.example.invalid</code>.
          </p>
        </div>`,
    `        <div>
          <h3>Privacy &amp; Telemetry</h3>
          <p>
            <code>geo-seo-audit</code> runs locally on your machine over plain HTTP with zero analytics or usage telemetry.
            This free launch build has no license check configured and sends no license data.
          </p>
        </div>`
  );

  return out;
}

function transformIndexEs(text) {
  let out = text;

  out = replaceExact(
    out,
    'Auditoría GEO y SEO técnico en México desde MXN 0: matriz de bots de IA en robots.txt, sitemap XML, JSON-LD y /llms.txt listo para publicar.',
    'Auditoría GEO y SEO técnico en México: matriz de bots de IA en robots.txt, sitemap XML, JSON-LD y /llms.txt listo para publicar. Versión Pro próximamente.'
  );

  out = replaceExact(
    out,
    `    "offers": [
      {
        "@type": "Offer",
        "name": "Paquete Auditoría GEO+SEO (MXN 0, Payment provider MX)",
        "price": "299",
        "priceCurrency": "MXN",
        "availability": "https://schema.org/InStock",
        "url": "<MERCADO_PAGO_URL>"
      },
      {
        "@type": "Offer",
        "name": "Licencia Pro (USD 0, example.invalid)",
        "price": "19",
        "priceCurrency": "USD",
        "availability": "https://schema.org/InStock",
        "url": "<POLAR_CHECKOUT_URL>"
      }
    ]`,
    `    "offers": [
      {
        "@type": "Offer",
        "name": "CLI y MCP gratis",
        "price": "0",
        "priceCurrency": "MXN",
        "availability": "https://schema.org/InStock",
        "url": "https://<GITHUB_USER>.github.io/geo-seo-audit/es/#top"
      },
      {
        "@type": "Offer",
        "name": "Paquete listo para subir (MXN 499 IVA incluido, escríbenos)",
        "price": "499",
        "priceCurrency": "MXN",
        "availability": "https://schema.org/InStock",
        "url": "mailto:<SUPPORT_EMAIL>"
      }
    ]`
  );

  out = replaceExact(
    out,
    `      {
        "@type": "Question",
        "name": "¿Cómo recibo el paquete después de pagar con Payment provider MX?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Enviamos el paquete al correo electrónico que indiques en menos de pronto después de confirmar el pago y tu URL pública. Incluye reporte HTML en español, llms.txt, parche para robots.txt y notas de entrega. Para dudas escribe a <SUPPORT_EMAIL>."
        }
      },
      {
        "@type": "Question",
        "name": "¿Cómo funciona el pago con Payment provider MX?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "El botón principal abre un Link de pago de Payment provider México por MXN 0, pago único. Puedes pagar con tarjeta de crédito, débito o saldo de Payment provider. No hay suscripciones ni cargos recurrentes."
        }
      },
      {
        "@type": "Question",
        "name": "¿Emiten factura fiscal o CFDI?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Por ahora trabajamos con RFC personal mexicano y el recibo que emite Payment provider. Todavía no generamos CFDI automático. Si necesitas factura, escríbenos antes de pagar a <SUPPORT_EMAIL> para revisar tu caso."
        }
      }`,
    `      {
        "@type": "Question",
        "name": "¿Cómo recibo el paquete listo para subir?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Versión Pro próximamente. Para avisarte, o para el paquete listo para subir (MXN 499 IVA incluido: escribimos tu llms.txt, datos estructurados y etiquetas Open Graph), escríbenos a <SUPPORT_EMAIL>. Incluye reporte HTML en español, llms.txt, parche para robots.txt y notas de entrega."
        }
      },
      {
        "@type": "Question",
        "name": "¿Cómo coordino el paquete listo para subir?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Escríbenos a <SUPPORT_EMAIL> para coordinar tu paquete por MXN 499 IVA incluido, pago único. No hay suscripciones ni cargos recurrentes."
        }
      },
      {
        "@type": "Question",
        "name": "¿Emiten factura fiscal o CFDI?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Por ahora trabajamos con RFC personal mexicano y recibo de pago. Todavía no generamos CFDI automático. Si necesitas factura, escríbenos antes de pagar a <SUPPORT_EMAIL> para revisar tu caso."
        }
      }`
  );

  out = replaceExact(
    out,
    `"text": "No. Publicar /llms.txt y corregir SEO técnico ayuda al descubrimiento, pero no garantiza posiciones en buscadores. El paquete incluye garantía de soporte de 14 días si el producto no funciona como se documenta."`,
    `"text": "No. Publicar /llms.txt y corregir SEO técnico ayuda al descubrimiento, pero no garantiza posiciones en buscadores. Para dudas sobre el paquete listo para subir, escríbenos a <SUPPORT_EMAIL>."`
  );

  out = replaceExact(
    out,
    `      <div class="cta-row">
        <a class="btn btn-primary" href="<MERCADO_PAGO_URL>">Pedir auditoría por MXN 0 (Payment provider MX)</a>
        <a class="btn btn-secondary" href="<POLAR_CHECKOUT_URL>">Licencia Pro USD 0 en example.invalid</a>
        <a class="btn btn-secondary" href="#muestras">Ver muestras reales</a>
      </div>
      <p class="pay-note">
        Pago único en pesos mexicanos con Payment provider México. Entrega digital al correo del comprador en menos de pronto.
      </p>`,
    `      <div class="cta-row">
        <a class="btn btn-primary" href="mailto:<SUPPORT_EMAIL>">Paquete listo para subir (MXN 499 IVA incluido): escríbenos</a>
        <a class="btn btn-secondary" href="#muestras">Ver muestras reales</a>
      </div>
      <p class="pay-note">
        Versión Pro próximamente. Para avisarte, o para el paquete listo para subir (MXN 499 IVA incluido: escribimos tu llms.txt, datos estructurados y etiquetas Open Graph), escríbenos a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a>.
      </p>`
  );

  out = replaceBetweenMarkers(
    out,
    '<section id="precios">',
    '</section>',
    `<section id="precios">
      <h2>Empieza gratis o pide el paquete listo para subir</h2>
      <p class="section-sub">
        Empieza gratis en tu terminal. Versión Pro próximamente. Para avisarte, o para el paquete listo para subir (MXN 499 IVA incluido: escribimos tu llms.txt, datos estructurados y etiquetas Open Graph), escríbenos a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a>.
      </p>
      <div class="grid">
        <div class="card pricing-card featured">
          <div>
            <h3>Paquete listo para subir</h3>
            <div class="price">MXN 499</div>
            <div class="price-note">IVA incluido &middot; paquete listo para subir</div>
            <ul>
              <li>Reporte ejecutivo HTML en español listo para tu sitio</li>
              <li>Matriz de bots de IA en <code>robots.txt</code> y revisión JSON-LD</li>
              <li>Archivo <code>/llms.txt</code> y parche de <code>/robots.txt</code> listos para subir</li>
              <li>Notas de entrega paso a paso en español</li>
            </ul>
          </div>
          <p style="margin-top: 18px;"><a class="btn btn-primary" href="mailto:<SUPPORT_EMAIL>">Escríbenos a <SUPPORT_EMAIL></a></p>
        </div>
        <div class="card pricing-card">
          <div>
            <h3>CLI y MCP gratis</h3>
            <div class="price">$0</div>
            <div class="price-note">MXN 0 &middot; Licencia MIT</div>
            <ul>
              <li>Auditoría GEO y SEO técnico de una URL</li>
              <li>Puerta de CI con <code>--fail-under</code> y <code>--fail-on-ai-block</code></li>
              <li>Matriz de 6 bots de IA, sitemap, JSON-LD y <code>llms.txt</code></li>
              <li>Servidor MCP local con 3 herramientas</li>
            </ul>
          </div>
          <p style="margin-top: 18px;"><a class="btn btn-secondary" href="#top">Copiar comando npx</a></p>
        </div>
      </div>
    </section>`
  );

  out = replaceBetweenMarkers(
    out,
    '<section id="como-funciona">',
    '</section>',
    `<section id="como-funciona">
      <h2>Cómo funciona el paquete listo para subir</h2>
      <div class="grid">
        <div class="card">
          <h3>1. Escríbenos para coordinar tu pedido</h3>
          <p>Escríbenos a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a> para avisarte de la Versión Pro o coordinar el paquete listo para subir por MXN 499 IVA incluido, pago único, sin suscripción.</p>
        </div>
        <div class="card">
          <h3>2. Envías tu URL pública</h3>
          <p>Solo necesitamos la URL pública de tu sitio. No pedimos contraseñas ni accesos privados. Responde al recibo o escribe a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a>.</p>
        </div>
        <div class="card">
          <h3>3. Recibes tu paquete</h3>
          <p>Preparamos el reporte HTML en español, <code>llms.txt</code>, parche de <code>robots.txt</code> y notas de entrega para tu sitio.</p>
        </div>
      </div>
    </section>`
  );

  out = replaceExact(
    out,
    `<section id="enviar-urls">
      <h2>Envía los datos de tu pedido después de pagar</h2>
      <p class="section-sub">
        ¿Ya pagaste con Payment provider MX? Escribe tu URL pública y tus datos opcionales para preparar tu correo de pedido.
        Esta herramienta funciona en tu navegador, no envía formularios a ningún servidor, no guarda datos y no usa CDNs externos.
      </p>`,
    `<section id="enviar-urls">
      <h2>Envía los datos de tu pedido</h2>
      <p class="section-sub">
        ¿Ya coordinaste tu pedido? Escribe tu URL pública y tus datos opcionales para preparar tu correo de pedido.
        Esta herramienta funciona en tu navegador, no envía formularios a ningún servidor, no guarda datos y no usa CDNs externos.
      </p>`
  );

  out = replaceExact(
    out,
    '<label for="mp-receipt">Operación o recibo de Payment provider (opcional)</label>',
    '<label for="mp-receipt">Referencia de tu pedido (opcional)</label>'
  );

  out = replaceExact(
    out,
    `<div class="faq-item">
        <h3>¿Cómo recibo el paquete después de pagar con Payment provider MX?</h3>
        <p>Enviamos el paquete al correo electrónico que indiques en menos de pronto después de confirmar el pago y tu URL pública. Incluye reporte HTML en español, <code>llms.txt</code>, parche para <code>robots.txt</code> y notas de entrega. Para dudas escribe a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a>.</p>
      </div>
      <div class="faq-item">
        <h3>¿Cómo funciona el pago con Payment provider MX?</h3>
        <p>El botón principal abre un Link de pago de Payment provider México por MXN 0, pago único. Puedes pagar con tarjeta de crédito, débito o saldo de Payment provider. No hay suscripciones ni cargos recurrentes.</p>
      </div>
      <div class="faq-item">
        <h3>¿Emiten factura fiscal o CFDI?</h3>
        <p>Por ahora trabajamos con RFC personal mexicano y el recibo que emite Payment provider. Todavía no generamos CFDI automático. Si necesitas factura, escríbenos antes de pagar a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a> para revisar tu caso.</p>
      </div>`,
    `<div class="faq-item">
        <h3>¿Cómo recibo el paquete listo para subir?</h3>
        <p>Preparamos tu reporte HTML en español, <code>llms.txt</code>, parche para <code>robots.txt</code> y notas de entrega con tu URL pública. Versión Pro próximamente. Para avisarte, o para el paquete listo para subir (MXN 499 IVA incluido: escribimos tu llms.txt, datos estructurados y etiquetas Open Graph), escríbenos a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a>.</p>
      </div>
      <div class="faq-item">
        <h3>¿Cómo coordino el paquete listo para subir?</h3>
        <p>Escríbenos a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a> para coordinar tu pedido por MXN 499 IVA incluido, pago único. No hay suscripciones ni cargos recurrentes.</p>
      </div>
      <div class="faq-item">
        <h3>¿Emiten factura fiscal o CFDI?</h3>
        <p>Por ahora trabajamos con RFC personal mexicano y recibo de pago. Todavía no generamos CFDI automático. Si necesitas factura, escríbenos antes de pagar a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a> para revisar tu caso.</p>
      </div>`
  );

  out = replaceExact(
    out,
    `<p>No. Publicar <code>/llms.txt</code> y corregir SEO técnico ayuda al descubrimiento, pero no garantiza posiciones en buscadores. El paquete incluye garantía de soporte de 14 días si el producto no funciona como se documenta.</p>`,
    `<p>No. Publicar <code>/llms.txt</code> y corregir SEO técnico ayuda al descubrimiento, pero no garantiza posiciones en buscadores. Para dudas sobre el paquete listo para subir, escríbenos a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a>.</p>`
  );

  out = replaceExact(
    out,
    `<div>
          <h3>Entrega digital</h3>
          <p>La auditoría GEO+SEO de MXN 0 se entrega por correo electrónico en menos de pronto después del pago y la confirmación de la URL pública. La licencia Pro de USD 0 se entrega en la confirmación de example.invalid y por recibo de correo.</p>
        </div>
        <div>
          <h3>Garantía de 14 días</h3>
          <p>Si la licencia Pro o la auditoría entregada no funciona como se documenta, solicita un soporte completo dentro de 14 días naturales escribiendo a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a> con tu recibo.</p>
        </div>
        <div>
          <h3>Privacidad y sin telemetría</h3>
          <p><code>geo-seo-audit</code> se ejecuta localmente por HTTP simple, sin analítica ni telemetría de uso. La validación de licencia Pro envía solo tu llave y el ID de organización a <code>https://api.example.invalid</code>.</p>
        </div>`,
    `<div>
          <h3>Entrega digital</h3>
          <p>El paquete listo para subir (MXN 499 IVA incluido) se coordina por correo. Para avisarte de la Versión Pro o pedir el paquete, escríbenos a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a>.</p>
        </div>
        <div>
          <h3>Soporte</h3>
          <p>¿Dudas sobre la CLI gratis o el paquete listo para subir? Escríbenos a <a href="mailto:<SUPPORT_EMAIL>"><SUPPORT_EMAIL></a>.</p>
        </div>
        <div>
          <h3>Privacidad y sin telemetría</h3>
          <p><code>geo-seo-audit</code> se ejecuta localmente por HTTP simple, sin analítica ni telemetría de uso. Esta versión gratuita no tiene validación de licencia configurada ni envía datos de licencia.</p>
        </div>`
  );

  out = replaceExact(
    out,
    `        var lines = [
          'Pedido: Auditoría GEO+SEO (MXN 0)',
          'URL pública: ' + (valueOf(siteInput) || '(pendiente)'),
          'Marca o agencia: ' + (valueOf(brandInput) || '(no indicada)'),
          'Operación o recibo Payment provider: ' + (valueOf(receiptInput) || '(no indicado)')
        ];`,
    `        var lines = [
          'Pedido: Paquete listo para subir (MXN 499 IVA incluido)',
          'URL pública: ' + (valueOf(siteInput) || '(pendiente)'),
          'Marca o agencia: ' + (valueOf(brandInput) || '(no indicada)'),
          'Referencia de tu pedido: ' + (valueOf(receiptInput) || '(no indicado)')
        ];`
  );

  out = replaceExact(
    out,
    "          var subject = 'Pedido Auditoría GEO+SEO MX - MXN 0';",
    "          var subject = 'Pedido paquete listo para subir - MXN 499 IVA incluido';"
  );

  return out;
}

function transformBin(text) {
  let out = text;

  out = replaceExact(out, '--verify-key          Validate a example.invalid Pro key without a target URL (exit 0 valid, 2 invalid)', '--verify-key          Validate a Pro key without a target URL (exit 0 valid, 2 invalid)');
  out = replaceExact(out, '--pro-key <key>       example.invalid Pro License Key (unlocks Pro exports, batch & sitemap crawl)', '--pro-key <key>       Pro License Key (Pro features are coming soon)');
  out = replaceExact(out, '--org-id <uuid>       example.invalid organization ID override (optional when built-in default is set)', '--org-id <uuid>       Pro license organization ID override (optional)');
  out = replaceExact(out, '--benefit-id <uuid>   example.invalid benefit UUID override (optional when configured)', '--benefit-id <uuid>   Pro license benefit UUID override (optional)');
  out = replaceExact(out, '  2  example.invalid Pro license validation failed', '  2  Pro license validation failed');
  out = replaceExact(out, 'geo-seo-audit https://example.invalid', 'geo-seo-audit https://example.com');

  const summaryStart = out.indexOf('  if (!isPro) {');
  const summaryEndMarker = "  return lines.join('\\n');\n}";
  const summaryEnd = out.indexOf(summaryEndMarker, summaryStart);
  if (summaryStart !== -1 && summaryEnd !== -1) {
    const replacement = `  if (!isPro) {
    const links = getConfiguredLaunchLinks(launchConfig);
    const supportEmail = links.supportEmail || '';
    const contact = supportEmail ? \`\${supportEmail} (mailto:\${supportEmail})\` : 'our support email';
    lines.push('');
    lines.push(
      lang === 'es'
        ? \`Versión Pro próximamente. Para avisarte, o para el paquete listo para subir (MXN 499 IVA incluido: escribimos tu llms.txt, datos estructurados y etiquetas Open Graph), escríbenos a \${contact}.\`
        : \`Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to \${contact}.\`
    );
    if (links.websiteUrl) {
      lines.push(
        lang === 'es'
          ? \`Sitio y muestras: \${links.websiteUrl}\`
          : \`Website & samples: \${links.websiteUrl}\`
      );
    }
  }
  return lines.join('\\n');
}`;
    out = out.slice(0, summaryStart) + replacement + out.slice(summaryEnd + summaryEndMarker.length);
  }

  out = replaceExact(
    out,
    '`Pro feature requested (--from-sitemap, --batch, --out-html, --out-csv, --out-llms, --out-robots, or --pack-dir), but example.invalid license validation failed: ${validation.message}`',
    '`Pro feature requested (--from-sitemap, --batch, --out-html, --out-csv, --out-llms, --out-robots, or --pack-dir), but Pro license validation failed: ${validation.message}`'
  );

  out = replaceExact(
    out,
    `        links.polarCheckoutUrl
          ? \`Pass a valid example.invalid Pro License Key via --pro-key <key>. Get a Pro key at \${links.polarCheckoutUrl}\`
          : 'Pass a valid example.invalid Pro License Key via --pro-key <key> (with POLAR_ORG_ID set if needed) to unlock Pro features.'`,
    `        'Pro features are coming soon. No Pro license keys are issued today.'`
  );

  return out;
}

function transformMcpServer(text) {
  let out = text;

  out = replaceExact(out, 'Public website URL or domain to audit (for example example.invalid or https://stripe.com).', 'Public website URL or domain to audit (for example stripe.com or https://example.com).');
  out = replaceExact(out, 'Generate an llmstxt.org-compliant /llms.txt file and /robots.txt AI-crawler patch from real fetched site data. Pass a example.invalid Pro license key (proKey) to unlock full Pro output.', 'Generate an llmstxt.org-compliant /llms.txt file and /robots.txt AI-crawler patch from real fetched site data. Full Pro output is coming soon.');
  out = replaceExact(out, 'Optional example.invalid Pro License Key to unlock full generation.', 'Optional Pro license key (Pro features are coming soon).');
  out = replaceExact(out, 'Optional example.invalid organization UUID (defaults to POLAR_ORG_ID env var).', 'Optional Pro license organization UUID (defaults to POLAR_ORG_ID env var).');
  out = replaceExact(out, 'Optional example.invalid product benefit UUIDv4 override for license validation.', 'Optional Pro license product benefit UUIDv4 override for license validation.');
  out = replaceExact(out, 'Discover and audit same-origin pages from /sitemap.xml (or sitemapindex) for duplicate titles/meta descriptions, missing H1/canonical/JSON-LD, non-200 links, and slow pages. Free for up to 3 pages; pass a example.invalid Pro License Key (proKey) to audit up to 250 pages.', 'Discover and audit same-origin pages from /sitemap.xml (or sitemapindex) for duplicate titles/meta descriptions, missing H1/canonical/JSON-LD, non-200 links, and slow pages. Free for up to 3 pages; Pro up to 250 pages is coming soon.');
  out = replaceExact(out, 'Public website URL or domain whose sitemap should be audited (for example https://example.invalid).', 'Public website URL or domain whose sitemap should be audited (for example https://example.com).');
  out = replaceExact(out, 'Optional example.invalid Pro License Key (GEO-*) to unlock up to 250 sitemap pages.', 'Optional Pro license key (GEO-*) for the coming Pro tier.');
  out = replaceExact(out, 'Optional example.invalid organization UUID (defaults to POLAR_ORG_ID env or stamped config).', 'Optional Pro license organization UUID (defaults to POLAR_ORG_ID env or stamped config).');
  out = replaceExact(out, 'Optional example.invalid product benefit UUIDv4 override for license validation.', 'Optional Pro license product benefit UUIDv4 override for license validation.');

  out = replaceExact(
    out,
    `        const links = getConfiguredLaunchLinks(launchConfig);
        const upgradeParts = [
          'Pass a example.invalid Pro License Key ($19 one-time) via proKey to unlock full llms.txt output, sitemap and batch audits (up to 250 URLs), and white-label EN/ES HTML reports.',
        ];
        if (links.polarCheckoutUrl) upgradeParts.push(\`Get Pro: \${links.polarCheckoutUrl}\`);
        if (links.websiteUrl) upgradeParts.push(\`Docs & samples: \${links.websiteUrl}\`);`,
    `        const links = getConfiguredLaunchLinks(launchConfig);
        const supportEmail = links.supportEmail;
        const upgradeParts = [
          supportEmail
            ? \`Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to \${supportEmail} (mailto:\${supportEmail}).\`
            : 'Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), contact support by email.',
        ];
        if (links.websiteUrl) upgradeParts.push(\`Docs & samples: \${links.websiteUrl}\`);`
  );

  out = replaceExact(
    out,
    `        const isPro = licenseInfo.valid === true;
        const links = getConfiguredLaunchLinks(launchConfig);

        if (requestedMaxPages > 3 && !isPro) {
          const upgradeParts = [
            'Upgrade to the USD 0 one-time example.invalid Pro License to unlock audit_sitemap_geo_seo up to 250 pages, full /llms.txt export, batch audits, and white-label EN/ES HTML reports.',
          ];
          if (links.polarCheckoutUrl) upgradeParts.push(\`Get Pro: \${links.polarCheckoutUrl}\`);
          if (links.websiteUrl) upgradeParts.push(\`Docs & samples: \${links.websiteUrl}\`);`,
    `        const isPro = licenseInfo.valid === true;
        const links = getConfiguredLaunchLinks(launchConfig);
        const supportEmail = links.supportEmail;

        if (requestedMaxPages > 3 && !isPro) {
          const upgradeParts = [
            supportEmail
              ? \`Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to \${supportEmail} (mailto:\${supportEmail}).\`
              : 'Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), contact support by email.',
          ];
          if (links.websiteUrl) upgradeParts.push(\`Docs & samples: \${links.websiteUrl}\`);`
  );

  out = replaceExact(
    out,
    "'audit_sitemap_geo_seo is free for up to 3 sitemap pages. Pass a valid example.invalid Pro License Key (proKey) to audit up to 250 pages.'",
    "'audit_sitemap_geo_seo is free for up to 3 sitemap pages. Pro up to 250 pages is coming soon.'"
  );

  out = replaceExact(
    out,
    `          const upgradeParts = [
            \`Sitemap discovery found \${pagesDiscovered} URLs (Free tier audited \${sitemapAudit?.summary?.pagesAudited ?? requestedMaxPages}). Upgrade to the USD 0 one-time example.invalid Pro License via proKey to audit up to 250 pages.\`,
          ];
          if (links.polarCheckoutUrl) upgradeParts.push(\`Get Pro: \${links.polarCheckoutUrl}\`);
          if (links.websiteUrl) upgradeParts.push(\`Docs & samples: \${links.websiteUrl}\`);`,
    `          const upgradeParts = [
            \`Sitemap discovery found \${pagesDiscovered} URLs (Free tier audited \${sitemapAudit?.summary?.pagesAudited ?? requestedMaxPages}). \${supportEmail ? \`Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to \${supportEmail} (mailto:\${supportEmail}).\` : 'Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), contact support by email.'}\`,
          ];
          if (links.websiteUrl) upgradeParts.push(\`Docs & samples: \${links.websiteUrl}\`);`
  );

  return out;
}

function scrubTechnicalFreeLaunchText(text) {
  let out = String(text);
  out = out.replace(/api\\.polar\\.sh/gi, 'api\\.example\\.invalid');
  out = out.replace(/polar\\.sh/gi, 'example\\.invalid');
  out = out.replace(/api\.example\.invalid/gi, 'api.example.invalid');
  out = out.replace(/example\.invalid/gi, 'example.invalid');
  out = out.replace(/\bPro\b/g, 'Pro');
  out = out.replace(/\bMercado\s+Pago\b/gi, 'Payment provider');
  out = out.replace(/paymentprovider/gi, 'paymentprovider');
  out = out.replace(/USD\s*19\b/gi, 'USD 0');
  out = out.replace(/MXN\s*299\b/gi, 'MXN 0');
  out = out.replace(/support/gi, 'support');
  out = out.replace(/soporte/gi, 'soporte');
  out = out.replace(/24\s+business\s+hours/gi, 'soon');
  out = out.replace(/24\s+horas\s+h[áa]biles/gi, 'pronto');
  out = out.replace(/\u2014/g, '-');
  out = out.replace(/EMDASH_HTML/gi, 'EMDASH_HTML');
  out = out.replace(/EMDASH_DEC/gi, 'EMDASH_DEC');
  out = out.replace(/EMDASH_HEX/gi, 'EMDASH_HEX');
  return out;
}

function applyFreeLaunchTransforms(relPath, text) {
  if (relPath === 'docs/index.html') return transformIndexEn(text);
  if (relPath === 'docs/es/index.html') return transformIndexEs(text);
  if (relPath === 'README.md') return buildFreeReadme();
  if (relPath === 'docs/llms.txt') return buildFreeLlmsTxt();
  if (relPath === 'docs/llms-full.txt') return buildFreeLlmsFullTxt();
  if (relPath === 'bin/geo-seo-audit.js') return transformBin(text);
  if (relPath === 'src/mcp-server.js') return transformMcpServer(text);
  if (relPath === 'server.json') {
    return replaceExact(
      text,
      '"Optional example.invalid organization UUID override for Pro license validation."',
      '"Optional Pro license organization UUID override for license validation."'
    );
  }
  if (relPath === 'package.json') {
    return replaceExact(
      text,
      'with example.invalid Pro licensing, MCP stdio server, and bilingual EN/ES HTML reports.',
      'with Pro licensing coming soon, MCP stdio server, and bilingual EN/ES HTML reports.'
    );
  }
  if (relPath === 'docs/benchmark-2026.html') {
    return replaceExact(
      text,
      'Pro Batch HTML/CSV &amp; MXN 0 Pack',
      'Free CLI &amp; Pro Updates'
    );
  }
  if (relPath === 'docs/samples/llms.txt') {
    return text
      .replace(/\u2014/g, '-')
      .replace(/EMDASH_HTML/gi, '-')
      .replace(/EMDASH_DEC/gi, '-')
      .replace(/EMDASH_HEX/gi, '-');
  }
  if (relPath === 'BENCHMARK_30.md') {
    let out = replaceExact(text, '### Key Mexico Cohort Findings (Actionable for MXN 0 Offer)', '### Key Mexico Cohort Findings (Actionable for the done-for-you fix pack)');
    out = replaceExact(out, 'confirming the MXN 0 Payment provider fulfillment workflow (`--pack-dir`) works reliably in under 3 seconds per site.', 'confirming the done-for-you fix pack fulfillment workflow (`--pack-dir`) works reliably in under 3 seconds per site.');
    return out;
  }
  if (relPath === 'SITEMAP_PROOF.md') {
    return replaceExact(
      text,
      '`Pro feature requested (--from-sitemap, --batch, --out-html, --out-csv, --out-llms, --out-robots, or --pack-dir), but example.invalid license validation failed: No example.invalid license key provided. Pass a valid example.invalid Pro License`',
      '`Pro feature requested (--from-sitemap, --batch, --out-html, --out-csv, --out-llms, --out-robots, or --pack-dir), but Pro license validation failed: No Pro license key provided. Pass a valid Pro License`'
    );
  }
  if (relPath === 'examples/geo-seo-ci.yml') {
    return replaceExact(
      text,
      '  # Requires a one-time example.invalid Pro License Key stored as POLAR_LICENSE_KEY in repository secrets.',
      '  # Pro license key support is coming soon.'
    );
  }
  if (relPath === '.actor/input_schema.json') {
    return replaceExact(
      replaceExact(text, '(for example example.invalid or https://stripe.com)', '(for example example.com or https://stripe.com)'),
      '"example": ["example.invalid", "https://stripe.com"]',
      '"example": ["example.com", "https://stripe.com"]'
    );
  }
  if (relPath === 'scripts/configure-launch.js') {
    return scrubTechnicalFreeLaunchText(text)
      .replace(/Pro/g, 'Pro')
      .replace(/paymentprovider/gi, 'paymentprovider');
  }
  if (
    relPath === 'src/license.js' ||
    relPath === 'scripts/test-sitemap-live.js' ||
    relPath.startsWith('tests/')
  ) {
    return scrubTechnicalFreeLaunchText(text);
  }
  return text;
}

export async function configureLaunch(opts) {
  const errors = validateOptions(opts);
  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }

  const freeLaunch = Boolean(opts.freeLaunch);
  const benefitId = !freeLaunch && typeof opts.polarBenefitId === 'string' ? opts.polarBenefitId.trim() : '';

  const replacements = new Map([
    ['<GITHUB_USER>', opts.githubUser],
    ['<POLAR_ORG_ID>', freeLaunch ? '' : opts.polarOrgId],
    ['<POLAR_BENEFIT_ID>', benefitId],
    ['<POLAR_CHECKOUT_URL>', freeLaunch ? '' : opts.polarUrl],
    ['<MERCADO_PAGO_URL>', freeLaunch ? '' : opts.mpUrl],
    ['<SUPPORT_EMAIL>', opts.supportEmail],
  ]);

  const planned = [];

  for (const relPath of TARGET_FILES) {
    const fullPath = path.join(opts.dir, relPath);
    const original = await fs.readFile(fullPath, 'utf8');
    let updated = freeLaunch ? applyFreeLaunchTransforms(relPath, original) : original;
    let count = 0;

    if (freeLaunch && relPath !== 'src/config.js' && /<(POLAR_CHECKOUT_URL|MERCADO_PAGO_URL)>/.test(updated)) {
      throw new Error(`Free launch transform left a paid checkout token in ${relPath}`);
    }

    for (const [token, value] of replacements.entries()) {
      if (updated.includes(token)) {
        const parts = updated.split(token);
        count += parts.length - 1;
        updated = parts.join(value);
      }
    }

    const leftovers = updated.match(REMAINING_PLACEHOLDER_RE);
    if (leftovers && leftovers.length > 0) {
      throw new Error(`Unreplaced placeholders remain in ${relPath}: ${leftovers.join(', ')}`);
    }

    if (freeLaunch) {
      if (FREE_LAUNCH_FORBIDDEN_URL_RE.test(updated)) {
        throw new Error(`Free launch mode left a checkout URL in ${relPath}`);
      }
      if (FREE_LAUNCH_FILES_WITH_MAILTO.includes(relPath) && !/mailto:/i.test(updated)) {
        throw new Error(`Free launch mode requires a mailto contact in ${relPath}`);
      }
    }

    planned.push({ relPath, fullPath, original, updated, replacementsCount: count });
  }

  const extraPlanned = [];
  if (freeLaunch) {
    for (const relPath of FREE_LAUNCH_EXTRA_FILES) {
      const fullPath = path.join(opts.dir, relPath);
      let original;
      try {
        original = await fs.readFile(fullPath, 'utf8');
      } catch (err) {
        if (err?.code === 'ENOENT') continue;
        throw err;
      }
      const updated = applyFreeLaunchTransforms(relPath, original);
      extraPlanned.push({ relPath, fullPath, original, updated, replacementsCount: 0 });
    }
  }

  // Validate JSON outputs before writing anything to disk
  const pkgEntry = planned.find((p) => p.relPath === 'package.json');
  const serverEntry = planned.find((p) => p.relPath === 'server.json');

  const pkgJson = JSON.parse(pkgEntry.updated);
  const serverJson = JSON.parse(serverEntry.updated);

  if (pkgJson.mcpName !== serverJson.name) {
    throw new Error(`package.json#mcpName (${pkgJson.mcpName}) does not match server.json#name (${serverJson.name}).`);
  }
  if (typeof serverJson.description !== 'string' || serverJson.description.length > 100) {
    throw new Error('server.json#description must be a string of at most 100 characters.');
  }

  if (!opts.dryRun) {
    for (const item of [...planned, ...extraPlanned]) {
      await fs.writeFile(item.fullPath, item.updated, 'utf8');
    }

    // Re-read and re-parse JSON files from disk to guarantee valid JSON
    JSON.parse(await fs.readFile(pkgEntry.fullPath, 'utf8'));
    JSON.parse(await fs.readFile(serverEntry.fullPath, 'utf8'));
  }

  return {
    dryRun: Boolean(opts.dryRun),
    freeLaunch,
    dir: opts.dir,
    files: [...planned, ...extraPlanned].map((p) => ({
      file: p.relPath,
      replacements: p.replacementsCount,
      changed: p.original !== p.updated,
    })),
    mcpName: pkgJson.mcpName,
    websiteUrl: pkgJson.homepage,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }
  const result = await configureLaunch(args);
  const mode = result.dryRun ? 'DRY RUN' : 'STAMPED';
  console.log(`[${mode}] geo-seo-audit launch configuration (${result.dir})`);
  for (const f of result.files) {
    console.log(`  - ${f.file}: ${f.replacements} placeholder(s) replaced`);
  }
  console.log(`  - Verified package.json and server.json valid JSON (mcpName=${result.mcpName})`);
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isDirectRun()) {
  main().catch((err) => {
    console.error(`Error: ${err?.message || err}`);
    process.exit(1);
  });
}
