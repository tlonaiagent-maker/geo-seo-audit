import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { POLAR_VALIDATE_PATH, validatePolarLicenseKey } from '../src/license.js';
import { handleMcpRequest, MCP_TOOLS, SERVER_INFO } from '../src/mcp-server.js';

const CLI_PATH = path.resolve(new URL('../bin/geo-seo-audit.js', import.meta.url).pathname);

test('MCP stdio server handles initialize, tools/list, and tools/call in real child process', async () => {
  // Spin up local mock target site + mock Pro API
  const siteServer = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!doctype html><html lang="en"><head>
        <title>MCP Target Site</title>
        <meta name="description" content="Mock site for MCP stdio child-process integration verification.">
        <link rel="canonical" href="http://127.0.0.1/">
        <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"MCP Target"}</script>
      </head><body><nav><a href="/about">About</a></nav><h1>MCP Target</h1></body></html>`);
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
        if (parsed.key === 'POLAR-PRO-MCP' && parsed.organization_id === 'org-mcp') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'lk_mcp', status: 'granted', organization_id: 'org-mcp' }));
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

  const child = spawn(process.execPath, [CLI_PATH, '--mcp'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      POLAR_ORG_ID: 'org-mcp',
      POLAR_API_BASE_URL: `http://127.0.0.1:${polarPort}`,
    },
  });

  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map();

  rl.on('line', (line) => {
    const msg = JSON.parse(line);
    if (pending.has(msg.id)) {
      const resolve = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
    }
  });

  function rpc(id, method, params = {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`RPC timeout for ${method}`)), 8000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  try {
    // 1. initialize
    const initRes = await rpc(1, 'initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'test' } });
    assert.equal(initRes.result.serverInfo.name, 'geo-seo-audit');
    assert.equal(initRes.result.serverInfo.version, '0.4.3');
    assert.ok(initRes.result.capabilities.tools);

    // 2. tools/list
    const listRes = await rpc(2, 'tools/list');
    const names = listRes.result.tools.map((t) => t.name);
    assert.deepEqual(names, ['audit_site_geo_seo', 'generate_llms_txt', 'audit_sitemap_geo_seo']);

    // 3. tools/call -> audit_site_geo_seo
    const auditRes = await rpc(3, 'tools/call', {
      name: 'audit_site_geo_seo',
      arguments: { url: `http://127.0.0.1:${sitePort}/` },
    });
    assert.equal(auditRes.result.isError, false);
    const auditObj = JSON.parse(auditRes.result.content[0].text);
    assert.equal(auditObj.httpStatus, 200);
    assert.equal(auditObj.html.title, 'MCP Target Site');

    // 4. tools/call -> generate_llms_txt (free preview)
    const freeRes = await rpc(4, 'tools/call', {
      name: 'generate_llms_txt',
      arguments: { url: `http://127.0.0.1:${sitePort}/` },
    });
    const freeObj = JSON.parse(freeRes.result.content[0].text);
    assert.equal(freeObj.tier, 'free_preview');
    assert.ok(freeObj.llmsTxtPreview.includes('# MCP Target Site'));

    // 5. tools/call -> generate_llms_txt (Pro unlocked via mocked Pro API)
    const proRes = await rpc(5, 'tools/call', {
      name: 'generate_llms_txt',
      arguments: { url: `http://127.0.0.1:${sitePort}/`, proKey: 'POLAR-PRO-MCP' },
    });
    const proObj = JSON.parse(proRes.result.content[0].text);
    assert.equal(proObj.tier, 'pro');
    assert.ok(proObj.llmsTxt.includes('## Core Pages'));
    assert.ok(proObj.llmsTxt.includes('/about'));
  } finally {
    rl.close();
    child.kill();
    siteServer.close();
    polarServer.close();
  }
});

test('CLI blocks --out-llms without Pro key (exit code 2)', async () => {
  const exitCode = await new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI_PATH, 'https://example.com', '--out-llms', '/tmp/should-not-write.txt'], {
      stdio: 'ignore',
      env: { ...process.env, POLAR_LICENSE_KEY: '', POLAR_ORG_ID: '' },
    });
    child.on('exit', resolve);
  });
  assert.equal(exitCode, 2);
});

const STAMPED_LAUNCH_CONFIG = {
  polarOrgId: '11111111-2222-4333-8444-555555555555',
  polarBenefitId: '22222222-3333-4444-8555-666666666666',
  polarCheckoutUrl: 'https://buy.example.invalid/polar_cl_geo19_test',
  paymentproviderUrl: 'https://mpago.la/geo299_test',
  websiteUrl: 'https://demo-user.github.io/geo-seo-audit/',
  supportEmail: 'support@demo.mx',
};

