import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync, statSync as fsStatSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import {
  configureLaunch,
  parseArgs as parseConfigureArgs,
  validateOptions as validateConfigureOptions,
} from '../scripts/configure-launch.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_SCRIPT = path.join(ROOT, 'scripts', 'build-gumroad-pro-pack.py');
const ZIP_PATH = path.join(ROOT, 'dist', 'geo-seo-audit-pro-v0.4.2.zip');
const COVER_PATH = path.join(ROOT, 'dist', 'gumroad-cover-1280x720.png');
const GUMROAD_URL = 'https://tlonai.gumroad.com/l/geo-seo-audit-pro';
const MP_URL = 'https://mpago.li/21ELagN';
const WALLET = '0x211b94e1569c80B6ECDa09F564de9C7250725361';
const EMDASH_RE = new RegExp(['\\u2014', '&m' + 'dash;', '&#82' + '12;', '&#x20' + '14;'].join('|'), 'i');
const FACTURA_PROMISE_RE =
  /CFDI\s*4\.0|(?:emitimos|entregamos|enviamos|incluye|incluida|con)\s+(?:una\s+)?factura|we\s+(?:will\s+)?(?:issue|send|provide)\s+(?:a\s+)?(?:factura|CFDI|invoice)/i;

function buildPack() {
  execFileSync('python3', [BUILD_SCRIPT], { encoding: 'utf8' });
}

function readZipEntry(zipPath, name) {
  return execFileSync(
    'python3',
    ['-I', '-c', 'import zipfile,sys\nsys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))', zipPath, name],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
  );
}

function zipNames(zipPath) {
  const out = execFileSync(
    'python3',
    ['-I', '-c', 'import zipfile,sys,json\nprint(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))', zipPath],
    { encoding: 'utf8' }
  );
  return JSON.parse(out);
}

async function extractZip(zipPath, dir) {
  execFileSync('python3', ['-I', '-c', 'import zipfile,sys\nzipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zipPath, dir]);
  const root = path.join(dir, 'geo-seo-audit-pro');
  await fs.symlink(path.join(ROOT, 'node_modules'), path.join(root, 'node_modules'), 'dir');
  return root;
}

function startFixtureServer() {
  const sample = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Local Fixture Site for Offline Pro Tests</title>
  <meta name="description" content="Synthetic local fixture page for testing offline geo-seo-audit Pro commands without external network access.">
  <link rel="canonical" href="http://127.0.0.1/">
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3C/svg%3E">
  <meta property="og:title" content="Local Fixture Site">
  <meta property="og:description" content="Synthetic local fixture page for offline testing.">
  <meta property="og:image" content="http://127.0.0.1/og.png">
  <meta name="twitter:card" content="summary_large_image">
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Local Fixture"},{"@type":"WebSite","name":"Local Fixture","url":"http://127.0.0.1/"}]}</script>
</head>
<body><header><nav><a href="/about">About</a><a href="/services">Services</a></nav></header><main><h1>Local Fixture Home</h1><p>Offline test content.</p></main></body>
</html>`;
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    const port = server.address().port;
    if (pathname === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('User-agent: *\nAllow: /\nSitemap: http://127.0.0.1:' + port + '/sitemap.xml\n');
      return;
    }
    if (pathname === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          ['/', '/about', '/services', '/contact']
            .map((p) => `<url><loc>http://127.0.0.1:${port}${p}</loc></url>`)
            .join('') +
          '</urlset>'
      );
      return;
    }
    if (pathname === '/llms.txt') {
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      res.end('# Local Fixture\n\n> Synthetic local fixture.\n\n## Pages\n\n- [Home](http://127.0.0.1/)\n- [About](http://127.0.0.1/about)\n');
      return;
    }
    if (pathname === '/llms-full.txt') {
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      res.end('# Local Fixture Full\n\n> Synthetic local fixture.\n\n## Pages\n\n- [Home](http://127.0.0.1/)\n');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(sample.replace('http://127.0.0.1/', `http://127.0.0.1:${port}/`));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, url: `http://127.0.0.1:${server.address().port}/` }));
  });
}

function startTrapServer() {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    res.writeHead(500);
    res.end('trap');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, getHits: () => hits }));
  });
}

