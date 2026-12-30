import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  buildMcpConfig,
  buildVerifyKeyPayload,
  CLI_VERSION,
  formatVerifyKeySummary,
  parseArgs,
} from '../bin/geo-seo-audit.js';
import { POLAR_VALIDATE_PATH } from '../src/license.js';
import { normalizeGeoInput, runGeoApifyActor, toGeoDatasetRecord } from '../src/apify-main.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const CLI_PATH = path.join(ROOT, 'bin', 'geo-seo-audit.js');

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

async function runCli(args, envOverrides = {}) {
  const env = { ...process.env, ...envOverrides };
  try {
    const res = await execFileAsync(process.execPath, [CLI_PATH, ...args], { timeout: 15000, env });
    return { exitCode: 0, stdout: res.stdout, stderr: res.stderr };
  } catch (err) {
    return {
      exitCode: typeof err.code === 'number' ? err.code : -1,
      stdout: String(err.stdout || ''),
      stderr: String(err.stderr || ''),
    };
  }
}

function createMockPolar(handler) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      let payload = {};
      try {
        payload = JSON.parse(body || '{}');
      } catch {
        payload = {};
      }
      calls.push({ method: req.method, url: req.url, payload });
      const reply = handler(req, payload);
      res.writeHead(reply.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply.body));
    });
  });
  return { server, calls };
}

test('v0.4.2-1: parseArgs supports --verify-key and --mcp-config clients, default, and shorthand', () => {
  assert.equal(parseArgs(['--verify-key']).verifyKey, true);
  assert.equal(parseArgs(['--mcp-config']).mcpConfig, 'claude');
  assert.equal(parseArgs(['--mcp-config', '--json']).mcpConfig, 'claude');
  assert.equal(parseArgs(['--mcp-config', 'cursor']).mcpConfig, 'cursor');
  assert.equal(parseArgs(['--mcp-config=vscode']).mcpConfig, 'vscode');
  assert.equal(parseArgs(['--mcp-config', 'windsurf']).mcpConfig, 'windsurf');
  assert.equal(CLI_VERSION, '0.4.3');
});

test('v0.4.2-2: --mcp-config emits valid JSON for claude, cursor, vscode, and windsurf and rejects unknown clients with exit 1', async () => {
  for (const client of ['claude', 'cursor', 'windsurf']) {
    const args = client === 'claude' ? ['--mcp-config'] : ['--mcp-config', client];
    const res = await runCli(args, { POLAR_LICENSE_KEY: '' });
    assert.equal(res.exitCode, 0, client);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.mcpServers['geo-seo-audit'].command, 'npx');
    assert.deepEqual(parsed.mcpServers['geo-seo-audit'].args, ['-y', 'geo-seo-audit', '--mcp']);
    assert.deepEqual(parsed.mcpServers['geo-seo-audit'].env, { POLAR_LICENSE_KEY: '<YOUR_PRO_KEY>' });
  }

  const vscodeRes = await runCli(['--mcp-config', 'vscode'], { POLAR_LICENSE_KEY: '' });
  assert.equal(vscodeRes.exitCode, 0);
  const vscode = JSON.parse(vscodeRes.stdout);
  assert.equal(vscode.servers['geo-seo-audit'].type, 'stdio');
  assert.equal(vscode.servers['geo-seo-audit'].command, 'npx');
  assert.deepEqual(vscode.servers['geo-seo-audit'].env, { POLAR_LICENSE_KEY: '<YOUR_PRO_KEY>' });

  const invalid = await runCli(['--mcp-config', 'emacs'], { POLAR_LICENSE_KEY: '' });
  assert.equal(invalid.exitCode, 1);
  assert.equal(invalid.stdout.trim(), '');
  assert.match(invalid.stderr, /Unsupported --mcp-config client "emacs"/);
  assert.match(invalid.stderr, /claude, cursor, vscode, windsurf/);

  assert.throws(() => buildMcpConfig('unknown'), /Supported clients: claude, cursor, vscode, windsurf/);
});

test('v0.4.2-3: --mcp-config never echoes POLAR_LICENSE_KEY env or --pro-key values', async () => {
  const envSecret = 'GEO-ENV-SECRET-CANARY-123';
  const flagSecret = 'GEO-FLAG-SECRET-CANARY-456';
  const envRes = await runCli(['--mcp-config', 'claude'], { POLAR_LICENSE_KEY: envSecret });
  assert.equal(envRes.exitCode, 0);
  assert.equal(envRes.stdout.includes(envSecret), false);
  assert.equal(envRes.stderr.includes(envSecret), false);
  assert.equal(envRes.stdout.includes('<YOUR_PRO_KEY>'), true);

  const flagRes = await runCli(['--mcp-config', 'cursor', '--pro-key', flagSecret], {
    POLAR_LICENSE_KEY: envSecret,
  });
  assert.equal(flagRes.exitCode, 0);
  assert.equal(flagRes.stdout.includes(envSecret), false);
  assert.equal(flagRes.stdout.includes(flagSecret), false);
  assert.equal(JSON.parse(flagRes.stdout).mcpServers['geo-seo-audit'].env.POLAR_LICENSE_KEY, '<YOUR_PRO_KEY>');
});

