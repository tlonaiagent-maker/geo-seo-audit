# geo-seo-audit (v0.4.2)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-tlonaiagent-maker-geo-seo-audit-fd8a4c91/badge.svg)](https://www.tensorblock.co/mcp/servers/github-tlonaiagent-maker-geo-seo-audit-fd8a4c91)

Plain-HTTP AI-crawler `/robots.txt`, Technical SEO, XML sitemap, JSON-LD schema, and `llmstxt.org` compliance auditor and generator. Runs on Node.js 22+ with zero headless browsers, zero proxies, and one runtime dependency (`cheerio`).

- **Website & Live Sample Reports:** https://tlonaiagent-maker.github.io/geo-seo-audit/
- **2026 Global + Mexico Benchmark Study (N=30):** https://tlonaiagent-maker.github.io/geo-seo-audit/benchmark-2026.html
- **Base DeFi AI-Search Benchmark (240 protocol sites):** https://tlonaiagent-maker.github.io/geo-seo-audit/base-defi-benchmark.html
- **Source Code:** https://github.com/tlonaiagent-maker/geo-seo-audit
- **Cloud Actor (Apify Store):** https://apify.com/aitlonstudio/geo-seo-audit
- **Pro & Fix Pack:** Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to [tlonai.agent@gmail.com](mailto:tlonai.agent@gmail.com).
- **Fix Pack, Mexico (MXN 499 IVA incluido, Mercado Pago):** https://mpago.li/21ELagN . After you pay, send your domain and payment receipt to tlonai.agent@gmail.com so we can prepare and deliver your pack.
- **Support:** [tlonai.agent@gmail.com](mailto:tlonai.agent@gmail.com)

## Glama MCP Server Listing

