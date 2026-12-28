import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  AI_BOTS,
  auditSite,
  computeScores,
  extractHtmlSignals,
  normalizeUrl,
  parseLlmsTxt,
  parseRobotsTxt,
  parseSitemapXml,
} from '../src/auditor.js';

test('normalizeUrl adds https scheme and rejects non-http protocols', () => {
  assert.equal(normalizeUrl('example.invalid'), 'https://example.invalid/');
  assert.equal(normalizeUrl('https://stripe.com/docs'), 'https://stripe.com/docs');
  assert.throws(() => normalizeUrl('ftp://example.com'));
  assert.throws(() => normalizeUrl(''));
});

test('parseRobotsTxt handles explicit AI bots, wildcards, comments, and sitemaps', () => {
  const robotsSample = `
# Global policy
User-agent: *
Allow: /
Disallow: /admin/

User-agent: GPTBot
User-agent: CCBot
Disallow: /

User-agent: ClaudeBot
Disallow: /
Allow: /

Sitemap: https://example.com/sitemap.xml
Sitemap: https://example.com/blog-sitemap.xml
`;
  const parsed = parseRobotsTxt(robotsSample);
  assert.equal(parsed.sitemaps.length, 2);
  assert.equal(parsed.sitemaps[0], 'https://example.com/sitemap.xml');

  assert.equal(parsed.aiBots.GPTBot.allowed, false);
  assert.equal(parsed.aiBots.GPTBot.explicit, true);
  assert.equal(parsed.aiBots.GPTBot.status, 'disallowed');

  assert.equal(parsed.aiBots.CCBot.allowed, false);
  assert.equal(parsed.aiBots.CCBot.status, 'disallowed');

  // Equal length Allow: / wins over Disallow: / per RFC 9309
  assert.equal(parsed.aiBots.ClaudeBot.allowed, true);
  assert.equal(parsed.aiBots.ClaudeBot.status, 'allowed');

  // Wildcard fallback
  assert.equal(parsed.aiBots.PerplexityBot.allowed, true);
  assert.equal(parsed.aiBots.PerplexityBot.explicit, false);
  assert.equal(parsed.aiBots.PerplexityBot.matchedAgent, '*');
  assert.equal(parsed.aiBots.PerplexityBot.status, 'default_allowed');

  assert.equal(parsed.aiBotsAllowedCount, 4);
});

test('parseLlmsTxt validates llmstxt.org Markdown and rejects HTML soft-404s', () => {
  const validMd = `# Example Brand

> Fast developer API for billing and licenses.

## Docs

- [Getting Started](https://example.com/docs): Quickstart guide
- [API Reference](https://example.com/api): Full endpoint spec
`;
  const res = parseLlmsTxt(validMd, 'text/markdown');
  assert.equal(res.present, true);
  assert.equal(res.specCompliant, true);
  assert.equal(res.hasH1, true);
  assert.equal(res.hasBlockquote, true);
  assert.equal(res.hasH2Sections, true);
  assert.equal(res.markdownLinkCount, 2);

  const html404 = '<!DOCTYPE html><html><head><title>404</title></head><body>Not found</body></html>';
  const htmlRes = parseLlmsTxt(html404, 'text/html');
  assert.equal(htmlRes.present, false);
  assert.equal(htmlRes.isHtmlFallback, true);
  assert.equal(htmlRes.specCompliant, false);
});