test('v0.4.2-4: --verify-key --json validates a key without a target URL, exits 0, and never prints the raw key', async () => {
  const validKey = 'GEO-PRO-VALID-1234';
  const mock = createMockPolar((req, payload) => {
    if (req.method === 'POST' && req.url === POLAR_VALIDATE_PATH && payload.key === validKey) {
      return {
        status: 200,
        body: {
          id: 'lk_geo_1',
          organization_id: payload.organization_id,
          benefit_id: payload.benefit_id,
          display_key: 'GEO-****-1234',
          status: 'granted',
          expires_at: null,
        },
      };
    }
    return { status: 404, body: { detail: 'License key not found' } };
  });
  const port = await listen(mock.server);
  const benefitId = '11111111-2222-4333-8444-555555555555';
  try {
    const res = await runCli(
      [
        '--verify-key',
        '--json',
        '--pro-key',
        validKey,
        '--org-id',
        'org-test-uuid',
        '--benefit-id',
        benefitId,
      ],
      { POLAR_API_BASE_URL: `http://127.0.0.1:${port}`, POLAR_LICENSE_KEY: '' }
    );
    assert.equal(res.exitCode, 0);
    assert.equal(res.stdout.includes(validKey), false);
    assert.equal(res.stderr.includes(validKey), false);
    const payload = JSON.parse(res.stdout);
    assert.deepEqual(Object.keys(payload).sort(), [
      'benefitIdConfigured',
      'orgIdConfigured',
      'package',
      'reason',
      'status',
      'valid',
      'version',
    ]);
    assert.deepEqual(payload, {
      valid: true,
      package: 'geo-seo-audit',
      version: '0.4.3',
      reason: 'ok',
      status: 'granted',
      orgIdConfigured: true,
      benefitIdConfigured: true,
    });
    assert.equal(mock.calls.length, 1);
    assert.equal(mock.calls[0].payload.organization_id, 'org-test-uuid');
    assert.equal(mock.calls[0].payload.benefit_id, benefitId);
  } finally {
    mock.server.close();
  }
});

test('v0.4.2-5: --verify-key missing key and wrong SHOP-* prefix exit 2 with zero Pro network calls', async () => {
  const missing = await runCli(['--verify-key', '--json'], {
    POLAR_LICENSE_KEY: '',
    POLAR_ORG_ID: '',
    POLAR_BENEFIT_ID: '',
  });
  assert.equal(missing.exitCode, 2);
  const missingPayload = JSON.parse(missing.stdout);
  assert.equal(missingPayload.valid, false);
  assert.equal(missingPayload.reason, 'missing_key');
  assert.equal(missingPayload.status, null);
  assert.equal(missingPayload.orgIdConfigured, false);
  assert.equal(missingPayload.benefitIdConfigured, false);
  assert.equal(Object.prototype.hasOwnProperty.call(missingPayload, 'key'), false);

  const wrongKey = 'SHOP-WRONG-PRODUCT-9999';
  let polarCalls = 0;
  const mock = createMockPolar(() => {
    polarCalls += 1;
    return { status: 500, body: { detail: 'should not be called' } };
  });
  const port = await listen(mock.server);
  try {
    const wrong = await runCli(['--verify-key', '--json', '--pro-key', wrongKey], {
      POLAR_API_BASE_URL: `http://127.0.0.1:${port}`,
      POLAR_LICENSE_KEY: '',
    });
    assert.equal(wrong.exitCode, 2);
    const wrongPayload = JSON.parse(wrong.stdout);
    assert.equal(wrongPayload.valid, false);
    assert.equal(wrongPayload.reason, 'wrong_product_license');
    assert.equal(wrong.stdout.includes(wrongKey), false);
    assert.equal(polarCalls, 0);
  } finally {
    mock.server.close();
  }
});

