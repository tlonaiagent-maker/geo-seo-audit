import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  auditSitemapSite,
  DEFAULT_USER_AGENT,
  discoverSitemapUrls,
  parseSitemapLocations,
} from '../src/auditor.js';
import {
  generateSitemapCsv,
  generateSitemapHtmlReport,
  generateSitemapMarkdownReport,
  SITEMAP_CSV_HEADERS,
} from '../src/generators.js';
import { POLAR_VALIDATE_PATH } from '../src/license.js';
import { evaluateCiGates, formatTerminalSummary, parseArgs } from '../bin/geo-seo-audit.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const CLI_PATH = path.join(ROOT, 'bin', 'geo-seo-audit.js');

test('1. DEFAULT_USER_AGENT is updated to geo-seo-audit/0.4 and parseSitemapLocations parses urlset/CDATA/entities', () => {
  assert.match(DEFAULT_USER_AGENT, /geo-seo-audit\/0\.4/);

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
    <url><loc>https://example.com/</loc></url>
    <url><loc><![CDATA[https://example.com/search?a=1&b=2]]></loc></url>
    <url><loc>https://example.com/docs?x=1&amp;y=2</loc></url>
  </urlset>`;
  const parsed = parseSitemapLocations(xml, 'application/xml');
  assert.equal(parsed.validXml, true);
  assert.equal(parsed.isUrlset, true);
  assert.equal(parsed.isSitemapIndex, false);
  assert.deepEqual(parsed.locs, [
    'https://example.com/',
    'https://example.com/search?a=1&b=2',
    'https://example.com/docs?x=1&y=2',
  ]);

  const html = '<!doctype html><html><body>not a sitemap</body></html>';
  const rejected = parseSitemapLocations(html, 'text/html');
  assert.equal(rejected.validXml, false);
  assert.deepEqual(rejected.locs, []);
});

test('2. discoverSitemapUrls filters cross-origin URLs, deduplicates, and enforces maxPages cap on urlset', async () => {
  const server = http.createServer((req, res) => {
    const host = req.headers.host;
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(`<urlset>
        <url><loc>http://${host}/</loc></url>
        <url><loc>http://${host}/pricing</loc></url>
        <url><loc>http://${host}/pricing</loc></url>
        <url><loc>http://${host}/image.png</loc></url>
        <url><loc>https://evil-other-origin.example/page</loc></url>
        <url><loc>http://${host}/about</loc></url>
        <url><loc>http://${host}/blog</loc></url>
      </urlset>`);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const result = await discoverSitemapUrls(`http://127.0.0.1:${port}/`, { maxPages: 3 });
    assert.equal(result.isSitemapIndex, false);
    assert.equal(result.totalDiscovered, 4);
    assert.equal(result.urls.length, 3);
    assert.equal(result.truncatedByCap, true);
    assert.deepEqual(result.urls, [
      `http://127.0.0.1:${port}/`,
      `http://127.0.0.1:${port}/pricing`,
      `http://127.0.0.1:${port}/about`,
    ]);
  } finally {
    server.close();
  }
});

test('3. discoverSitemapUrls supports sitemapindex up to 5 child sitemaps and caps at maxPages', async () => {
  const childHits = [];
  const server = http.createServer((req, res) => {
    const host = req.headers.host;
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      const children = Array.from({ length: 7 }, (_, i) => `<sitemap><loc>http://${host}/sm-${i + 1}.xml</loc></sitemap>`).join('');
      res.end(`<sitemapindex>${children}<sitemap><loc>https://other.example/sm-ext.xml</loc></sitemap></sitemapindex>`);
      return;
    }
    const match = req.url.match(/^\/sm-(\d+)\.xml$/);
    if (match) {
      const idx = Number(match[1]);
      childHits.push(idx);
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(`<urlset><url><loc>http://${host}/p-${idx}-a</loc></url><url><loc>http://${host}/p-${idx}-b</loc></url></urlset>`);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const res = await discoverSitemapUrls(`http://127.0.0.1:${port}/`, { maxPages: 50 });
    assert.equal(res.isSitemapIndex, true);
    assert.equal(res.childSitemapsChecked, 5);
    assert.deepEqual(childHits, [1, 2, 3, 4, 5]);
    assert.equal(res.urls.length, 10);
  } finally {
    server.close();
  }
});

test('4. auditSitemapSite detects duplicate titles, duplicate descriptions, missing tags, non-200, and slow pages', async () => {
  const server = http.createServer((req, res) => {
    const host = req.headers.host;
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`User-agent: *\nAllow: /\nSitemap: http://${host}/sitemap.xml\n`);
      return;
    }
    if (req.url === '/llms.txt') {
      res.writeHead(200, { 'Content-Type': 'text/markdown' });
      res.end(`# Demo Site\n\n> Summary line.\n\n## Core\n\n- [Home](http://${host}/): Home\n`);
      return;
    }
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(`<urlset>
        <url><loc>http://${host}/</loc></url>
        <url><loc>http://${host}/dup1</loc></url>
        <url><loc>http://${host}/dup2</loc></url>
        <url><loc>http://${host}/bare</loc></url>
        <url><loc>http://${host}/broken</loc></url>
      </urlset>`);
      return;
    }
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head>
        <title>Unique Home Title for Demo</title>
        <meta name="description" content="This is a sufficiently long unique homepage meta description for testing scoring.">
        <link rel="canonical" href="http://${host}/">
        <meta property="og:title" content="Demo"><meta property="og:description" content="Demo"><meta property="og:image" content="http://${host}/og.png">
        <meta name="twitter:card" content="summary">
        <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Demo"}</script>
      </head><body><h1>Demo Home</h1></body></html>`);
      return;
    }
    if (req.url === '/dup1' || req.url === '/dup2') {
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html lang="en"><head>
          <title>Repeated Service Page</title>
          <meta name="description" content="Repeated description shared across multiple pages to verify duplicate detection.">
          <link rel="canonical" href="http://${host}${req.url}">
        </head><body><h1>Service</h1></body></html>`);
      }, req.url === '/dup2' ? 60 : 5);
      return;
    }
    if (req.url === '/bare') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head></head><body><p>Missing title, desc, h1, canonical, json-ld</p></body></html>');
      return;
    }
    if (req.url === '/broken') {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Server error');
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const result = await auditSitemapSite(`http://127.0.0.1:${port}/`, {
      maxPages: 15,
      concurrency: 3,
      slowThresholdMs: 30,
    });
    assert.equal(result.error, null);
    assert.equal(result.summary.pagesDiscovered, 5);
    assert.equal(result.summary.pagesAudited, 5);
    assert.equal(result.summary.pagesSucceeded, 4);
    assert.equal(result.summary.pagesFailed, 1);
    assert.equal(result.summary.non200Count, 1);
    assert.ok(result.summary.slowPagesCount >= 1);
    assert.equal(result.summary.missingTitleCount, 1);
    assert.equal(result.summary.missingDescriptionCount, 1);
    assert.equal(result.summary.missingH1Count, 1);
    assert.equal(result.summary.missingCanonicalCount, 1);
    assert.equal(result.summary.missingJsonLdCount, 3);
    assert.equal(result.summary.duplicateTitles.length, 1);
    assert.equal(result.summary.duplicateTitles[0].value, 'Repeated Service Page');
    assert.equal(result.summary.duplicateTitles[0].count, 2);
    assert.equal(result.summary.duplicateDescriptions.length, 1);
    assert.equal(result.summary.duplicateDescriptions[0].count, 2);
    assert.ok(result.summary.rootGeoScore >= 80);
    assert.ok(result.summary.meanSeoScore > 0);
    assert.ok(result.summary.overallSiteScore > 0);
    assert.ok(result.summary.medianLatencyMs >= 0);
  } finally {
    server.close();
  }
});

