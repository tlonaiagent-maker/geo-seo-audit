import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { configureLaunch, TARGET_FILES } from '../scripts/configure-launch.js';
import { parseLiveProofArgs } from '../scripts/test-sitemap-live.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ES_PAGE = path.join(ROOT, 'docs', 'es', 'index.html');
const EN_PAGE = path.join(ROOT, 'docs', 'index.html');

async function sha256(filePath) {
  const buf = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

test('es-1: docs/es/index.html has es-MX lang, canonical, bidirectional hreflang, MXN 0 JSON-LD, zero CDNs, zero em-dashes, and verified MX proof', async () => {
  const html = await fs.readFile(ES_PAGE, 'utf8');
  const enHtml = await fs.readFile(EN_PAGE, 'utf8');

  assert.ok(html.includes('<html lang="es-MX">'), 'Spanish landing page must use lang="es-MX"');
  assert.match(html, /<link\s+rel="canonical"\s+href="https:\/\/<GITHUB_USER>\.github\.io\/geo-seo-audit\/es\/"/);

  for (const [lang, href] of [
    ['es-MX', 'https://<GITHUB_USER>.github.io/geo-seo-audit/es/'],
    ['en', 'https://<GITHUB_USER>.github.io/geo-seo-audit/'],
    ['x-default', 'https://<GITHUB_USER>.github.io/geo-seo-audit/'],
  ]) {
    const esLink = new RegExp(`<link\\s+rel="alternate"\\s+hreflang="${lang}"\\s+href="${href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`);
    assert.match(html, esLink, `ES page missing hreflang=${lang}`);
    assert.match(enHtml, esLink, `EN page missing hreflang=${lang}`);
  }
  assert.ok(html.includes('property="og:locale" content="es_MX"'), 'Missing og:locale es_MX');
  assert.match(html, /property="og:image"\s+content="https:\/\/<GITHUB_USER>\.github\.io\/geo-seo-audit\/og-card\.png"/);
  assert.match(html, /name="twitter:card"\s+content="summary_large_image"/);
  assert.ok(html.includes('ES (México)') && html.includes('English'), 'Missing visible language switcher');
  assert.ok(html.includes('href="../" hreflang="en"'), 'ES page missing link back to English root');
  assert.ok(enHtml.includes('href="./es/" hreflang="es-MX"'), 'EN page missing link to ./es/');

  const title = (html.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
  const desc = (html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
  assert.ok(title.length >= 10 && title.length <= 65, `Title length out of range: ${title.length}`);
  assert.ok(desc.length >= 50 && desc.length <= 165, `Meta description length out of range: ${desc.length}`);
  assert.equal((html.match(/<h1\b/g) || []).length, 1, 'ES page must have exactly one h1');

  assert.equal(html.includes('\u2014'), false, 'ES page must not contain a literal em-dash');
  assert.equal(/EMDASH_HTML|EMDASH_DEC|EMDASH_HEX/i.test(html), false, 'ES page must not contain em-dash entities');
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc\s*=\s*["']https?:\/\//i);
  assert.doesNotMatch(html, /<link\b[^>]*\brel\s*=\s*["'][^"']*stylesheet/i);
  assert.doesNotMatch(html, /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|googletagmanager\.com|google-analytics\.com/i);

  const ldBlocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  assert.equal(ldBlocks.length, 2, 'Expected SoftwareApplication + FAQPage JSON-LD blocks');
  const app = ldBlocks.find((b) => b['@type'] === 'SoftwareApplication');
  const faq = ldBlocks.find((b) => b['@type'] === 'FAQPage');
  assert.ok(app, 'Missing SoftwareApplication JSON-LD');
  assert.ok(faq, 'Missing FAQPage JSON-LD');
  const mxnOffer = app.offers.find((o) => o.priceCurrency === 'MXN' && o.price === '299');
  assert.ok(mxnOffer, 'Missing MXN 0 Offer');
  assert.equal(mxnOffer.url, '<MERCADO_PAGO_URL>');
  assert.ok(faq.mainEntity.length >= 4, 'Spanish FAQPage should include at least 4 Q&A entries');
  assert.ok(faq.mainEntity.some((q) => /Payment provider/.test(q.name) || /Payment provider/.test(q.acceptedAnswer.text)));
  assert.ok(faq.mainEntity.some((q) => /CFDI/.test(q.name) && /RFC personal mexicano/.test(q.acceptedAnswer.text)));
  assert.ok(faq.mainEntity.some((q) => q.acceptedAnswer.text.includes('<SUPPORT_EMAIL>')));

  for (const proof of [
    '28 / 30',
    '952 ms',
    '13 / 15',
    'cliento.mx',
    '74/100',
    'JSON-LD faltante',
    '22 objetivos',
    '14 con defectos corregibles',
    'carnesgusi.com',
    '44/100',
    'makora.mx',
    '52/100',
    'MXN 0',
    'Payment provider',
  ]) {
    assert.ok(html.includes(proof), `ES page missing verified proof data: ${proof}`);
  }
  for (const rel of ['href="../samples/report-es.html"', 'href="../samples/sitemap-audit-en.html"', 'href="../benchmark-2026.html"', 'href="../"']) {
    assert.ok(html.includes(rel), `ES page missing relative link: ${rel}`);
  }
  for (const target of ['../samples/report-es.html', '../samples/sitemap-audit-en.html', '../benchmark-2026.html', '../']) {
    await fs.access(path.resolve(path.dirname(ES_PAGE), target));
  }
});

test('es-2: sitemap.xml and llms.txt list /es/ and configure-launch includes docs/es/index.html in target files', async () => {
  const sitemap = await fs.readFile(path.join(ROOT, 'docs', 'sitemap.xml'), 'utf8');
  const llms = await fs.readFile(path.join(ROOT, 'docs', 'llms.txt'), 'utf8');
  assert.ok(sitemap.includes('https://<GITHUB_USER>.github.io/geo-seo-audit/es/'));
  assert.ok(llms.includes('https://<GITHUB_USER>.github.io/geo-seo-audit/es/'));
  assert.ok(TARGET_FILES.includes('docs/es/index.html'));

  const plan = await configureLaunch({
    githubUser: 'demo-agency',
    polarOrgId: '123e4567-e89b-42d3-a456-426614174000',
    polarUrl: 'https://buy.example.invalid/polar_cl_test123',
    mpUrl: 'https://mpago.la/2AbCdEf',
    supportEmail: 'hello@demo-agency.mx',
    dir: ROOT,
    dryRun: true,
  });
  const esFile = plan.files.find((f) => f.file === 'docs/es/index.html');
  assert.ok(esFile, 'configure-launch plan must include docs/es/index.html');
  assert.equal(esFile.changed, true);
  assert.ok(esFile.replacements > 0);
});

test('es-3: test-sitemap-live.js no-ops under NODE_TEST_CONTEXT with zero writes and requires --write-proof for tracked proof files', async () => {
  const scriptPath = path.join(ROOT, 'scripts', 'test-sitemap-live.js');
  const tracked = [
    path.join(ROOT, 'SITEMAP_PROOF.md'),
    path.join(ROOT, 'docs', 'samples', 'sitemap-audit-en.html'),
    path.join(ROOT, 'raw', 'sitemap_proof.json'),
  ];
  const before = await Promise.all(tracked.map((p) => sha256(p)));
  const started = Date.now();
  const res = await execFileAsync(process.execPath, [scriptPath], {
    timeout: 5000,
    env: { ...process.env, NODE_TEST_CONTEXT: 'child-v8' },
  });
  assert.equal(res.stdout.trim(), '', 'Guard mode must print nothing');
  assert.equal(res.stderr.trim(), '', 'Guard mode must not write stderr');
  assert.ok(Date.now() - started < 5000, 'Guard mode must exit promptly without network calls');
  const after = await Promise.all(tracked.map((p) => sha256(p)));
  assert.deepEqual(after, before, 'Guard mode must not mutate tracked proof files');

  assert.deepEqual(parseLiveProofArgs([]), { writeProof: false, help: false });
  assert.deepEqual(parseLiveProofArgs(['--write-proof']), { writeProof: true, help: false });
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_TEST_CONTEXT;
  const help = await execFileAsync(process.execPath, [scriptPath, '--help'], { timeout: 5000, env: cleanEnv });
  assert.match(help.stdout, /--write-proof/);
});

test('es-4: #enviar-urls Payment provider MX intake helper is browser-only, zero-CDN, XSS-safe, and wired to mailto plus fallbackCopy', async () => {
  const html = await fs.readFile(ES_PAGE, 'utf8');
  const sectionMatch = html.match(/<section\s+id="enviar-urls"[\s\S]*?<\/section>/);
  assert.ok(sectionMatch, 'Missing <section id="enviar-urls"> on Spanish landing page');
  const section = sectionMatch[0];

  for (const id of [
    'mp-order-form',
    'mp-site-url',
    'mp-brand',
    'mp-receipt',
    'mp-order-preview',
    'mp-order-mailto',
    'mp-order-copy',
  ]) {
    assert.ok(section.includes(`id="${id}"`), `Missing #enviar-urls control id=${id}`);
  }
  assert.match(section, /<input[^>]*id="mp-site-url"[^>]*type="url"/);
  assert.match(section, /<a[^>]*id="mp-order-mailto"[^>]*href="mailto:<SUPPORT_EMAIL>"/);
  assert.match(section, /<button[^>]*id="mp-order-copy"[^>]*type="button"[^>]*>Copiar datos del pedido<\/button>/);
  assert.ok(section.includes('Abrir correo con mi pedido'));
  assert.ok(section.includes('Payment provider'));
  assert.equal(/<form[^>]*\baction\s*=/i.test(section), false, 'Form must not post to a network action');

  const scriptStart = html.indexOf('function fallbackCopy');
  assert.ok(scriptStart > 0, 'Missing resilient fallbackCopy helper');
  const intakeScript = html.slice(html.indexOf('id="mp-order-form"'), html.length);
  assert.ok(intakeScript.includes('textContent'), 'Intake preview must use textContent');
  assert.ok(intakeScript.includes('encodeURIComponent'), 'Intake mailto must use encodeURIComponent');
  assert.ok(intakeScript.includes('fallbackCopy'), 'Copy button must use fallbackCopy');
  assert.ok(intakeScript.includes("'Pedido: Auditoría GEO+SEO (MXN 0)'"));
  for (const forbidden of [/\bfetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /localStorage/, /sessionStorage/, /document\.cookie/, /indexedDB/, /innerHTML/]) {
    assert.equal(forbidden.test(section), false, `Intake section must not use ${forbidden}`);
  }
  assert.equal(section.includes('\u2014'), false);
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc\s*=\s*["']https?:\/\//i);
  assert.doesNotMatch(html, /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i);
});