[![tlonaiagent-maker/geo-seo-audit MCP server](https://glama.ai/mcp/servers/tlonaiagent-maker/geo-seo-audit/badges/score.svg)](https://glama.ai/mcp/servers/tlonaiagent-maker/geo-seo-audit)

Browse `geo-seo-audit` on [Glama MCP Servers](https://glama.ai/mcp/servers/tlonaiagent-maker/geo-seo-audit) before installing so you can:

- browse the server's tools and check its quality score
- test the server online using [MCP Inspector](https://glama.ai/mcp/inspector)

## Verified Plain-HTTP Benchmarks (2026-12-26)

- **v0.4.0 Whole-Site `--from-sitemap` Proof (`SITEMAP_PROOF.md`):** 15/15 pages audited cleanly (99/100 overall, 191 ms median) on a global SaaS benchmark target and `cliento.mx` 15/15 pages audited cleanly (74/100 overall, 394 ms median, catching missing JSON-LD subpages), plus free CI regression gates (`--fail-under`, `--fail-on-ai-block`, exit code `3`).
- **30-Site Global + Mexico `--batch` Study (`BENCHMARK_30.md`, v0.4.0 compatible):** 28/30 fetched cleanly over plain HTTP (93.3% overall: 15/15 Global, 13/15 Mexico, 2 WAF blocks reported honestly), **952 ms** median single-site latency (12.6 s total batch), **86.7% Global vs. 53.8% Mexico** `/llms.txt` adoption, and a **14.4-point GEO score gap** (83.3 Global vs. 68.9 Mexico).
- **20-Site Gate 1 Spot-Check (`BENCHMARK.md`):** 20/20 HTTP 200 (1,275 ms median latency) and 5/5 independent `curl` / Python `urllib` verification (100% match).

## What It Checks

For any public website URL, `geo-seo-audit` fetches the homepage, `/robots.txt`, `/sitemap.xml`, `/llms.txt`, and `/llms-full.txt` in parallel over plain HTTP and computes transparent 0 to 100 `geoScore`, `seoScore`, and `overallScore` values:

- **AI Crawler Policy (`/robots.txt`):** Explicit allow/disallow matrix for `GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, and `CCBot`, plus declared sitemap URLs.
- **Plain-HTML Technical SEO:** HTTP status, latency, ISO-8859-1/UTF-8 aware `<title>`, meta description, canonical link, `lang`, `<h1>` count, Open Graph, Twitter Card, and internal navigation links.
- **Structured Data (JSON-LD):** Valid JSON-LD script blocks, schema `@type` detection, and malformed JSON reporting.
- **XML Sitemap (`/sitemap.xml` or `robots.txt` Sitemap):** Reachability, valid XML (`urlset` or `sitemapindex`), and sampled URL count.
- **LLM Discovery (`/llms.txt` and `/llms-full.txt`):** Presence (rejecting HTML soft-404 pages) and `llmstxt.org` Markdown compliance (`# Title`, `> Summary`, `## Section`, Markdown links).

## Quick Start (CLI)

Run directly with `npx` on Node.js 22+ (no global install needed):

```bash
npx github:tlonaiagent-maker/geo-seo-audit https://example.com
npx github:tlonaiagent-maker/geo-seo-audit https://example.com --json
npx github:tlonaiagent-maker/geo-seo-audit https://bitso.com --lang es

# Print copy-paste MCP config JSON (claude, cursor, vscode, windsurf)
npx github:tlonaiagent-maker/geo-seo-audit --mcp-config claude
```

### CI / CD Regression Gate (Free)

Block deploys that accidentally disallow `GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`, or `CCBot` in `/robots.txt`, or drop below your target score. CI gate failures exit cleanly with code **`3`**:

```bash
npx github:tlonaiagent-maker/geo-seo-audit https://example.com --fail-under 80 --fail-on-ai-block
```

A copy-paste GitHub Actions workflow template for the free single-URL check is included at `examples/geo-seo-ci.yml`.

### Pro Version (Coming Soon)

Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to [tlonai.agent@gmail.com](mailto:tlonai.agent@gmail.com).

## MCP Stdio Server (Claude Desktop, Cursor, Windsurf)

Start the JSON-RPC 2.0 MCP stdio server with `npx github:tlonaiagent-maker/geo-seo-audit --mcp`. It exposes three tools:

- `audit_site_geo_seo`: Free single-URL GEO and Technical SEO audit.
- `generate_llms_txt`: Generates an `llmstxt.org`-compliant `/llms.txt` draft and `/robots.txt` AI-crawler patch. Full Pro output is coming soon.
- `audit_sitemap_geo_seo`: Discovers and audits same-origin pages from `/sitemap.xml` (free for up to 3 pages; Pro up to 250 pages is coming soon).

Add this snippet to your MCP client config (`Claude Desktop`, `Cursor`, or `Windsurf`):

```json
{
  "mcpServers": {
    "geo-seo-audit": {
      "command": "npx",
      "args": ["github:tlonaiagent-maker/geo-seo-audit", "--mcp"]
    }
  }
}
```

## Pricing & Offers

- **Free CLI, CI Gate & MCP (USD 0 / MXN 0):** Single-URL GEO and Technical SEO audit in terminal, JSON, or Markdown output, CI regression gates (`--fail-under`, `--fail-on-ai-block`), GitHub Actions workflow template (`examples/geo-seo-ci.yml`), plus the `audit_site_geo_seo` MCP tool.
- **Pro Version & Done-for-You Fix Pack:** Pro version coming soon. To get notified, or for the done-for-you fix pack (MXN 499 IVA incluido, we write your llms.txt, structured data and Open Graph tags), write to [tlonai.agent@gmail.com](mailto:tlonai.agent@gmail.com).

## Resumen en Español (México y LatAm)

`geo-seo-audit` audita cualquier sitio web público por HTTP plano (sin navegadores pesados ni proxies) para revisar bloqueo de bots de IA en `/robots.txt`, SEO técnico HTML, `/sitemap.xml`, datos estructurados JSON-LD y cumplimiento `llmstxt.org`.

- **Auditoría gratuita:** Ejecuta `npx github:tlonaiagent-maker/geo-seo-audit https://tusitio.mx --lang es` desde tu terminal.
- **Versión Pro próximamente y paquete listo para subir:** Versión Pro próximamente. Para avisarte, o para el paquete listo para subir (MXN 499 IVA incluido: escribimos tu llms.txt, datos estructurados y etiquetas Open Graph), escríbenos a [tlonai.agent@gmail.com](mailto:tlonai.agent@gmail.com).

## Direct Self-Serve Option: USDC on Base (Optional)

Aitlon Studio is an AI-assisted studio. This option is completely optional, and the free CLI and MCP server stay free. Pay **25 USDC on Base** for a done-for-you AI-Search Fix Pack for 1 domain, then email your domain and your Base transaction hash to tlonai.agent@gmail.com. You can also send any optional pay-what-you-want support amount. All payments are final. We make no income claims.

- **Address:** `0x211b94e1569c80B6ECDa09F564de9C7250725361`
- **Network:** Base (eip155:8453)
- **Token:** USDC (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`)
- Send only USDC on the Base network. Other tokens or networks can be lost for good.
- Scan or copy from the landing page: https://tlonaiagent-maker.github.io/geo-seo-audit/#usdc-base

## Local Development & Testing

```bash
npm install
npm test
nice -n 15 node scripts/benchmark-30.js
```

## License & Support

MIT License (see `LICENSE`). For support, email [tlonai.agent@gmail.com](mailto:tlonai.agent@gmail.com).