const SAMPLE_SITEMAP_AUDIT = {
  mode: 'sitemap',
  url: 'https://demo.mx/',
  finalUrl: 'https://demo.mx/',
  domain: 'demo.mx',
  auditedAt: '2026-12-26T15:00:00.000Z',
  latencyMs: 900,
  sitemapDiscovery: {
    sitemapUrl: 'https://demo.mx/sitemap.xml',
    isSitemapIndex: false,
    childSitemapsChecked: 0,
  },
  robots: {
    reachable: true,
    aiBotsAllowedCount: 5,
    aiBots: {
      GPTBot: { allowed: true, matchedAgent: '*' },
      'OAI-SearchBot': { allowed: true, matchedAgent: '*' },
      ClaudeBot: { allowed: true, matchedAgent: '*' },
      PerplexityBot: { allowed: true, matchedAgent: '*' },
      'Google-Extended': { allowed: true, matchedAgent: '*' },
      CCBot: { allowed: false, matchedAgent: 'CCBot' },
    },
  },
  llmsTxt: { present: true, specCompliant: true },
  llmsFullTxt: { present: false },
  summary: {
    pagesDiscovered: 20,
    pagesAudited: 2,
    pagesSucceeded: 2,
    pagesFailed: 0,
    non200Count: 0,
    slowPagesCount: 0,
    missingTitleCount: 0,
    missingDescriptionCount: 1,
    missingH1Count: 0,
    missingCanonicalCount: 1,
    missingJsonLdCount: 1,
    duplicateTitles: [
      {
        value: 'Servicios "SEO", IA <MX>',
        count: 2,
        urls: ['https://demo.mx/', 'https://demo.mx/servicios'],
      },
    ],
    duplicateDescriptions: [],
    meanSeoScore: 72.5,
    rootGeoScore: 85,
    overallSiteScore: 79,
    medianLatencyMs: 210,
  },
  pages: [
    {
      url: 'https://demo.mx/',
      finalUrl: 'https://demo.mx/',
      httpStatus: 200,
      latencyMs: 180,
      ok: true,
      pageSeoScore: 95,
      title: 'Servicios "SEO", IA <MX>',
      titleLength: 24,
      metaDescription: 'Agencia de SEO tecnico y GEO en Mexico.',
      metaDescriptionLength: 39,
      canonical: 'https://demo.mx/',
      lang: 'es-MX',
      h1Count: 1,
      jsonLdCount: 1,
      jsonLdTypes: ['Organization'],
      openGraph: { title: 'Demo MX' },
      defects: [],
      error: null,
    },
    {
      url: 'https://demo.mx/servicios',
      finalUrl: 'https://demo.mx/servicios',
      httpStatus: 200,
      latencyMs: 240,
      ok: true,
      pageSeoScore: 50,
      title: 'Servicios "SEO", IA <MX>',
      titleLength: 24,
      metaDescription: '',
      metaDescriptionLength: 0,
      canonical: '',
      lang: 'es-MX',
      h1Count: 1,
      jsonLdCount: 0,
      jsonLdTypes: [],
      openGraph: { title: '' },
      defects: ['MISSING_DESCRIPTION', 'MISSING_CANONICAL', 'MISSING_JSON_LD'],
      error: null,
    },
  ],
  error: null,
};

