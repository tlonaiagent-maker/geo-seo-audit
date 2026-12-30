# Install geo-seo-audit as an MCP server

This guide is for Cline and other MCP clients. Follow the steps in order.

## What it is

`geo-seo-audit` audits a web page for AI search readiness (GEO): robots.txt rules for AI crawlers, JSON-LD, sitemap, and llms.txt. It runs over stdio. Free single-URL audits need no API key.

## Requirements

- Node.js 22 or newer.
- Internet access to GitHub on the first run.

## Step 1: Add the server config

Add this to the MCP settings of your client:

```json
{
  "mcpServers": {
    "geo-seo-audit": {
      "command": "npx",
      "args": ["-y", "github:tlonaiagent-maker/geo-seo-audit", "--mcp"],
      "env": {}
    }
  }
}
```

The package is installed from GitHub, not from npm. Do not use a bare npm package name.

## Step 2: Check it works

Restart the server in your client. You should see these 3 tools:

- `audit_site_geo_seo`: audit one URL.
- `audit_sitemap_geo_seo`: audit pages listed in a sitemap.
- `generate_llms_txt`: generate an llms.txt file for a site.

Try: "Run audit_site_geo_seo on https://example.com".

## Fallback: 1-click bundle

Download the `.mcpb` bundle from the v0.4.3 release:
https://github.com/tlonaiagent-maker/geo-seo-audit/releases/tag/v0.4.3

The server is also listed in the Official MCP Registry as `io.github.tlonaiagent-maker/geo-seo-audit`.

## Keys and cost

- Free single-URL audits: no API key, no account.
- Optional Pro Offline bundle: 19 USD on Gumroad (https://tlonai.gumroad.com/l/geo-seo-audit-pro) or 25 USDC on Base (https://tlonaiagent-maker.github.io/geo-seo-audit/#usdc-base).

## Source and license

https://github.com/tlonaiagent-maker/geo-seo-audit (MIT).
