import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  getConfiguredLaunchLinks,
  LAUNCH_CONFIG,
  resolveConfiguredValue,
  resolvePolarBenefitId,
  resolvePolarOrgId,
} from '../src/config.js';
import { POLAR_VALIDATE_PATH, validatePolarLicenseKey } from '../src/license.js';
import { handleMcpRequest, SERVER_INFO } from '../src/mcp-server.js';
import { formatTerminalSummary } from '../bin/geo-seo-audit.js';
import { TARGET_FILES } from '../scripts/configure-launch.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const CLI_PATH = path.join(ROOT, 'bin', 'geo-seo-audit.js');
const STAMPER_PATH = path.join(ROOT, 'scripts', 'configure-launch.js');

test('symlinked CLI execution runs --help and prints v0.4.2 usage', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'geo-seo-symlink-'));
  const symlinkPath = path.join(tmpDir, 'geo-seo-audit');
  try {
    await fs.symlink(CLI_PATH, symlinkPath);
    const { stdout, stderr } = await execFileAsync(process.execPath, [symlinkPath, '--help']);
    assert.equal(stderr, '');
    assert.match(stdout, /geo-seo-audit v0\.4\.2/);
    assert.match(stdout, /Usage:/);
    assert.match(stdout, /--from-sitemap/);
    assert.match(stdout, /--fail-under/);
    assert.match(stdout, /--fail-on-ai-block/);
    assert.match(stdout, /--out-csv/);
    assert.match(stdout, /--out-robots/);
    assert.match(stdout, /--pack-dir/);
    assert.match(stdout, /--mcp/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('src/config.js resolves placeholders to empty and supports stamped POLAR_ORG_ID fallback', async () => {
  assert.equal(resolveConfiguredValue(''), '');
  assert.equal(resolveConfiguredValue(null), '');
  assert.equal(resolveConfiguredValue('<POLAR_ORG_ID>'), '');
  assert.equal(resolveConfiguredValue('https://<GITHUB_USER>.github.io/geo-seo-audit/'), '');
  assert.equal(resolveConfiguredValue('  https://example.invalid/checkout/demo  '), 'https://example.invalid/checkout/demo');

  // Unstamped defaults stay unset
  assert.equal(resolvePolarOrgId('', {}, LAUNCH_CONFIG), '');
  const unsetLinks = getConfiguredLaunchLinks(LAUNCH_CONFIG);
  assert.equal(unsetLinks.polarCheckoutUrl, '');
  assert.equal(unsetLinks.websiteUrl, '');

  // Stamped config acts as fallback when --org-id and POLAR_ORG_ID are omitted
  const stampedConfig = {
    polarOrgId: '11111111-2222-4333-8444-555555555555',
    polarCheckoutUrl: 'https://buy.example.invalid/polar_cl_example',
    paymentproviderUrl: 'https://mpago.la/example123',
    websiteUrl: 'https://exampleuser.github.io/geo-seo-audit/',
    supportEmail: 'support@example.com',
  };

  assert.equal(resolvePolarOrgId('', {}, stampedConfig), stampedConfig.polarOrgId);
  assert.equal(resolvePolarOrgId('', { POLAR_ORG_ID: 'env-org-id' }, stampedConfig), 'env-org-id');
  assert.equal(resolvePolarOrgId('cli-org-id', { POLAR_ORG_ID: 'env-org-id' }, stampedConfig), 'cli-org-id');

  // End-to-end Pro validation fallback with stamped config and no explicit orgId or env var
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === POLAR_VALIDATE_PATH) {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}');
        if (parsed.key === 'GEO-STAMPED-KEY' && parsed.organization_id === stampedConfig.polarOrgId) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'lk_stamped', status: 'granted', organization_id: stampedConfig.polarOrgId }));
          return;
        }
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Not found' }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const prevEnvOrg = process.env.POLAR_ORG_ID;
  delete process.env.POLAR_ORG_ID;

  try {
    const res = await validatePolarLicenseKey({
      key: 'GEO-STAMPED-KEY',
      apiBaseUrl: `http://127.0.0.1:${port}`,
      launchConfig: stampedConfig,
    });
    assert.equal(res.valid, true);
    assert.equal(res.tier, 'pro');
    assert.equal(res.organizationId, stampedConfig.polarOrgId);

    // Free CLI footer & MCP upgradeNote include stamped URLs only when configured
    const mockAudit = {
      url: 'https://demo.test/',
      finalUrl: 'https://demo.test/',
      domain: 'demo.test',
      httpStatus: 200,
      latencyMs: 120,
      overallScore: 85,
      geoScore: 80,
      seoScore: 90,
      llmsTxt: { present: false, specCompliant: false },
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
      sitemap: { validXml: true, urlCountSampled: 5 },
      html: { title: 'Demo', metaDescription: 'Demo site', internalLinks: [], jsonLd: { validCount: 0, types: [] } },
      issues: [],
      error: null,
    };

    const stampedFooter = formatTerminalSummary(mockAudit, 'en', false, stampedConfig);
    assert.ok(stampedFooter.includes(stampedConfig.polarCheckoutUrl));
    assert.ok(stampedFooter.includes(stampedConfig.websiteUrl));

    const placeholderFooter = formatTerminalSummary(mockAudit, 'en', false, LAUNCH_CONFIG);
    assert.ok(!placeholderFooter.includes('<POLAR_CHECKOUT_URL>'));
    assert.ok(!placeholderFooter.includes('<GITHUB_USER>'));

    const mcpRes = await handleMcpRequest(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'generate_llms_txt', arguments: { url: 'https://demo.test/' } },
      },
      { auditSiteFn: async () => mockAudit, launchConfig: stampedConfig }
    );
    const mcpPayload = JSON.parse(mcpRes.result.content[0].text);
    assert.ok(mcpPayload.upgradeNote.includes(stampedConfig.polarCheckoutUrl));
    assert.ok(mcpPayload.upgradeNote.includes(stampedConfig.websiteUrl));
  } finally {
    if (prevEnvOrg !== undefined) process.env.POLAR_ORG_ID = prevEnvOrg;
    server.close();
  }
});