test('v0.4.2-6: --verify-key human summary redacts raw key from server error and formats HTTP 422 cleanly', async () => {
  const rawKey = 'GEO-ECHO-RAW-SECRET-7777';
  const mock = createMockPolar(() => ({
    status: 422,
    body: {
      error: 'RequestValidationError',
      detail: [
        {
          type: 'value_error',
          loc: ['body', 'key'],
          msg: `Invalid license key ${rawKey}`,
        },
      ],
    },
  }));
  const port = await listen(mock.server);
  try {
    const res = await runCli(['--verify-key', '--pro-key', rawKey, '--org-id', 'org-test-uuid'], {
      POLAR_API_BASE_URL: `http://127.0.0.1:${port}`,
      POLAR_LICENSE_KEY: '',
    });
    assert.equal(res.exitCode, 2);
    assert.match(res.stdout, /License check: INVALID/);
    assert.match(res.stdout, /Package: geo-seo-audit v0\.4\.3/);
    assert.match(res.stdout, /Reason: invalid_license_key/);
    assert.match(res.stdout, /Detail: body\.key: /);
    assert.equal(res.stdout.includes('[object Object]'), false);
    assert.equal(res.stdout.includes(rawKey), false);
    assert.equal(res.stderr.includes(rawKey), false);
    assert.match(res.stdout, /\[REDACTED\]/);
  } finally {
    mock.server.close();
  }

  const summary = formatVerifyKeySummary(
    { valid: false, reason: 'invalid_license_key', message: 'bad key SECRET-123', status: null },
    { packageName: 'geo-seo-audit', version: '0.4.3', orgIdConfigured: false, benefitIdConfigured: false, secret: 'SECRET-123' }
  );
  assert.equal(summary.includes('SECRET-123'), false);
  assert.equal(buildVerifyKeyPayload({ valid: true, reason: 'ok', status: 'granted' }, { orgIdConfigured: true }).orgIdConfigured, true);
});

test('v0.4.2-7: EN docs, README, llms-full, package metadata, and SERVER_INFO are synced at v0.4.2 with activation quickstart lines', async () => {
  const docs = await fs.readFile(path.join(ROOT, 'docs/index.html'), 'utf8');
  const readme = await fs.readFile(path.join(ROOT, 'README.md'), 'utf8');
  const llmsFull = await fs.readFile(path.join(ROOT, 'docs/llms-full.txt'), 'utf8');
  const esDocs = await fs.readFile(path.join(ROOT, 'docs/es/index.html'), 'utf8');
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
  const serverJson = JSON.parse(await fs.readFile(path.join(ROOT, 'server.json'), 'utf8'));
  const actor = JSON.parse(await fs.readFile(path.join(ROOT, '.actor/actor.json'), 'utf8'));

  for (const doc of [docs, readme]) {
    assert.ok(doc.includes('--verify-key'), 'missing --verify-key quickstart line');
    assert.ok(doc.includes('--mcp-config claude'), 'missing --mcp-config claude quickstart line');
    assert.equal(doc.includes('\u2014'), false);
  }
  assert.ok(llmsFull.includes('geo-seo-audit v0.4.3'));
  assert.ok(llmsFull.includes('--verify-key'));
  assert.ok(llmsFull.includes('--mcp-config'));
  assert.ok(esDocs.includes('v0.4.3'));
  assert.equal(pkg.version, '0.4.3');
  assert.equal(serverJson.version, '0.4.3');
  assert.equal(serverJson.packages[0].version, '0.4.3');
  assert.equal(actor.version, '0.4.3');
  assert.deepEqual(Object.keys(pkg.dependencies), ['cheerio']);
});