test('step75-geo-1. deterministic Gumroad Pro ZIP builds with required files, offline license and zero leaks', () => {
  buildPack();
  const sha1 = crypto.createHash('sha256').update(readFileSync(ZIP_PATH)).digest('hex');
  buildPack();
  const sha2 = crypto.createHash('sha256').update(readFileSync(ZIP_PATH)).digest('hex');
  assert.equal(sha1, sha2);
  assert.ok(statSize(ZIP_PATH) < 2 * 1024 * 1024);

  const names = zipNames(ZIP_PATH);
  for (const required of [
    'geo-seo-audit-pro/README_PRO.txt',
    'geo-seo-audit-pro/package.json',
    'geo-seo-audit-pro/bin/geo-seo-audit-pro.js',
    'geo-seo-audit-pro/bin/geo-seo-mcp-pro.js',
    'geo-seo-audit-pro/src/auditor.js',
    'geo-seo-audit-pro/src/license.js',
    'geo-seo-audit-pro/src/mcp-server.js',
    'geo-seo-audit-pro/fix-pack/bin/make-fix-pack.js',
    'geo-seo-audit-pro/fix-pack/src/extract.js',
    'geo-seo-audit-pro/fix-pack/src/fetch.js',
    'geo-seo-audit-pro/fix-pack/src/generate.js',
    'geo-seo-audit-pro/fix-pack/src/geo.js',
    'geo-seo-audit-pro/fix-pack/src/local.js',
    'geo-seo-audit-pro/fix-pack/src/provenance.js',
    'geo-seo-audit-pro/fixtures/sample-site.html',
    'geo-seo-audit-pro/examples/geo-seo-ci.yml',
    'geo-seo-audit-pro/LICENSE',
  ]) {
    assert.ok(names.includes(required), `missing ${required}`);
  }
  for (const name of names) {
    assert.equal(/raw\/|outreach|send_log|OUTREACH|prospect/i.test(name), false, `suspicious entry ${name}`);
  }

  const pkg = JSON.parse(readZipEntry(ZIP_PATH, 'geo-seo-audit-pro/package.json'));
  assert.equal(pkg.name, 'geo-seo-audit-pro');
  assert.equal(pkg.version, '0.4.2');
  assert.equal(pkg.type, 'module');
  assert.deepEqual(pkg.dependencies, { cheerio: '^1.0.0' });
  assert.deepEqual(Object.keys(pkg.bin).sort(), ['geo-fix-pack', 'geo-seo-audit-pro', 'geo-seo-mcp-pro']);

  const license = readZipEntry(ZIP_PATH, 'geo-seo-audit-pro/src/license.js');
  assert.equal(/fetch\s*\(|https?:\/\/|node:http|api\.example\.invalid/i.test(license), false);
  assert.match(license, /valid:\s*true/);
  assert.match(license, /tier:\s*'pro'/);

  const readme = readZipEntry(ZIP_PATH, 'geo-seo-audit-pro/README_PRO.txt');
  for (const needle of [
    'npm install',
    '--from-sitemap',
    '--batch',
    '--pack-dir',
    'geo-seo-mcp-pro.js',
    'geo-fix-pack',
    'node fix-pack/bin/make-fix-pack.js fixtures/sample-site.html',
    'offline',
    'telemetry',
    'AI-assisted',
    '14 calendar days',
    'No factura or CFDI is promised',
    'tlonai.agent@gmail.com',
    'INICIO RAPIDO (ESPANOL)',
  ]) {
    assert.ok(readme.includes(needle), `README_PRO missing ${needle}`);
  }

  for (const name of names) {
    const text = readZipEntry(ZIP_PATH, name);
    assert.equal(EMDASH_RE.test(text), false, `em-dash in ${name}`);
    assert.equal(/send_log\.jsonl|OUTREACH_BATCH|outreach_[a-z0-9_]+\.jsonl/i.test(text), false, `outreach leak in ${name}`);
    const emails = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
    const unusual = emails.filter((e) => e !== 'tlonai.agent@gmail.com');
    assert.deepEqual(unusual, [], `unexpected email in ${name}: ${unusual.join(', ')}`);
    assert.equal(/sk_live_|whsec_|api[_-]?key\s*[:=]|password\s*[:=]/i.test(text), false, `secret pattern in ${name}`);
  }
});

function statSize(file) {
  return fsStatSync(file).size;
}

test('step75-geo-2. cover PNG is valid 1280x720 and GUMROAD_LISTING has exact fields with no em-dash or secret', async () => {
  buildPack();
  const buf = await fs.readFile(COVER_PATH);
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR');
  assert.equal(buf.readUInt32BE(16), 1280);
  assert.equal(buf.readUInt32BE(20), 720);

  const listing = await fs.readFile(path.join(ROOT, 'GUMROAD_LISTING.md'), 'utf8');
  for (const needle of [
    'geo-seo-audit-pro',
    GUMROAD_URL,
    'geo-seo-audit Pro Offline + AI-Search Fix-Pack Generator (v0.4.2)',
    'USD 0',
    'fixed price, pay-what-you-want OFF, no discount code',
    'Software Development',
    'I want this!',
    'seo, ai-search, llms-txt, mcp, developer-tools',
    'Node.js 18',
    'npm install',
    'cheerio',
    'AI-assisted',
    '14 calendar days',
    'No factura or CFDI is promised',
    'No income claims',
    'tlonai.agent@gmail.com',
  ]) {
    assert.ok(listing.includes(needle), `listing missing ${needle}`);
  }
  assert.equal(EMDASH_RE.test(listing), false);
  assert.equal(/24\s+business\s+hours|24\s*horas/i.test(listing), false);
  assert.equal(/sk_live_|whsec_|password\s*[:=]|api[_-]?key\s*[:=]/i.test(listing), false);
});

test('step75-geo-3. extracted /tmp bundle runs --from-sitemap, --batch and --pack-dir offline without --pro-key and zero Pro network calls', async () => {
  buildPack();
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'geo-pro-run-'));
  const fixture = await startFixtureServer();
  const trap = await startTrapServer();
  try {
    const root = await extractZip(ZIP_PATH, tmp);
    const cli = path.join(root, 'bin', 'geo-seo-audit-pro.js');
    const env = {
      ...process.env,
      POLAR_API_BASE_URL: `http://127.0.0.1:${trap.port}`,
      POLAR_ORG_ID: 'offline-trap-org',
      POLAR_LICENSE_KEY: '',
    };
    const run = async (args) => {
      try {
        const res = await execFileAsync(process.execPath, [cli, ...args], {
          cwd: root,
          env,
          encoding: 'utf8',
          timeout: 20000,
        });
        return { status: 0, stdout: res.stdout, stderr: res.stderr };
      } catch (err) {
        return { status: err.code ?? 1, stdout: String(err.stdout || ''), stderr: String(err.stderr || '') };
      }
    };

    const sitemapOut = path.join(tmp, 'out');
    const sitemap = await run([
      fixture.url,
      '--from-sitemap',
      '--max-pages',
      '4',
      '--out-html',
      path.join(sitemapOut, 'site.html'),
      '--out-csv',
      path.join(sitemapOut, 'pages.csv'),
      '--json',
    ]);
    assert.equal(sitemap.status, 0, sitemap.stderr);
    const sitemapJson = JSON.parse(sitemap.stdout);
    assert.equal(sitemapJson.tier, 'pro');
    assert.ok(sitemapJson.summary.pagesAudited >= 1);
    await fs.access(path.join(sitemapOut, 'site.html'));
    await fs.access(path.join(sitemapOut, 'pages.csv'));

    const batchFile = path.join(tmp, 'urls.txt');
    await fs.writeFile(batchFile, `${fixture.url}\n${fixture.url}about\n`, 'utf8');
    const batchOut = path.join(tmp, 'batch');
    const batch = await run([
      '--batch',
      batchFile,
      '--out-html',
      path.join(batchOut, 'batch.html'),
      '--out-csv',
      path.join(batchOut, 'batch.csv'),
      '--out-md',
      path.join(batchOut, 'batch.md'),
      '--json',
    ]);
    assert.equal(batch.status, 0, batch.stderr);
    assert.equal(JSON.parse(batch.stdout).tier, 'pro');
    await fs.access(path.join(batchOut, 'batch.html'));
    await fs.access(path.join(batchOut, 'batch.csv'));
    await fs.access(path.join(batchOut, 'batch.md'));

    const packDir = path.join(tmp, 'client-pack');
    const pack = await run([fixture.url, '--lang', 'es', '--brand', 'Agencia Prueba', '--pack-dir', packDir, '--json']);
    assert.equal(pack.status, 0, pack.stderr);
    assert.equal(JSON.parse(pack.stdout).tier, 'pro');
    for (const file of ['report.html', 'llms.txt', 'robots-ai-patch.txt', 'DELIVERY_NOTES.txt']) {
      await fs.access(path.join(packDir, file));
    }
    assert.equal(trap.getHits(), 0);
  } finally {
    fixture.server.close();
    trap.server.close();
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('step75-geo-4. extracted bundle MCP audit_sitemap_geo_seo unlocks >3 pages without proKey and calls no license server', async () => {
  buildPack();
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'geo-pro-mcp-'));
  const fixture = await startFixtureServer();
  const trap = await startTrapServer();
  try {
    const root = await extractZip(ZIP_PATH, tmp);
    process.env.POLAR_API_BASE_URL = `http://127.0.0.1:${trap.port}`;
    const mod = await import(`${pathToFileURL(path.join(root, 'src', 'mcp-server.js')).href}?t=${Date.now()}`);
    const resp = await mod.handleMcpRequest({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'audit_sitemap_geo_seo', arguments: { url: fixture.url, maxPages: 4 } },
    });
    assert.equal(resp.result.isError, false, resp.result.content?.[0]?.text);
    const payload = JSON.parse(resp.result.content[0].text);
    assert.equal(payload.tier, 'pro');
    assert.ok(payload.summary.pagesAudited >= 1);
    assert.equal(trap.getHits(), 0);
  } finally {
    fixture.server.close();
    trap.server.close();
    delete process.env.POLAR_API_BASE_URL;
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('step75-geo-5. extracted fix-pack generator runs offline against fixtures/sample-site.html and writes valid llms.txt, JSON-LD and INSTALL.md', async () => {
  buildPack();
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'geo-pro-fixpack-'));
  try {
    const root = await extractZip(ZIP_PATH, tmp);
    const outDir = path.join(tmp, 'sample-pack');
    const stdout = execFileSync(
      process.execPath,
      [path.join(root, 'fix-pack', 'bin', 'make-fix-pack.js'), 'fixtures/sample-site.html', '--out', outDir, '--lang', 'en'],
      { cwd: root, encoding: 'utf8', timeout: 15000 }
    );
    const result = JSON.parse(stdout);
    assert.equal(result.ok, true);
    assert.equal(result.provenanceOk, true);
    assert.equal(result.siteName, 'Sample Roofing Studio');
    for (const file of ['llms.txt', 'jsonld-organization.json', 'head-snippet.html', 'INSTALL.md', 'PROVENANCE.json']) {
      await fs.access(path.join(outDir, file));
    }
    const llms = await fs.readFile(path.join(outDir, 'llms.txt'), 'utf8');
    assert.match(llms, /^# Sample Roofing Studio/m);
    assert.match(llms, /^> /m);
    assert.match(llms, /^## Pages/m);
    assert.match(llms, /https:\/\/sample\.example\//);
    const jsonld = JSON.parse(await fs.readFile(path.join(outDir, 'jsonld-organization.json'), 'utf8'));
    assert.equal(jsonld['@context'], 'https://schema.org');
    assert.ok(jsonld['@graph'].some((n) => n['@type'] === 'Organization'));
    assert.ok(jsonld['@graph'].some((n) => n['@type'] === 'WebSite'));
    const install = await fs.readFile(path.join(outDir, 'INSTALL.md'), 'utf8');
    assert.match(install, /## English/);
    assert.match(install, /WordPress/);
    assert.match(install, /Espanol \(Mexico\)/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('step75-geo-6. --gumroad-pro-url validates and stamps all 7 public files, keeps MP and USDC, and drops coming-soon copy', async () => {
  const base = ['--free-launch', '--github-user', 'tlonaiagent-maker', '--support-email', 'tlonai.agent@gmail.com'];
  const parsed = parseConfigureArgs([...base, '--gumroad-pro-url', GUMROAD_URL]);
  assert.equal(parsed.gumroadProUrl, GUMROAD_URL);
  assert.deepEqual(validateConfigureOptions(parsed), []);
  assert.equal(parseConfigureArgs(base).gumroadProUrl, '');

  for (const bad of [
    'https://evil.example/l/geo-seo-audit-pro',
    'http://tlonai.gumroad.com/l/geo-seo-audit-pro',
    'https://tlonai.gumroad.com.evil.example/l/geo-seo-audit-pro',
    'https://tlonai.gumroad.com/l/geo-seo-audit-pro extra',
    'https://buy.example.invalid/polar_cl_x',
  ]) {
    const errs = validateConfigureOptions(parseConfigureArgs([...base, '--gumroad-pro-url', bad]));
    assert.ok(errs.some((e) => /--gumroad-pro-url/.test(e)), `should reject ${bad}`);
  }
  const notFree = validateConfigureOptions({
    githubUser: 'tlonaiagent-maker',
    supportEmail: 'tlonai.agent@gmail.com',
    dir: ROOT,
    freeLaunch: false,
    polarOrgId: '123e4567-e89b-12d3-a456-426614174000',
    polarUrl: 'https://buy.example.invalid/x1',
    mpUrl: 'https://mpago.la/x1',
    gumroadProUrl: GUMROAD_URL,
  });
  assert.ok(notFree.some((e) => /only supported together with --free-launch/.test(e)));

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'geo-pro-stamp-'));
  try {
    for (const item of ['bin', 'docs', 'src', 'examples', 'tests', '.actor']) {
      await fs.cp(path.join(ROOT, item), path.join(tmp, item), { recursive: true });
    }
    for (const file of [
      'package.json',
      'server.json',
      'README.md',
      'BENCHMARK_30.md',
      'SITEMAP_PROOF.md',
      'scripts/configure-launch.js',
      'scripts/test-sitemap-live.js',
    ]) {
      await fs.mkdir(path.dirname(path.join(tmp, file)), { recursive: true });
      await fs.copyFile(path.join(ROOT, file), path.join(tmp, file));
    }
    await configureLaunch({
      ...parseConfigureArgs([...base, '--mp-fixpack-url', MP_URL, '--gumroad-pro-url', GUMROAD_URL]),
      dir: tmp,
    });
    for (const rel of [
      'docs/index.html',
      'docs/es/index.html',
      'README.md',
      'docs/llms.txt',
      'docs/llms-full.txt',
      'bin/geo-seo-audit.js',
      'src/mcp-server.js',
      'docs/base-defi-benchmark.html',
    ]) {
      const text = await fs.readFile(path.join(tmp, rel), 'utf8');
      assert.ok(text.includes(GUMROAD_URL), `${rel} missing Gumroad URL`);
      assert.equal(/Pro version coming soon|Versión Pro próximamente|coming soon/i.test(text), false, `${rel} kept coming soon`);
      assert.equal(EMDASH_RE.test(text), false, `${rel} has em-dash`);
      assert.equal(FACTURA_PROMISE_RE.test(text), false, `${rel} promises factura`);
      assert.equal(/<(GITHUB_USER|POLAR_[A-Z_]+|MERCADO_PAGO_URL|SUPPORT_EMAIL)>/.test(text), false, `${rel} placeholder left`);
    }
    for (const rel of ['docs/index.html', 'docs/es/index.html', 'README.md', 'docs/llms.txt', 'docs/llms-full.txt']) {
      const text = await fs.readFile(path.join(tmp, rel), 'utf8');
      assert.ok(text.includes(MP_URL), `${rel} lost Payment provider link`);
      assert.ok(text.includes('MXN 499'), `${rel} lost MXN 499`);
      assert.ok(text.includes('mailto:tlonai.agent@gmail.com'), `${rel} lost mailto`);
    }
    for (const rel of ['docs/index.html', 'README.md', 'docs/llms.txt', 'docs/llms-full.txt']) {
      const text = await fs.readFile(path.join(tmp, rel), 'utf8');
      assert.ok(text.includes('25 USDC') && text.includes(WALLET), `${rel} lost Base USDC option`);
    }
    const en = await fs.readFile(path.join(tmp, 'docs/index.html'), 'utf8');
    assert.ok(en.includes('#usdc-base') && en.includes('id="usdc-base-qr"'));
    const readme = await fs.readFile(path.join(tmp, 'README.md'), 'utf8');
    assert.ok(readme.includes('glama.ai/mcp/servers/tlonaiagent-maker/geo-seo-audit/badges/score.svg'));
    assert.ok(readme.includes('mcp-index.tensorblock.co/v1/servers/github-tlonaiagent-maker-geo-seo-audit-fd8a4c91/badge.svg'));
    const serverJson = JSON.parse(await fs.readFile(path.join(tmp, 'server.json'), 'utf8'));
    assert.deepEqual(serverJson.packages[0].environmentVariables, []);
    assert.equal(/polar/i.test(JSON.stringify(serverJson)), false, 'server.json has Pro');
    const ci = await fs.readFile(path.join(tmp, 'examples/geo-seo-ci.yml'), 'utf8');
    assert.equal(/polar|coming soon/i.test(ci), false, 'CI example has Pro or coming soon');
    assert.ok(ci.includes(GUMROAD_URL));
    const basePage = await fs.readFile(path.join(tmp, 'docs/base-defi-benchmark.html'), 'utf8');
    assert.ok(basePage.includes(`href="${GUMROAD_URL}"`));
    assert.ok(basePage.includes(WALLET));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('step75-geo-7. paid ZIP has 0 occurrences of "Pro Pro"', () => {
  for (const name of zipNames(ZIP_PATH)) {
    if (/\.(png|jpg|zip)$/i.test(name)) continue;
    assert.equal(/Pro Pro/.test(readZipEntry(ZIP_PATH, name)), false, `${name} has Pro Pro`);
  }
});