test('package.json, server.json, .actor/actor.json, LICENSE, and MCP SERVER_INFO are synced at v0.4.2', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
  const serverJson = JSON.parse(await fs.readFile(path.join(ROOT, 'server.json'), 'utf8'));
  const actorJson = JSON.parse(await fs.readFile(path.join(ROOT, '.actor/actor.json'), 'utf8'));
  const licenseText = await fs.readFile(path.join(ROOT, 'LICENSE'), 'utf8');

  assert.equal(pkg.version, '0.4.2');
  assert.equal(serverJson.version, '0.4.2');
  assert.equal(actorJson.version, '0.4.2');
  assert.equal(SERVER_INFO.version, '0.4.2');
  assert.equal(pkg.mcpName, serverJson.name);
  assert.deepEqual(pkg.files, ['bin/', 'src/', 'README.md', 'LICENSE']);
  assert.deepEqual(Object.keys(pkg.dependencies), ['cheerio']);
  assert.match(licenseText, /MIT License/);

  // Official MCP Registry 2025-12-11 schema checks
  assert.equal(serverJson.$schema, 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json');
  assert.ok(serverJson.description.length > 0 && serverJson.description.length <= 100);
  assert.equal(serverJson.packages.length, 1);
  assert.equal(serverJson.packages[0].registryType, 'npm');
  assert.equal(serverJson.packages[0].identifier, 'geo-seo-audit');
  assert.equal(serverJson.packages[0].version, '0.4.2');
  assert.equal(serverJson.packages[0].transport.type, 'stdio');
  assert.equal(serverJson.packages[0].packageArguments[0].value, '--mcp');
});