test('v0.4.2-1: MCP_TOOLS exposes audit_sitemap_geo_seo with expected schema and SERVER_INFO v0.4.2', () => {
  assert.equal(SERVER_INFO.version, '0.4.3');
  const sitemapTool = MCP_TOOLS.find((t) => t.name === 'audit_sitemap_geo_seo');
  assert.ok(sitemapTool);
  assert.deepEqual(sitemapTool.inputSchema.required, ['url']);
  assert.equal(sitemapTool.inputSchema.properties.maxPages.default, 3);
  assert.equal(sitemapTool.inputSchema.properties.maxPages.minimum, 1);
  assert.equal(sitemapTool.inputSchema.properties.maxPages.maximum, 250);
  assert.ok(sitemapTool.inputSchema.properties.proKey);
  assert.ok(sitemapTool.inputSchema.properties.organizationId);
  assert.ok(sitemapTool.inputSchema.properties.benefitId);
  assert.equal(sitemapTool.inputSchema.properties.timeoutMs.default, 12000);

  const llmsTool = MCP_TOOLS.find((t) => t.name === 'generate_llms_txt');
  assert.ok(llmsTool.inputSchema.properties.benefitId);
});

test('v0.4.2-2: audit_sitemap_geo_seo free tier audits up to 3 pages and adds upgradeNote when sitemap has >3 URLs', async () => {
  const calls = [];
  const auditSitemapSiteFn = async (url, opts) => {
    calls.push({ url, opts });
    return {
      mode: 'sitemap',
      url,
      finalUrl: url,
      domain: 'demo.mx',
      summary: {
        pagesDiscovered: 12,
        pagesAudited: opts.maxPages,
        pagesSucceeded: opts.maxPages,
        pagesFailed: 0,
        overallSiteScore: 88,
      },
      sitemapDiscovery: { totalDiscovered: 12, urls: ['https://demo.mx/', 'https://demo.mx/a', 'https://demo.mx/b'] },
      pages: [{ url: 'https://demo.mx/', ok: true }],
      error: null,
    };
  };

  const resp = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 101,
      method: 'tools/call',
      params: { name: 'audit_sitemap_geo_seo', arguments: { url: 'https://demo.mx/' } },
    },
    { auditSitemapSiteFn, launchConfig: STAMPED_LAUNCH_CONFIG }
  );

  assert.equal(resp.result.isError, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.maxPages, 3);
  assert.equal(calls[0].opts.timeoutMs, 12000);

  const body = JSON.parse(resp.result.content[0].text);
  assert.equal(body.tier, 'free');
  assert.equal(body.summary.pagesDiscovered, 12);
  assert.equal(body.summary.pagesAudited, 3);
  assert.match(body.upgradeNote, /USD 0/);
  assert.ok(body.upgradeNote.includes(STAMPED_LAUNCH_CONFIG.polarCheckoutUrl));
  assert.ok(body.upgradeNote.includes(STAMPED_LAUNCH_CONFIG.websiteUrl));
  assert.equal(body.polarCheckoutUrl, STAMPED_LAUNCH_CONFIG.polarCheckoutUrl);
  assert.equal(body.websiteUrl, STAMPED_LAUNCH_CONFIG.websiteUrl);
});

test('v0.4.2-3: audit_sitemap_geo_seo free tier omits upgradeNote when sitemap discovers <=3 URLs', async () => {
  const resp = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 102,
      method: 'tools/call',
      params: { name: 'audit_sitemap_geo_seo', arguments: { url: 'https://small.mx/', maxPages: 2 } },
    },
    {
      launchConfig: STAMPED_LAUNCH_CONFIG,
      auditSitemapSiteFn: async (url, opts) => ({
        mode: 'sitemap',
        url,
        domain: 'small.mx',
        summary: { pagesDiscovered: 2, pagesAudited: opts.maxPages, overallSiteScore: 95 },
        sitemapDiscovery: { totalDiscovered: 2, urls: ['https://small.mx/', 'https://small.mx/about'] },
        pages: [],
        error: null,
      }),
    }
  );

  assert.equal(resp.result.isError, false);
  const body = JSON.parse(resp.result.content[0].text);
  assert.equal(body.tier, 'free');
  assert.equal(body.upgradeNote, undefined);
});

