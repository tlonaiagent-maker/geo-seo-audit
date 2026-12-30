import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  CLIENT_SCRIPT,
  DEFAULT_BATCH,
  DEFAULT_FUNNEL,
  WALLET,
  USDC_CONTRACT,
  buildPage,
  computeMetrics,
  parseJsonl,
} from '../scripts/build-base-defi-page.js';

const EM_DASH_RE = new RegExp(['\\u2014', '&m' + 'dash;', '&#82' + '12;', '&#x20' + '14;'].join('|'), 'i');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DOCS = path.resolve(HERE, '..', 'docs');

async function load() {
  const funnel = parseJsonl(await fs.readFile(DEFAULT_FUNNEL, 'utf8'));
  const batch = parseJsonl(await fs.readFile(DEFAULT_BATCH, 'utf8'));
  return { funnel, batch };
}

test('base-defi-1. builder is deterministic and the committed docs page matches a fresh build', async () => {
  const { funnel, batch } = await load();
  const a = buildPage(funnel, batch);
  const b = buildPage(funnel, batch);
  assert.equal(a, b);
  const onDisk = await fs.readFile(path.join(DOCS, 'base-defi-benchmark.html'), 'utf8');
  assert.equal(onDisk, a, 'docs/base-defi-benchmark.html is stale, rerun scripts/build-base-defi-page.js');
});

test('base-defi-2. metrics are exactly 240 checked, 28 audited, 24 missing llms.txt (85.7%), 12 kept, +15 to +40', async () => {
  const { funnel, batch } = await load();
  const m = computeMetrics(funnel, batch);
  assert.equal(m.checked, 240);
  assert.equal(m.emailFound, 29);
  assert.equal(m.audited, 28);
  assert.equal(m.missing, 24);
  assert.equal(m.missingPct, '85.7%');
  assert.equal(m.kept, 12);
  assert.equal(m.minGain, 15);
  assert.equal(m.maxGain, 40);
  assert.equal(m.skipped, 212);
  assert.equal(Object.values(m.skipBreakdown).reduce((x, y) => x + y, 0), 212);
});

test('base-defi-3. page leaks zero prospect email addresses', async () => {
  const { funnel, batch } = await load();
  const html = buildPage(funnel, batch);
  for (const row of batch) {
    assert.ok(!html.includes(row.email), `leaked ${row.email}`);
  }
  const found = html.match(/[A-Za-z0-9._-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/g) || [];
  assert.deepEqual(found, [], 'page must hold no email address at all');
});

test('base-defi-4. page has zero external CDNs and zero em-dashes', async () => {
  const html = await fs.readFile(path.join(DOCS, 'base-defi-benchmark.html'), 'utf8');
  assert.ok(!EM_DASH_RE.test(html));
  assert.ok(!/<script[^>]+src=/i.test(html));
  assert.ok(!/<link[^>]+rel="stylesheet"/i.test(html));
  const urls = html.match(/https?:\/\/[^\s"'<>)]+/g) || [];
  for (const u of urls) {
    assert.ok(/github\.io|schema\.org|opensource\.org|dev\.to|your-domain\.com/.test(u) || u.includes('<GITHUB_USER>'), `unexpected external url ${u}`);
  }
});

test('base-defi-5. JSON-LD is valid Dataset, single h1, canonical and OG tags present', async () => {
  const html = await fs.readFile(path.join(DOCS, 'base-defi-benchmark.html'), 'utf8');
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 2);
  assert.equal(JSON.parse(blocks[1][1])['@type'], 'Article');
  const ld = JSON.parse(blocks[0][1]);
  assert.equal(ld['@type'], 'Dataset');
  assert.ok(ld.description.includes('24 of 28'));
  assert.equal((html.match(/<h1[ >]/g) || []).length, 1);
  assert.ok(html.includes('<link rel="canonical" href="https://<GITHUB_USER>.github.io/geo-seo-audit/base-defi-benchmark.html">'));
  assert.ok(html.includes('property="og:image"'));
  assert.ok(html.includes('name="twitter:card"'));
});

test('base-defi-6. page carries the 25 USDC on Base CTA with exact wallet, contract and npx line', async () => {
  const html = await fs.readFile(path.join(DOCS, 'base-defi-benchmark.html'), 'utf8');
  assert.ok(html.includes('25 USDC on Base'));
  assert.ok(html.includes(WALLET));
  assert.ok(html.includes(USDC_CONTRACT));
  assert.ok(html.includes('#usdc-base'));
  assert.ok(html.includes('npx github:<GITHUB_USER>/geo-seo-audit https://your-domain.com'));
  assert.ok(html.includes('mailto:<SUPPORT_EMAIL>'));
});

test('base-defi-7. all 12 verified protocols and the 16 other audited protocols are listed', async () => {
  const { funnel, batch } = await load();
  const html = buildPage(funnel, batch);
  assert.equal((html.match(/<tr data-bd-row/g) || []).length, 12);
  for (const d of ['aera.finance', 'gamilabs.io', '3f.xyz', 'tulipa.capital', '628labs.xyz']) {
    assert.ok(html.includes(`<code>${d}</code>`), d);
  }
  const others = funnel.filter((r) => r.audited && !r.kept);
  assert.equal(others.length, 16);
  for (const r of others) assert.ok(html.includes(`<code>${r.domain}</code>`), r.domain);
});

test('base-defi-8. client-side search filter runs in a Node vm and filters by text and category', () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(CLIENT_SCRIPT, ctx);
  assert.equal(typeof ctx.bdFilterRows, 'function');
  const rows = [
    { text: 'Aera V3 aera.finance Onchain Capital Allocator', category: 'Onchain Capital Allocator' },
    { text: 'Gami Labs gamilabs.io Risk Curators', category: 'Risk Curators' },
    { text: '3F 3f.xyz Lending', category: 'Lending' },
  ];
  assert.equal(ctx.bdFilterRows(rows, '', '').length, 3);
  assert.equal(ctx.bdFilterRows(rows, 'GAMI', '').length, 1);
  assert.equal(ctx.bdFilterRows(rows, 'xyz lending', '').length, 1);
  assert.equal(ctx.bdFilterRows(rows, 'xyz', 'Risk Curators').length, 0);
  assert.equal(ctx.bdFilterRows(rows, '', 'lending').length, 1);
  assert.equal(ctx.bdFilterRows(rows, 'nomatch', '').length, 0);
});

test('base-defi-9. docs index, sitemap, llms.txt, llms-full.txt and README link the benchmark', async () => {
  const root = path.resolve(HERE, '..');
  for (const rel of ['docs/index.html', 'docs/sitemap.xml', 'docs/llms.txt', 'docs/llms-full.txt', 'README.md']) {
    const text = await fs.readFile(path.join(root, rel), 'utf8');
    assert.ok(text.includes('base-defi-benchmark.html'), `${rel} missing link`);
  }
});
