import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'build-mcpb.js');
const TOOLS = ['audit_site_geo_seo', 'audit_sitemap_geo_seo', 'generate_llms_txt'];

function run(args) {
  return spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
}
async function tmp(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}
function pyList(zip) {
  const code = 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print("\\n".join(z.namelist()))';
  const r = spawnSync('python3', ['-I', '-c', code, zip], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.split('\n').filter(Boolean);
}
function pyExtract(zip, dest) {
  const code = 'import sys,zipfile;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])';
  const r = spawnSync('python3', ['-I', '-c', code, zip, dest], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}
async function buildInto(dir) {
  const r = run(['--out-dir', dir, '--json']);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
async function extract(dir) {
  const ex = await tmp('mcpb-ex-');
  pyExtract(path.join(dir, 'geo-seo-audit-0.4.3.mcpb'), ex);
  // make extracted entry executable-independent: run via node
  return ex;
}

test('1. refuses --out-dir inside the repo', async () => {
  const r = run(['--out-dir', path.join(ROOT, 'dist-mcpb-should-not-exist')]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Refusing --out-dir/);
  await assert.rejects(fs.access(path.join(ROOT, 'dist-mcpb-should-not-exist')));
});

test('2. builds deterministic .mcpb and server.mcpb.json', async () => {
  const a = await tmp('mcpb-a-');
  const b = await tmp('mcpb-b-');
  try {
    const ra = await buildInto(a);
    const rb = await buildInto(b);
    assert.equal(ra.fileSha256, rb.fileSha256);
    assert.match(ra.fileSha256, /^[0-9a-f]{64}$/);
    assert.deepEqual((await fs.readdir(a)).sort(), ['geo-seo-audit-0.4.3.mcpb', 'server.mcpb.json']);
  } finally {
    await fs.rm(a, { recursive: true, force: true });
    await fs.rm(b, { recursive: true, force: true });
  }
});

test('3. zip entries and manifest.json v0.3 are clean', async () => {
  const d = await tmp('mcpb-c-');
  const ex = await tmp('mcpb-cx-');
  try {
    await buildInto(d);
    const zip = path.join(d, 'geo-seo-audit-0.4.3.mcpb');
    const names = pyList(zip);
    for (const n of ['manifest.json', 'package.json', 'README.md', 'LICENSE', 'bin/geo-seo-audit.js', 'src/mcp-server.js', 'node_modules/cheerio/package.json']) {
      assert.ok(names.includes(n), `missing ${n}`);
    }
    assert.deepEqual(names, [...names].sort());
    assert.ok(!names.some((n) => n.includes('.bin/')));
    pyExtract(zip, ex);
    const raw = await fs.readFile(path.join(ex, 'manifest.json'), 'utf8');
    const m = JSON.parse(raw);
    assert.equal(m.manifest_version, '0.3');
    assert.equal(m.name, 'geo-seo-audit');
    assert.equal(m.version, '0.4.3');
    assert.ok(m.description.length <= 100);
    assert.equal(m.license, 'MIT');
    assert.equal(m.server.type, 'node');
    assert.equal(m.server.entry_point, 'bin/geo-seo-audit.js');
    assert.deepEqual(m.server.mcp_config.args, ['${__dirname}/bin/geo-seo-audit.js', '--mcp']);
    assert.deepEqual(m.tools.map((t) => t.name).sort(), TOOLS);
    for (const text of [raw, await fs.readFile(path.join(ex, 'package.json'), 'utf8'), await fs.readFile(path.join(ex, 'README.md'), 'utf8')]) {
      assert.ok(!/<GITHUB_[U]SER>|POLAR_|YOUR_|coming soon|factura/i.test(text));
      assert.ok(!/[\u2013\u2014]/.test(text));
    }
  } finally {
    await fs.rm(d, { recursive: true, force: true });
    await fs.rm(ex, { recursive: true, force: true });
  }
});

test('4. server.mcpb.json matches registry constraints', async () => {
  const d = await tmp('mcpb-d-');
  try {
    await buildInto(d);
    const s = JSON.parse(await fs.readFile(path.join(d, 'server.mcpb.json'), 'utf8'));
    const sha = crypto.createHash('sha256').update(await fs.readFile(path.join(d, 'geo-seo-audit-0.4.3.mcpb'))).digest('hex');
    assert.equal(s.$schema, 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json');
    assert.equal(s.name, 'io.github.tlonaiagent-maker/geo-seo-audit');
    assert.equal(s.version, '0.4.3');
    assert.ok(s.description.length <= 100);
    assert.equal(s.repository.source, 'github');
    const p = s.packages[0];
    assert.equal(p.registryType, 'mcpb');
    assert.ok(p.identifier.includes('mcp'));
    assert.equal(p.identifier, 'https://github.com/tlonaiagent-maker/geo-seo-audit/releases/download/v0.4.3/geo-seo-audit-0.4.3.mcpb');
    assert.equal(p.fileSha256, sha);
    assert.equal(p.transport.type, 'stdio');
    assert.ok(!/[\u2013\u2014]/.test(JSON.stringify(s)));
  } finally {
    await fs.rm(d, { recursive: true, force: true });
  }
});

test('5. extracted bundle serves MCP initialize and tools/list', async () => {
  const d = await tmp('mcpb-e-');
  let ex;
  try {
    await buildInto(d);
    ex = await extract(d);
    const child = spawn('node', [path.join(ex, 'bin', 'geo-seo-audit.js'), '--mcp'], { cwd: ex, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '';
    const waiters = new Map();
    child.stdout.on('data', (c) => {
      buf += c.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        waiters.get(msg.id)?.(msg);
      }
    });
    const rpc = (id, method, params = {}) => new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timeout ${method}`)), 15000);
      waiters.set(id, (m) => { clearTimeout(t); resolve(m); });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
    const exited = new Promise((r) => child.on('close', r));
    try {
      const init = await rpc(1, 'initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'test' }, capabilities: {} });
      assert.equal(init.jsonrpc, '2.0');
      assert.ok(init.result);
      const list = await rpc(2, 'tools/list');
      assert.deepEqual(list.result.tools.map((t) => t.name).sort(), TOOLS);
    } finally {
      child.stdin.end();
      setTimeout(() => child.kill(), 3000).unref();
    }
    await exited;
  } finally {
    await fs.rm(d, { recursive: true, force: true });
    if (ex) await fs.rm(ex, { recursive: true, force: true });
  }
});

test('6. extracted bundle CLI --help (version banner) show live links', async () => {
  const d = await tmp('mcpb-f-');
  let ex;
  try {
    await buildInto(d);
    ex = await extract(d);
    const cli = path.join(ex, 'bin', 'geo-seo-audit.js');
    const h = spawnSync('node', [cli, '--help'], { cwd: ex, encoding: 'utf8' });
    assert.equal(h.status, 0, h.stderr);
    assert.match(h.stdout, /geo-seo-audit v0\.4\.3/);
    const out = h.stdout + (await fs.readFile(path.join(ex, 'README.md'), 'utf8'));
    assert.ok(out.includes('https://tlonai.gumroad.com/l/geo-seo-audit-pro'));
    assert.ok(out.includes('0x211b94e1569c80B6ECDa09F564de9C7250725361'));
    assert.ok(!/<GITHUB_[U]SER>|<POLAR[_]|coming soon/i.test(out));
  } finally {
    await fs.rm(d, { recursive: true, force: true });
    if (ex) await fs.rm(ex, { recursive: true, force: true });
  }
});

test('7. missing --out-dir and unknown flags exit 1', () => {
  const a = run([]);
  assert.equal(a.status, 1);
  assert.match(a.stderr, /--out-dir is required/);
  const b = run(['--out-dir', os.tmpdir(), '--nope']);
  assert.equal(b.status, 1);
  assert.match(b.stderr, /Unknown argument/);
});

test('8. built 0.4.3 bundle names, manifest and server.mcpb.json versions are 0.4.3', async () => {
  const d = await tmp('mcpb-v-');
  try {
    await buildInto(d);
    assert.deepEqual((await fs.readdir(d)).sort(), ['geo-seo-audit-0.4.3.mcpb', 'server.mcpb.json']);
    const s = JSON.parse(await fs.readFile(path.join(d, 'server.mcpb.json'), 'utf8'));
    assert.equal(s.version, '0.4.3');
    assert.ok(s.packages[0].identifier.endsWith('/v0.4.3/geo-seo-audit-0.4.3.mcpb'));
  } finally {
    await fs.rm(d, { recursive: true, force: true });
  }
});

test('9. isolated bundle stdio audit_site_geo_seo returns upgradeNote with the Gumroad link and no paid-provider host', async () => {
  const http = await import('node:http');
  const site = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><html lang="en"><head><title>T</title><meta name="description" content="d"></head><body><h1>T</h1></body></html>');
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const port = site.address().port;
  const d = await tmp('mcpb-g-');
  let ex;
  try {
    await buildInto(d);
    ex = await extract(d);
    const child = spawn('node', [path.join(ex, 'bin', 'geo-seo-audit.js'), '--mcp'], { cwd: ex, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '';
    const waiters = new Map();
    child.stdout.on('data', (c) => {
      buf += c.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) {
          const msg = JSON.parse(line);
          waiters.get(msg.id)?.(msg);
        }
      }
    });
    const rpc = (id, method, params = {}) => new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timeout ${method}`)), 20000);
      waiters.set(id, (m) => { clearTimeout(t); resolve(m); });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
    const exited = new Promise((r) => child.on('close', r));
    try {
      await rpc(1, 'initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'test' }, capabilities: {} });
      const call = await rpc(2, 'tools/call', { name: 'audit_site_geo_seo', arguments: { url: `http://127.0.0.1:${port}/` } });
      const text = call.result.content[0].text;
      const body = JSON.parse(text);
      assert.ok(body.upgradeNote.includes('https://tlonai.gumroad.com/l/geo-seo-audit-pro'), body.upgradeNote);
      assert.ok(!new RegExp(['polar', 'sh'].join('\\.'), 'i').test(text));
      assert.ok(body.upgradeNote.includes('USDC on Base'));
    } finally {
      child.stdin.end();
      setTimeout(() => child.kill(), 3000).unref();
    }
    await exited;
  } finally {
    site.close();
    await fs.rm(d, { recursive: true, force: true });
    if (ex) await fs.rm(ex, { recursive: true, force: true });
  }
});