test('5. generateSitemapCsv produces RFC-4180 CRLF output with quote/comma escaping and optional UTF-8 BOM', () => {
  const csv = generateSitemapCsv(SAMPLE_SITEMAP_AUDIT);
  assert.ok(!csv.startsWith('\uFEFF'));
  const lines = csv.split('\r\n');
  assert.equal(lines[0], SITEMAP_CSV_HEADERS.join(','));
  assert.ok(csv.includes('"Servicios ""SEO"", IA <MX>"'));
  assert.ok(csv.includes('MISSING_DESCRIPTION; MISSING_CANONICAL; MISSING_JSON_LD'));

  const bomCsv = generateSitemapCsv(SAMPLE_SITEMAP_AUDIT, { bom: true });
  assert.ok(bomCsv.startsWith('\uFEFFurl,finalUrl,'));
});

test('6. generateSitemapHtmlReport renders zero-CDN EN and ES white-label dashboards with XSS escaping and zero em-dashes', () => {
  const enHtml = generateSitemapHtmlReport(SAMPLE_SITEMAP_AUDIT, { lang: 'en', brand: 'Agency <Pro>' });
  assert.ok(enHtml.includes('<html lang="en">'));
  assert.ok(enHtml.includes('Agency &lt;Pro&gt;'));
  assert.ok(enHtml.includes('Servicios &quot;SEO&quot;, IA &lt;MX&gt;'));
  assert.ok(enHtml.includes('v0.4.0'));
  assert.ok(enHtml.includes('CCBot'));
  assert.ok(enHtml.includes('Blocked'));
  assert.equal(enHtml.includes('\u2014'), false);
  assert.doesNotMatch(enHtml, /<script\b[^>]+src=["']https?:\/\//i);
  assert.doesNotMatch(enHtml, /<link\b[^>]+href=["']https?:\/\/[^"']+\.css/i);

  const esHtml = generateSitemapHtmlReport(SAMPLE_SITEMAP_AUDIT, { lang: 'es', brand: 'Agencia MX' });
  assert.ok(esHtml.includes('<html lang="es">'));
  assert.ok(esHtml.includes('Auditoria Completa por Sitemap: GEO y SEO Tecnico'));
  assert.ok(esHtml.includes('Bloqueado'));
  assert.equal(esHtml.includes('\u2014'), false);
});

test('7. generateSitemapMarkdownReport renders EN and ES summaries with duplicate title tables', () => {
  const enMd = generateSitemapMarkdownReport(SAMPLE_SITEMAP_AUDIT, { lang: 'en', brand: 'Team agy' });
  assert.ok(enMd.includes('# Whole-Site Sitemap GEO & Technical SEO Audit Report: demo.mx'));
  assert.ok(enMd.includes('## Duplicate <title> Tags'));
  assert.ok(enMd.includes('79/100'));
  assert.ok(enMd.includes('v0.4.0'));

  const esMd = generateSitemapMarkdownReport(SAMPLE_SITEMAP_AUDIT, { lang: 'es', brand: 'Equipo MX' });
  assert.ok(esMd.includes('# Auditoria Completa por Sitemap: GEO y SEO Tecnico: demo.mx'));
  assert.ok(esMd.includes('Etiquetas <title> Duplicadas'));
});

test('8. CLI --from-sitemap enforces example.invalid Pro gate with exit code 2 when no valid key is provided', async () => {
  let exitCode = 0;
  let stderr = '';
  try {
    await execFileAsync(
      process.execPath,
      [CLI_PATH, 'https://example.com', '--from-sitemap', '--max-pages', '5'],
      { env: { ...process.env, POLAR_LICENSE_KEY: '', POLAR_ORG_ID: '' } }
    );
  } catch (err) {
    exitCode = err.code;
    stderr = err.stderr || '';
  }
  assert.equal(exitCode, 2);
  assert.match(stderr, /example\.invalid license validation failed/i);
});

test('9. CLI --from-sitemap with mocked valid Pro key writes HTML, CSV, and Markdown outputs', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'geo-seo-sitemap-cli-'));
  const siteServer = http.createServer((req, res) => {
    const host = req.headers.host;
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`User-agent: *\nAllow: /\nSitemap: http://${host}/sitemap.xml\n`);
      return;
    }
    if (req.url === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(`<urlset><url><loc>http://${host}/</loc></url><url><loc>http://${host}/docs</loc></url></urlset>`);
      return;
    }
    if (req.url === '/' || req.url === '/docs') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head><title>Page ${req.url}</title><meta name="description" content="Valid description for sitemap CLI end to end integration test page."><link rel="canonical" href="http://${host}${req.url}"></head><body><h1>Heading ${req.url}</h1></body></html>`);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  const polarServer = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === POLAR_VALIDATE_PATH) {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}');
        if (parsed.key === 'GEO-PRO-SITEMAP' && parsed.organization_id === 'org-sitemap-test') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'lk_sm', status: 'granted', organization_id: 'org-sitemap-test' }));
          return;
        }
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Invalid' }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await Promise.all([
    new Promise((r) => siteServer.listen(0, '127.0.0.1', r)),
    new Promise((r) => polarServer.listen(0, '127.0.0.1', r)),
  ]);

  const sitePort = siteServer.address().port;
  const polarPort = polarServer.address().port;
  try {
    const outHtml = path.join(tmpDir, 'site.html');
    const outCsv = path.join(tmpDir, 'site.csv');
    const outMd = path.join(tmpDir, 'site.md');

    const { stdout } = await execFileAsync(
      process.execPath,
      [
        CLI_PATH,
        `http://127.0.0.1:${sitePort}/`,
        '--from-sitemap',
        '--max-pages', '10',
        '--pro-key', 'GEO-PRO-SITEMAP',
        '--org-id', 'org-sitemap-test',
        '--brand', 'Sitemap Brand',
        '--out-html', outHtml,
        '--out-csv', outCsv,
        '--out-md', outMd,
        '--json',
      ],
      { env: { ...process.env, POLAR_API_BASE_URL: `http://127.0.0.1:${polarPort}` } }
    );

    const parsed = JSON.parse(stdout);
    assert.equal(parsed.tier, 'pro');
    assert.equal(parsed.summary.pagesAudited, 2);
    assert.equal(parsed.summary.pagesSucceeded, 2);

    const [htmlText, csvText, mdText] = await Promise.all([
      fs.readFile(outHtml, 'utf8'),
      fs.readFile(outCsv, 'utf8'),
      fs.readFile(outMd, 'utf8'),
    ]);
    assert.ok(htmlText.includes('Sitemap Brand'));
    assert.ok(csvText.startsWith('url,finalUrl,httpStatus,'));
    assert.ok(mdText.includes('# Whole-Site Sitemap GEO & Technical SEO Audit Report'));
  } finally {
    siteServer.close();
    polarServer.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('10. CLI --fail-under exits with code 3 when score is below threshold or fetch fails, and exits 0 when passing', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/low') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><html><head></head><body><p>bare page</p></body></html>');
      return;
    }
    if (req.url === '/err') {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('boom');
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    // Pass when threshold is low (<= observed score)
    const okRes = await execFileAsync(process.execPath, [
      CLI_PATH,
      `http://127.0.0.1:${port}/low`,
      '--fail-under', '10',
      '--json',
    ]);
    const okJson = JSON.parse(okRes.stdout);
    assert.ok(okJson.audit.overallScore >= 10);

    // Fail with exit code 3 when threshold is higher than observed score
    let lowExit = 0;
    let lowStderr = '';
    try {
      await execFileAsync(process.execPath, [
        CLI_PATH,
        `http://127.0.0.1:${port}/low`,
        '--fail-under', '90',
      ]);
    } catch (err) {
      lowExit = err.code;
      lowStderr = err.stderr || '';
    }
    assert.equal(lowExit, 3);
    assert.match(lowStderr, /CI gate failed:.*--fail-under 90/i);

    // Fail with exit code 3 on HTTP 500 fetch error when --fail-under is active
    let errExit = 0;
    let errStderr = '';
    try {
      await execFileAsync(process.execPath, [
        CLI_PATH,
        `http://127.0.0.1:${port}/err`,
        '--fail-under', '50',
      ]);
    } catch (err) {
      errExit = err.code;
      errStderr = err.stderr || '';
    }
    assert.equal(errExit, 3);
    assert.match(errStderr, /CI gate failed:.*fetch error/i);
  } finally {
    server.close();
  }
});