test('v0.4.2-8: runGeoApifyActor works end-to-end with a mocked Actor and emits synced v0.4.2 dataset fields', async () => {
  const sampleAudit = {
    domain: 'demo.mx',
    finalUrl: 'https://demo.mx/',
    httpStatus: 200,
    overallScore: 74,
    geoScore: 68,
    seoScore: 80,
    llmsTxt: {
      present: true,
      specCompliant: true,
      hasH1: true,
      hasBlockquote: true,
      hasH2Sections: true,
      markdownLinkCount: 3,
      title: 'Demo MX',
    },
    llmsFullTxt: { present: true },
    robots: { reachable: true, aiBotsAllowedCount: 6 },
    sitemap: { reachable: true, validXml: true, isSitemapIndex: false, urlCountSampled: 9 },
    html: {
      title: 'Demo MX',
      metaDescription: 'Demo',
      canonical: 'https://demo.mx/',
      lang: 'es-MX',
      h1Count: 1,
      jsonLd: { types: ['Organization'] },
    },
    latencyMs: 99,
    issues: [
      { severity: 'medium', category: 'seo', code: 'DEMO', message: 'English issue', messageEs: 'Aviso en espanol' },
    ],
    recommendations: [{ priority: 'medium', category: 'seo', en: 'Fix EN', es: 'Corrige ES' }],
    error: null,
  };
  const lifecycle = [];
  const pushed = [];
  const actor = {
    async init() {
      lifecycle.push('init');
    },
    async getInput() {
      return { urls: ['demo.mx'], lang: 'es', includeGeneratedLlmsTxt: false, concurrency: 2, timeoutSecs: 5 };
    },
    async pushData(record) {
      lifecycle.push('pushData');
      pushed.push(record);
    },
    async exit() {
      lifecycle.push('exit');
    },
  };
  let auditArgs = null;
  const records = await runGeoApifyActor({
    actor,
    auditFn: async (urls, options) => {
      auditArgs = { urls, options };
      return [sampleAudit];
    },
  });
  assert.equal(lifecycle[0], 'init');
  assert.equal(lifecycle[lifecycle.length - 1], 'exit');
  assert.equal(records.length, 1);
  assert.equal(pushed.length, 1);
  assert.deepEqual(auditArgs.urls, ['demo.mx']);
  assert.equal(auditArgs.options.concurrency, 2);
  assert.equal(auditArgs.options.timeoutMs, 5000);
  for (const field of ['overallScore', 'geoScore', 'seoScore', 'aiBotsAllowedCount', 'llmsTxt', 'sitemap', 'issues']) {
    assert.ok(Object.prototype.hasOwnProperty.call(records[0], field), `missing field ${field}`);
  }
  assert.equal(records[0].overallScore, 74);
  assert.equal(records[0].llmsTxt.specCompliant, true);
  assert.equal(records[0].sitemap.urlCountSampled, 9);
  assert.equal(records[0].issues[0].message, 'Aviso en espanol');
  assert.equal(records[0].recommendations[0], 'Corrige ES');
  assert.equal(records[0].generatedLlmsTxt, undefined);

  const enRecord = toGeoDatasetRecord(sampleAudit, true, 'en');
  assert.equal(enRecord.issues[0].message, 'English issue');
  assert.ok(enRecord.generatedLlmsTxt.includes('# Demo MX'));

  const normalized = normalizeGeoInput({ urls: ['a.mx', '', 'b.mx'], concurrency: 99, timeoutSecs: 0 });
  assert.deepEqual(normalized.urls, ['a.mx', 'b.mx']);
  assert.equal(normalized.concurrency, 5);
  assert.equal(normalized.timeoutSecs, 3);
});

test('v0.4.2-9: geo-seo-audit Dockerfile, actor manifest, and schemas stay valid with cheerio as the only runtime dependency', async () => {
  const actor = JSON.parse(await fs.readFile(path.join(ROOT, '.actor/actor.json'), 'utf8'));
  const input = JSON.parse(await fs.readFile(path.join(ROOT, '.actor/input_schema.json'), 'utf8'));
  const dataset = JSON.parse(await fs.readFile(path.join(ROOT, '.actor/dataset_schema.json'), 'utf8'));
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
  const dockerfile = await fs.readFile(path.join(ROOT, 'Dockerfile'), 'utf8');

  assert.equal(actor.name, 'geo-seo-audit');
  assert.equal(actor.version, '0.4.3');
  assert.equal(actor.inputSchema, './input_schema.json');
  const out = JSON.parse(await fs.readFile(path.join(ROOT, '.actor/output_schema.json'), 'utf8'));
  assert.equal(actor.outputSchema, './output_schema.json');
  assert.equal(out.actorOutputSchemaVersion, 1);
  assert.ok(out.title && out.properties.results);
  for (const prop of Object.values(out.properties)) {
    assert.equal(prop.type, 'string');
    assert.ok(prop.title);
    assert.ok(prop.template.includes('{{links.apiDefaultDatasetUrl}}'));
    assert.deepEqual(Object.keys(prop).filter((k) => !['title', 'type', 'description', 'template'].includes(k)), []);
  }
  assert.equal(actor.storages.dataset, './dataset_schema.json');
  assert.equal(actor.dockerfile, '../Dockerfile');
  assert.ok(input.required.includes('urls'));
  for (const field of ['overallScore', 'geoScore', 'seoScore', 'aiBotsAllowedCount', 'llmsTxt', 'sitemap', 'issues']) {
    assert.ok(dataset.fields.properties[field], `dataset_schema missing ${field}`);
  }
  assert.equal(dataset.fields.type, 'object');
  assert.equal(typeof dataset.fields.properties, 'object');
  assert.notEqual(typeof dataset.fields.title, 'object');
  for (const col of dataset.views.overview.transformation.fields) {
    assert.ok(dataset.fields.properties[col], `overview view column ${col} missing from fields.properties`);
  }
  assert.match(dockerfile, /rm -rf ~\/\.npm/);
  assert.deepEqual(Object.keys(pkg.dependencies), ['cheerio']);
  assert.equal(Object.prototype.hasOwnProperty.call(pkg.dependencies, 'apify'), false);
  assert.match(dockerfile, /FROM apify\/actor-node:22/);
  assert.match(dockerfile, /npm install --omit=dev/);
  assert.match(dockerfile, /npm install apify@\^3\.8\.0 --no-save/);
  assert.match(dockerfile, /CMD \["node", "src\/apify-main\.js"\]/);
  assert.ok(!/playwright|puppeteer|chromium/i.test(dockerfile));
});