test('parseSitemapXml parses urlset and sitemapindex while rejecting HTML', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/pricing</loc></url>
</urlset>`;
  const parsed = parseSitemapXml(xml, 'application/xml');
  assert.equal(parsed.reachable, true);
  assert.equal(parsed.validXml, true);
  assert.equal(parsed.isSitemapIndex, false);
  assert.equal(parsed.urlCountSampled, 2);

  const html = '<html><body>nope</body></html>';
  const bad = parseSitemapXml(html, 'text/html');
  assert.equal(bad.validXml, false);
});

test('extractHtmlSignals parses metadata, JSON-LD (@graph + invalid), and internal links', () => {
  const html = `<!doctype html>
<html lang="en">
<head>
  <title>Acme Cloud - AI Infrastructure Platform</title>
  <meta name="description" content="Acme Cloud provides fast plain-HTTP developer tools and AI search indexing for modern teams.">
  <link rel="canonical" href="https://acme.example/">
  <meta property="og:title" content="Acme Cloud">
  <meta property="og:description" content="AI Infrastructure Platform">
  <meta property="og:image" content="https://acme.example/og.png">
  <meta name="twitter:card" content="summary_large_image">
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Acme"},{"@type":"WebSite","url":"https://acme.example"}]}</script>
  <script type="application/ld+json">{bad json</script>
</head>
<body>
  <header><nav><a href="/docs">Documentation</a><a href="/pricing">Pricing</a><a href="https://external.org">Ext</a></nav></header>
  <main><h1>Build for AI Search</h1><h2>Features</h2></main>
</body>
</html>`;
  const signals = extractHtmlSignals(html, 'https://acme.example/');
  assert.equal(signals.title, 'Acme Cloud - AI Infrastructure Platform');
  assert.equal(signals.lang, 'en');
  assert.equal(signals.h1Count, 1);
  assert.equal(signals.canonical, 'https://acme.example/');
  assert.equal(signals.jsonLd.count, 2);
  assert.equal(signals.jsonLd.validCount, 1);
  assert.equal(signals.jsonLd.invalidCount, 1);
  assert.deepEqual(signals.jsonLd.types.sort(), ['Organization', 'WebSite']);
  assert.equal(signals.internalLinks.length, 2);
  assert.equal(signals.internalLinks[0].url, 'https://acme.example/docs');
});

test('auditSite end-to-end against local mock HTTP server achieves high score', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head>
        <title>Mock GEO Ready Site</title>
        <meta name="description" content="A complete test website with llms.txt, sitemap, robots.txt, and rich JSON-LD structured data.">
        <link rel="canonical" href="http://127.0.0.1/">
        <meta property="og:title" content="Mock GEO Ready Site">
        <meta property="og:description" content="Complete test site">
        <meta property="og:image" content="http://127.0.0.1/og.png">
        <meta name="twitter:card" content="summary">
        <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"MockOrg"}</script>
      </head><body><nav><a href="/docs">Docs</a><a href="/pricing">Pricing</a></nav><main><h1>Mock GEO Site</h1></main></body></html>`);
      return;
    }
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\nSitemap: http://127.0.0.1/custom-sitemap.xml\n');
      return;
    }
    if (req.url === '/custom-sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end('<urlset><url><loc>http://127.0.0.1/</loc></url></urlset>');
      return;
    }
    if (req.url === '/llms.txt') {
      res.writeHead(200, { 'Content-Type': 'text/markdown' });
      res.end('# Mock GEO Site\n\n> Summary line.\n\n## Core\n\n- [Docs](http://127.0.0.1/docs): Documentation\n');
      return;
    }
    if (req.url === '/llms-full.txt') {
      res.writeHead(200, { 'Content-Type': 'text/markdown' });
      res.end('# Mock GEO Site Full\n\n> Full context.\n\n## Docs\n\n- [Home](http://127.0.0.1/)\n');
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    // Rewrite robots sitemap dynamically by testing default sitemap fallback
    const audit = await auditSite(`http://127.0.0.1:${port}/`, { timeoutMs: 5000 });
    assert.equal(audit.error, null);
    assert.equal(audit.httpStatus, 200);
    assert.equal(audit.llmsTxt.present, true);
    assert.equal(audit.llmsTxt.specCompliant, true);
    assert.equal(audit.llmsFullTxt.present, true);
    assert.equal(audit.robots.reachable, true);
    assert.equal(audit.robots.aiBotsAllowedCount, AI_BOTS.length);
    assert.equal(audit.geoScore, 100);
    assert.ok(audit.seoScore >= 85);
  } finally {
    server.close();
  }
});

test('computeScores flags missing llms.txt, blocked bots, and missing JSON-LD', () => {
  const scores = computeScores({
    html: {
      title: '',
      titleLength: 0,
      metaDescription: '',
      metaDescriptionLength: 0,
      canonical: '',
      lang: '',
      h1Count: 0,
      openGraph: { title: '', description: '', image: '' },
      twitterCard: { card: '' },
      jsonLd: { count: 0, validCount: 0, invalidCount: 0, types: [], errors: [] },
    },
    robots: {
      reachable: false,
      aiBotsAllowedCount: 0,
      aiBots: Object.fromEntries(AI_BOTS.map((b) => [b, { allowed: false, status: 'disallowed' }])),
    },
    sitemap: { reachable: false, validXml: false },
    llmsTxt: { present: false, specCompliant: false },
    llmsFullTxt: { present: false },
  });
  assert.equal(scores.geoScore, 0);
  assert.equal(scores.seoScore, 0);
  assert.equal(scores.overallScore, 0);
  assert.ok(scores.issues.some((i) => i.code === 'MISSING_LLMS_TXT'));
  assert.ok(scores.issues.some((i) => i.code === 'AI_BOTS_BLOCKED'));
  assert.ok(scores.issues.some((i) => i.code === 'MISSING_JSON_LD'));
});

test('auditSite decodes ISO-8859-1 Spanish HTML cleanly and flags HTTP 200 Bot Verification interstitials', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/iso') {
      const latin1Html = Buffer.from(
        '<!doctype html><html lang="es"><head><title>Banco de M\xe9xico - Pol\xedtica</title><meta name="description" content="Informaci\xf3n econ\xf3mica de M\xe9xico y tasas oficiales."></head><body><h1>Banco de M\xe9xico</h1></body></html>',
        'latin1'
      );
      res.writeHead(200, { 'Content-Type': 'text/html; charset=ISO-8859-1' });
      res.end(latin1Html);
      return;
    }
    if (req.url === '/waf200') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>Bot Verification</title></head><body>Checking browser...</body></html>');
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const isoAudit = await auditSite(`http://127.0.0.1:${port}/iso`, { timeoutMs: 5000 });
    assert.equal(isoAudit.error, null);
    assert.equal(isoAudit.html.title, 'Banco de México - Política');
    assert.ok(!isoAudit.html.title.includes('\uFFFD'));

    const wafAudit = await auditSite(`http://127.0.0.1:${port}/waf200`, { timeoutMs: 5000 });
    assert.equal(wafAudit.blocked, true);
    assert.match(wafAudit.error, /Blocked by anti-bot challenge \(HTTP 200\)/);
  } finally {
    server.close();
  }
});