test('v0.4.2-4: audit_sitemap_geo_seo blocks maxPages > 3 without valid Pro key with 0 crawl fetches', async () => {
  let crawlCalls = 0;
  const resp = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 103,
      method: 'tools/call',
      params: { name: 'audit_sitemap_geo_seo', arguments: { url: 'https://demo.mx/', maxPages: 25 } },
    },
    {
      launchConfig: STAMPED_LAUNCH_CONFIG,
      auditSitemapSiteFn: async () => {
        crawlCalls += 1;
        throw new Error('Should not crawl when Pro gate rejects');
      },
    }
  );

  assert.equal(crawlCalls, 0);
  assert.equal(resp.result.isError, true);
  const body = JSON.parse(resp.result.content[0].text);
  assert.equal(body.tier, 'free');
  assert.equal(body.licenseReason, 'no_key_provided');
  assert.equal(body.licenseMessage, null);
  assert.match(body.upgradeNote, /USD 0/);
  assert.match(body.upgradeNote, /250 pages/);
  assert.equal(body.polarCheckoutUrl, STAMPED_LAUNCH_CONFIG.polarCheckoutUrl);
  assert.equal(body.websiteUrl, STAMPED_LAUNCH_CONFIG.websiteUrl);
});

test('v0.4.2-5: audit_sitemap_geo_seo rejects cross-product SHOP-* keys with 0 crawl fetches and 0 Pro network calls', async () => {
  let crawlCalls = 0;
  let fetchCalls = 0;
  const resp = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 104,
      method: 'tools/call',
      params: {
        name: 'audit_sitemap_geo_seo',
        arguments: { url: 'https://demo.mx/', maxPages: 20, proKey: 'SHOP-WRONG-PRODUCT-999' },
      },
    },
    {
      launchConfig: STAMPED_LAUNCH_CONFIG,
      auditSitemapSiteFn: async () => {
        crawlCalls += 1;
        throw new Error('Should not crawl');
      },
      validateLicenseFn: (opts) =>
        validatePolarLicenseKey({
          ...opts,
          fetchImpl: async () => {
            fetchCalls += 1;
            throw new Error('Should not hit Pro API for SHOP-* key');
          },
        }),
    }
  );

  assert.equal(crawlCalls, 0);
  assert.equal(fetchCalls, 0);
  assert.equal(resp.result.isError, true);
  const body = JSON.parse(resp.result.content[0].text);
  assert.equal(body.tier, 'free');
  assert.equal(body.licenseReason, 'wrong_product_license');
  assert.match(body.licenseMessage, /shopify-store-intel/i);
});

test('v0.4.2-6: audit_sitemap_geo_seo unlocks up to 250 pages with valid GEO-* key and enforces benefitId', async () => {
  const seenLicenseOpts = [];
  const crawlOpts = [];
  const resp = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 105,
      method: 'tools/call',
      params: {
        name: 'audit_sitemap_geo_seo',
        arguments: {
          url: 'https://demo.mx/',
          maxPages: 120,
          proKey: 'GEO-PRO-VALID-123',
          benefitId: '33333333-4444-4555-8666-777777777777',
          timeoutMs: 8000,
        },
      },
    },
    {
      launchConfig: STAMPED_LAUNCH_CONFIG,
      validateLicenseFn: async (opts) => {
        seenLicenseOpts.push(opts);
        return { valid: true, tier: 'pro', reason: 'ok' };
      },
      auditSitemapSiteFn: async (url, opts) => {
        crawlOpts.push({ url, opts });
        return {
          mode: 'sitemap',
          url,
          domain: 'demo.mx',
          summary: { pagesDiscovered: 120, pagesAudited: 120, overallSiteScore: 92 },
          pages: [],
          error: null,
        };
      },
    }
  );

  assert.equal(resp.result.isError, false);
  assert.equal(seenLicenseOpts.length, 1);
  assert.equal(seenLicenseOpts[0].benefitId, '33333333-4444-4555-8666-777777777777');
  assert.equal(seenLicenseOpts[0].organizationId, STAMPED_LAUNCH_CONFIG.polarOrgId);
  assert.equal(crawlOpts[0].opts.maxPages, 120);
  assert.equal(crawlOpts[0].opts.timeoutMs, 8000);
  const body = JSON.parse(resp.result.content[0].text);
  assert.equal(body.tier, 'pro');
  assert.equal(body.upgradeNote, undefined);
});

test('v0.4.2-7: audit_sitemap_geo_seo validates invalid maxPages/missing url and generate_llms_txt forwards benefitId', async () => {
  let crawlCalls = 0;
  for (const args of [{}, { url: 'https://demo.mx', maxPages: 0 }, { url: 'https://demo.mx', maxPages: 251 }]) {
    const res = await handleMcpRequest(
      { jsonrpc: '2.0', id: 106, method: 'tools/call', params: { name: 'audit_sitemap_geo_seo', arguments: args } },
      { auditSitemapSiteFn: async () => { crawlCalls += 1; return {}; } }
    );
    assert.equal(res.result.isError, true);
  }
  assert.equal(crawlCalls, 0);

  const seenBenefitIds = [];
  const llmsRes = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 107,
      method: 'tools/call',
      params: {
        name: 'generate_llms_txt',
        arguments: {
          url: 'https://demo.mx/',
          proKey: 'GEO-PRO-LLMS',
          benefitId: '44444444-5555-4666-8777-888888888888',
        },
      },
    },
    {
      launchConfig: STAMPED_LAUNCH_CONFIG,
      validateLicenseFn: async (opts) => {
        seenBenefitIds.push(opts.benefitId);
        return { valid: true, tier: 'pro', reason: 'ok' };
      },
      auditSiteFn: async () => ({
        url: 'https://demo.mx/',
        finalUrl: 'https://demo.mx/',
        domain: 'demo.mx',
        geoScore: 90,
        seoScore: 95,
        html: { title: 'Demo MX', metaDescription: 'Demo site description', internalLinks: [] },
        robots: { reachable: true, sitemaps: [], aiBots: {} },
        sitemap: { validXml: false },
        error: null,
      }),
    }
  );
  assert.equal(llmsRes.result.isError, false);
  assert.deepEqual(seenBenefitIds, ['44444444-5555-4666-8777-888888888888']);
  assert.equal(JSON.parse(llmsRes.result.content[0].text).tier, 'pro');
});