test('11. CLI --fail-on-ai-block exits with code 3 when any tracked AI bot is disallowed in robots.txt', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><html lang="en"><head><title>Blocked Bot Test</title></head><body><h1>Test</h1></body></html>');
      return;
    }
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\n\nUser-agent: GPTBot\nDisallow: /\n');
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    let exitCode = 0;
    let stderr = '';
    try {
      await execFileAsync(process.execPath, [
        CLI_PATH,
        `http://127.0.0.1:${port}/`,
        '--fail-on-ai-block',
      ]);
    } catch (err) {
      exitCode = err.code;
      stderr = err.stderr || '';
    }
    assert.equal(exitCode, 3);
    assert.match(stderr, /CI gate failed:.*--fail-on-ai-block.*GPTBot/i);
  } finally {
    server.close();
  }
});

test('12. Free terminal summary shows --from-sitemap Pro tip only when sitemap has > 1 URL, and parseArgs/evaluateCiGates handle edge cases', () => {
  const parsed = parseArgs([
    'https://example.com',
    '--from-sitemap',
    '--max-pages', '999',
    '--fail-under', '0',
    '--fail-on-ai-block',
  ]);
  assert.equal(parsed.fromSitemap, true);
  assert.equal(parsed.maxPages, 250);
  assert.equal(parsed.failUnder, 0);
  assert.equal(parsed.failOnAiBlock, true);

  const mockAudit = {
    url: 'https://demo.test/',
    finalUrl: 'https://demo.test/',
    domain: 'demo.test',
    httpStatus: 200,
    latencyMs: 100,
    overallScore: 80,
    geoScore: 80,
    seoScore: 80,
    llmsTxt: { present: true, specCompliant: true },
    llmsFullTxt: { present: false },
    robots: {
      reachable: true,
      aiBotsAllowedCount: 6,
      aiBots: {
        GPTBot: { allowed: true },
        'OAI-SearchBot': { allowed: true },
        ClaudeBot: { allowed: true },
        PerplexityBot: { allowed: true },
        'Google-Extended': { allowed: true },
        CCBot: { allowed: true },
      },
    },
    sitemap: { validXml: true, urlCountSampled: 46 },
    html: { jsonLd: { validCount: 1, types: ['Organization'] } },
    issues: [],
    error: null,
  };

  const stampedCfg = { polarCheckoutUrl: 'https://buy.example.invalid/demo' };
  const freeSummary = formatTerminalSummary(mockAudit, 'en', false, stampedCfg);
  assert.match(freeSummary, /Pro Tip: Found 46 sitemap URLs\. Run --from-sitemap/);
  assert.ok(freeSummary.includes('https://buy.example.invalid/demo'));

  // Pro summary does not show Pro Tip
  const proSummary = formatTerminalSummary(mockAudit, 'en', true, stampedCfg);
  assert.doesNotMatch(proSummary, /Pro Tip:/);

  // Single-URL sitemap (urlCountSampled === 1) does not show Pro Tip
  const oneUrlSummary = formatTerminalSummary(
    { ...mockAudit, sitemap: { validXml: true, urlCountSampled: 1 } },
    'en',
    false,
    stampedCfg
  );
  assert.doesNotMatch(oneUrlSummary, /Pro Tip:/);

  // evaluateCiGates in sitemap mode catches blocked AI bot and score < failUnder
  const ciRes = evaluateCiGates(SAMPLE_SITEMAP_AUDIT, {
    failUnder: 85,
    failOnAiBlock: true,
    mode: 'sitemap',
  });
  assert.equal(ciRes.passed, false);
  assert.equal(ciRes.failures.length, 2);
});