test('scripts/configure-launch.js validates inputs and stamps a temp copy cleanly with zero placeholders left', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'geo-seo-stamp-'));
  try {
    // Copy target files into temp directory preserving relative layout
    for (const rel of TARGET_FILES) {
      const dest = path.join(tmpDir, rel);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(path.join(ROOT, rel), dest);
    }

    const args = [
      STAMPER_PATH,
      '--github-user', 'demo-agency',
      '--polar-org-id', '123e4567-e89b-42d3-a456-426614174000',
      '--polar-url', 'https://buy.example.invalid/polar_cl_test123',
      '--mp-url', 'https://mpago.la/2AbCdEf',
      '--support-email', 'hello@demo-agency.mx',
      '--dir', tmpDir,
    ];

    // 1. Reject bad format (non-UUID polar-org-id)
    await assert.rejects(
      execFileAsync(process.execPath, [
        STAMPER_PATH,
        '--github-user', 'demo-agency',
        '--polar-org-id', 'not-a-uuid',
        '--polar-url', 'https://buy.example.invalid/polar_cl_test123',
        '--mp-url', 'https://mpago.la/2AbCdEf',
        '--support-email', 'hello@demo-agency.mx',
        '--dir', tmpDir,
      ])
    );

    // 2. Dry-run does not modify files on disk
    const dryOut = await execFileAsync(process.execPath, [...args, '--dry-run']);
    assert.match(dryOut.stdout, /\[DRY RUN\]/);
    const untouchedCfg = await fs.readFile(path.join(tmpDir, 'src/config.js'), 'utf8');
    assert.ok(untouchedCfg.includes('<POLAR_ORG_ID>'));

    // 3. Real stamp replaces every placeholder and produces valid JSON
    const stampOut = await execFileAsync(process.execPath, args);
    assert.match(stampOut.stdout, /\[STAMPED\]/);

    const placeholderCheck = /<(GITHUB_USER|POLAR_ORG_ID|POLAR_CHECKOUT_URL|MERCADO_PAGO_URL|SUPPORT_EMAIL)>/;
    for (const rel of TARGET_FILES) {
      const content = await fs.readFile(path.join(tmpDir, rel), 'utf8');
      assert.equal(placeholderCheck.test(content), false, `Placeholder left in ${rel}`);
    }

    const stampedPkg = JSON.parse(await fs.readFile(path.join(tmpDir, 'package.json'), 'utf8'));
    const stampedServer = JSON.parse(await fs.readFile(path.join(tmpDir, 'server.json'), 'utf8'));
    assert.equal(stampedPkg.mcpName, 'io.github.demo-agency/geo-seo-audit');
    assert.equal(stampedServer.name, 'io.github.demo-agency/geo-seo-audit');
    assert.match(stampedServer.name, /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    assert.equal(stampedPkg.homepage, 'https://demo-agency.github.io/geo-seo-audit/');

    // Dynamic import of stamped src/config.js verifies runtime resolution
    const stampedMod = await import(pathToFileURL(path.join(tmpDir, 'src/config.js')).href);
    assert.equal(stampedMod.resolvePolarOrgId('', {}), '123e4567-e89b-42d3-a456-426614174000');
    assert.equal(
      stampedMod.getConfiguredLaunchLinks().polarCheckoutUrl,
      'https://buy.example.invalid/polar_cl_test123'
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('docs/ static GitHub Pages site and benchmark-2026.html have zero external CDN assets and valid links', async () => {
  const html = await fs.readFile(path.join(ROOT, 'docs/index.html'), 'utf8');
  const benchHtml = await fs.readFile(path.join(ROOT, 'docs/benchmark-2026.html'), 'utf8');

  for (const doc of [html, benchHtml]) {
    assert.doesNotMatch(doc, /<script\b[^>]+src=["']https?:\/\//i);
    assert.doesNotMatch(doc, /<link\b[^>]+href=["']https?:\/\/[^"']+\.css/i);
    assert.doesNotMatch(doc, /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i);
  }

  assert.ok(html.includes('./benchmark-2026.html'), 'docs/index.html missing link to ./benchmark-2026.html');
  assert.ok(html.includes('v0.4.2'), 'docs/index.html should reference v0.4.2');
  assert.ok(benchHtml.includes('2026-12-26'), 'docs/benchmark-2026.html missing exact date 2026-12-26');
  assert.ok(benchHtml.includes('N=30'), 'docs/benchmark-2026.html missing N=30 sample note');

  // Cross-check benchmark-2026.html numbers against benchmark_30_results.json
  const benchData = JSON.parse(await fs.readFile(path.join(ROOT, 'benchmark_30_results.json'), 'utf8'));
  assert.equal(benchData.results.length, 30);
  assert.ok(benchHtml.includes(`${benchData.summary.overall.succeededCount} / 30`));
  assert.ok(benchHtml.includes(`${benchData.summary.overall.medianLatencyMs} ms`));
  assert.ok(benchHtml.includes(`${benchData.summary.global.llmsTxtPresentPct}%`));
  assert.ok(benchHtml.includes(`${benchData.summary.mexico.llmsTxtPresentPct}%`));

  for (const sample of ['report-en.html', 'report-es.html', 'sitemap-audit-en.html', 'llms.txt']) {
    assert.ok(html.includes(`./samples/${sample}`), `docs/index.html missing link to ./samples/${sample}`);
    const stat = await fs.stat(path.join(ROOT, 'docs/samples', sample));
    assert.ok(stat.size > 0, `docs/samples/${sample} should be non-empty`);
  }

  await fs.access(path.join(ROOT, 'docs/.nojekyll'));
});

test('CLI --batch writes --out-csv, --out-html, and --out-md with mocked Pro validation', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'geo-seo-batch-'));
  const siteServer = http.createServer((req, res) => {
    if (req.url === '/ok') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html lang="es-MX"><head><title>Agencia México</title><meta name="description" content="Servicios de auditoria tecnica SEO y visibilidad en IA para empresas en Mexico."></head><body><h1>Agencia México</h1><a href="/contacto">Contacto</a></body></html>');
      return;
    }
    if (req.url === '/fail') {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Internal error');
      return;
    }
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\n');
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
        if (parsed.key === 'GEO-PRO-BATCH' && parsed.organization_id === 'org-batch-test') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'lk_batch', status: 'granted', organization_id: 'org-batch-test' }));
          return;
        }
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Invalid key' }));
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
    const urlsFile = path.join(tmpDir, 'urls.txt');
    const outCsv = path.join(tmpDir, 'exports/batch.csv');
    const outHtml = path.join(tmpDir, 'exports/batch.html');
    const outMd = path.join(tmpDir, 'exports/batch.md');

    await fs.writeFile(
      urlsFile,
      `# Test URLs\nhttp://127.0.0.1:${sitePort}/ok\nhttp://127.0.0.1:${sitePort}/fail\n`,
      'utf8'
    );

    const { stdout } = await execFileAsync(
      process.execPath,
      [
        CLI_PATH,
        '--batch', urlsFile,
        '--pro-key', 'GEO-PRO-BATCH',
        '--org-id', 'org-batch-test',
        '--lang', 'es',
        '--brand', 'Agencia MX',
        '--out-csv', outCsv,
        '--out-html', outHtml,
        '--out-md', outMd,
        '--json',
      ],
      {
        env: {
          ...process.env,
          POLAR_API_BASE_URL: `http://127.0.0.1:${polarPort}`,
        },
      }
    );

    const parsedOut = JSON.parse(stdout);
    assert.equal(parsedOut.tier, 'pro');
    assert.equal(parsedOut.count, 2);

    const [csvText, htmlText, mdText] = await Promise.all([
      fs.readFile(outCsv, 'utf8'),
      fs.readFile(outHtml, 'utf8'),
      fs.readFile(outMd, 'utf8'),
    ]);

    assert.ok(csvText.startsWith('domain,finalUrl,httpStatus,overallScore,'));
    assert.ok(csvText.includes('Homepage returned HTTP 500'));
    assert.ok(htmlText.includes('<html lang="es">'));
    assert.ok(htmlText.includes('Agencia MX'));
    assert.ok(htmlText.includes('50%'));
    assert.ok(mdText.includes('# Panel Ejecutivo de Auditoria por Lotes GEO y SEO Tecnico'));
    assert.ok(mdText.includes('Homepage returned HTTP 500'));
  } finally {
    siteServer.close();
    polarServer.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('CLI single-site --out-robots and --pack-dir create complete EN/ES client bundle and enforce Pro gate', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'geo-seo-pack-'));
  const siteServer = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html lang="es-MX"><head><title>Tienda México</title><meta name="description" content="Tienda en linea mexicana con envios a todo el pais y atencion personalizada."></head><body><nav><a href="/catalogo">Catálogo</a></nav><h1>Tienda México</h1></body></html>');
      return;
    }
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\n');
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
        if (parsed.key === 'GEO-PRO-PACK' && parsed.organization_id === 'org-pack-test') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'lk_pack', status: 'granted', organization_id: 'org-pack-test' }));
          return;
        }
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Invalid key' }));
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
    const packDir = path.join(tmpDir, 'entrega-mx');
    const outRobots = path.join(tmpDir, 'standalone-robots.txt');

    // 1. Without Pro key, --pack-dir fails with exit code 2
    let rejectedCode = 0;
    try {
      await execFileAsync(
        process.execPath,
        [CLI_PATH, `http://127.0.0.1:${sitePort}/`, '--pack-dir', packDir],
        { env: { ...process.env, POLAR_LICENSE_KEY: '', POLAR_ORG_ID: '' } }
      );
    } catch (err) {
      rejectedCode = err.code;
    }
    assert.equal(rejectedCode, 2);

    // 2. With valid Pro key, writes full 4-file Spanish bundle + --out-robots
    await execFileAsync(
      process.execPath,
      [
        CLI_PATH,
        `http://127.0.0.1:${sitePort}/`,
        '--pro-key', 'GEO-PRO-PACK',
        '--org-id', 'org-pack-test',
        '--lang', 'es',
        '--brand', 'Aitlon Mexico',
        '--out-robots', outRobots,
        '--pack-dir', packDir,
      ],
      {
        env: {
          ...process.env,
          POLAR_API_BASE_URL: `http://127.0.0.1:${polarPort}`,
        },
      }
    );

    const [reportHtml, llmsTxt, robotsPatch, notesTxt, standaloneRobots] = await Promise.all([
      fs.readFile(path.join(packDir, 'report.html'), 'utf8'),
      fs.readFile(path.join(packDir, 'llms.txt'), 'utf8'),
      fs.readFile(path.join(packDir, 'robots-ai-patch.txt'), 'utf8'),
      fs.readFile(path.join(packDir, 'DELIVERY_NOTES.txt'), 'utf8'),
      fs.readFile(outRobots, 'utf8'),
    ]);

    assert.ok(reportHtml.includes('<html lang="es">'));
    assert.ok(reportHtml.includes('Aitlon Mexico'));
    assert.ok(reportHtml.includes('Tienda México'));
    assert.ok(llmsTxt.includes('# Tienda México'));
    assert.ok(llmsTxt.includes('/catalogo'));
    assert.ok(robotsPatch.includes('User-agent: GPTBot'));
    assert.equal(robotsPatch, standaloneRobots);
    assert.ok(notesTxt.includes('ENTREGA DE AUDITORIA GEO Y SEO TECNICO'));
    assert.ok(notesTxt.includes('report.html'));
    assert.ok(notesTxt.includes('robots-ai-patch.txt'));
  } finally {
    siteServer.close();
    polarServer.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('resolvePolarBenefitId resolves CLI > env > stamped config and clears <POLAR_BENEFIT_ID> placeholder', () => {
  assert.equal(resolvePolarBenefitId('', {}, LAUNCH_CONFIG), '');
  const stamped = { polarBenefitId: '11111111-2222-4333-8444-555555555555' };
  assert.equal(resolvePolarBenefitId('', {}, stamped), '11111111-2222-4333-8444-555555555555');
  assert.equal(
    resolvePolarBenefitId('', { POLAR_BENEFIT_ID: '22222222-3333-4444-8555-666666666666' }, stamped),
    '22222222-3333-4444-8555-666666666666'
  );
  assert.equal(
    resolvePolarBenefitId(
      '33333333-4444-4555-8666-777777777777',
      { POLAR_BENEFIT_ID: '22222222-3333-4444-8555-666666666666' },
      stamped
    ),
    '33333333-4444-4555-8666-777777777777'
  );
});

test('scripts/configure-launch.js stamps optional --polar-benefit-id UUIDv4 or clears <POLAR_BENEFIT_ID> when omitted', async () => {
  const tmpWith = await fs.mkdtemp(path.join(os.tmpdir(), 'geo-seo-benefit-with-'));
  const tmpWithout = await fs.mkdtemp(path.join(os.tmpdir(), 'geo-seo-benefit-without-'));
  const benefitUuid = '11111111-2222-4333-8444-555555555555';
  try {
    for (const tmpDir of [tmpWith, tmpWithout]) {
      for (const rel of TARGET_FILES) {
        const dest = path.join(tmpDir, rel);
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.copyFile(path.join(ROOT, rel), dest);
      }
    }

    const baseArgs = [
      STAMPER_PATH,
      '--github-user', 'demo-agency',
      '--polar-org-id', '123e4567-e89b-42d3-a456-426614174000',
      '--polar-url', 'https://buy.example.invalid/polar_cl_geo19',
      '--mp-url', 'https://mpago.la/2AbCdEf',
      '--support-email', 'hello@demo-agency.mx',
    ];

    // With UUIDv4 benefit ID
    await execFileAsync(process.execPath, [...baseArgs, '--polar-benefit-id', benefitUuid, '--dir', tmpWith]);
    const cfgWith = await fs.readFile(path.join(tmpWith, 'src/config.js'), 'utf8');
    assert.equal(cfgWith.includes('<POLAR_BENEFIT_ID>'), false);
    assert.ok(cfgWith.includes(benefitUuid));

    // Without benefit ID -> cleared to ''
    await execFileAsync(process.execPath, [...baseArgs, '--dir', tmpWithout]);
    const cfgWithout = await fs.readFile(path.join(tmpWithout, 'src/config.js'), 'utf8');
    assert.equal(cfgWithout.includes('<POLAR_BENEFIT_ID>'), false);
    assert.match(cfgWithout, /polarBenefitId:\s*''/);

    // Invalid (non-v4) benefit ID rejected
    await assert.rejects(
      execFileAsync(process.execPath, [
        ...baseArgs,
        '--polar-benefit-id', '00000000-0000-0000-0000-000000000000',
        '--dir', tmpWithout,
      ])
    );
  } finally {
    await fs.rm(tmpWith, { recursive: true, force: true });
    await fs.rm(tmpWithout, { recursive: true, force: true });
  }
});