test('v0.4.3-1: audit_site_geo_seo keeps every audit field and adds a Gumroad upgradeNote when configured', async () => {
  const gum = 'https://tlonai.gumroad.com/l/geo-seo-audit-pro';
  const audit = { url: 'https://demo.mx/', domain: 'demo.mx', geoScore: 71, seoScore: 80, error: null };
  const res = await handleMcpRequest(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'audit_site_geo_seo', arguments: { url: 'demo.mx' } } },
    { auditSiteFn: async () => audit, launchConfig: { polarCheckoutUrl: gum, websiteUrl: 'https://tlonaiagent-maker.github.io/geo-seo-audit/' } }
  );
  assert.equal(res.result.isError, false);
  const body = JSON.parse(res.result.content[0].text);
  for (const [k, v] of Object.entries(audit)) assert.deepEqual(body[k], v);
  assert.ok(body.upgradeNote.includes(gum));
  assert.ok(body.upgradeNote.includes('https://tlonaiagent-maker.github.io/geo-seo-audit/'));
});

test('v0.4.3-2: audit_site_geo_seo omits upgradeNote when the audit errors', async () => {
  const res = await handleMcpRequest(
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'audit_site_geo_seo', arguments: { url: 'bad.invalid' } } },
    { auditSiteFn: async () => ({ url: 'bad.invalid', error: 'fetch failed' }) }
  );
  assert.equal(res.result.isError, true);
  const body = JSON.parse(res.result.content[0].text);
  assert.equal(body.error, 'fetch failed');
  assert.equal('upgradeNote' in body, false);
});

test('v0.4.3-3: mcp-server.js has no coming Pro tier copy and SERVER_INFO is 0.4.3', async () => {
  const fs = await import('node:fs/promises');
  const src = await fs.readFile(new URL('../src/mcp-server.js', import.meta.url), 'utf8');
  assert.equal(src.split('coming Pro tier').length - 1, 0);
  assert.equal(SERVER_INFO.version, '0.4.3');
});

test('v0.4.3-4: configure-launch stamps free-launch and Gumroad audit upgrade copy with no banned terms', async () => {
  const fs = await import('node:fs/promises');
  const { configureLaunch } = await import('../scripts/configure-launch.js');
  const os = await import('node:os');
  const { spawnSync } = await import('node:child_process');
  const gum = 'https://tlonai.gumroad.com/l/geo-seo-audit-pro';
  async function stamp(extra) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'v043-stamp-'));
    const root = path.resolve(new URL('..', import.meta.url).pathname);
    const r = spawnSync('cp', ['-r', ...(await fs.readdir(root)).filter((n) => !['node_modules', 'dist', '.git'].includes(n)).map((n) => path.join(root, n)), dir]);
    assert.equal(r.status, 0);
    await configureLaunch({ dir, githubUser: 'tlonaiagent-maker', supportEmail: 'help@example.com', freeLaunch: true, ...extra });
    return { dir, src: await fs.readFile(path.join(dir, 'src', 'mcp-server.js'), 'utf8') };
  }
  const bare = await stamp({});
  const withGum = await stamp({ gumroadProUrl: gum, mpFixpackUrl: 'https://mpago.li/21ELagN' });
  try {
    assert.ok(!/example\.invalid/i.test(bare.src));
    assert.ok(!bare.src.includes('USD 0'));
    assert.ok(!bare.src.includes('coming Pro tier'));
    assert.ok(withGum.src.includes(`USD 0 one-time instant download at ${gum}`));
    assert.ok(withGum.src.includes('https://mpago.li/21ELagN'));
    assert.ok(!/example\.invalid/i.test(withGum.src));
  } finally {
    await fs.rm(bare.dir, { recursive: true, force: true });
    await fs.rm(withGum.dir, { recursive: true, force: true });
  }
});
