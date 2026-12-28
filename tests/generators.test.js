import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AI_BOTS, parseLlmsTxt } from '../src/auditor.js';
import {
  BATCH_CSV_HEADERS,
  generateBatchCsv,
  generateBatchHtmlReport,
  generateBatchMarkdownReport,
  generateClientDeliveryReadme,
  generateHtmlReport,
  generateLlmsTxt,
  generateMarkdownReport,
  generateRobotsAiPatch,
} from '../src/generators.js';

const SAMPLE_AUDIT = {
  url: 'https://demo.mx/',
  finalUrl: 'https://demo.mx/',
  domain: 'demo.mx',
  auditedAt: '2026-12-26T09:00:00.000Z',
  httpStatus: 200,
  blocked: false,
  latencyMs: 420,
  geoScore: 65,
  seoScore: 80,
  overallScore: 73,
  html: {
    title: 'Demo MX <Agency>',
    titleLength: 16,
    metaDescription: 'Consultoria digital para PyMEs en Mexico enfocada en SEO tecnico y visibilidad en IA.',
    metaDescriptionLength: 85,
    canonical: 'https://demo.mx/',
    lang: 'es-MX',
    h1Count: 1,
    h1Texts: ['Posicionamiento para IA en Mexico'],
    openGraph: { title: 'Demo MX', description: 'SEO y GEO', image: 'https://demo.mx/og.png' },
    twitterCard: { card: 'summary_large_image' },
    jsonLd: { count: 1, validCount: 1, invalidCount: 0, types: ['Organization'], errors: [] },
    internalLinks: [
      { url: 'https://demo.mx/servicios', text: 'Servicios', path: '/servicios' },
      { url: 'https://demo.mx/precios', text: 'Precios', path: '/precios' },
    ],
  },
  robots: {
    url: 'https://demo.mx/robots.txt',
    reachable: true,
    aiBotsAllowedCount: 5,
    aiBots: Object.fromEntries(
      AI_BOTS.map((b) => [b, { allowed: b !== 'CCBot', matchedAgent: b === 'CCBot' ? 'CCBot' : '*' }])
    ),
  },
  sitemap: {
    url: 'https://demo.mx/sitemap.xml',
    reachable: true,
    validXml: true,
    urlCountSampled: 42,
  },
  llmsTxt: { present: false, specCompliant: false },
  llmsFullTxt: { present: false },
  issues: [
    {
      severity: 'high',
      category: 'geo',
      code: 'MISSING_LLMS_TXT',
      message: 'No /llms.txt file found at site root.',
      messageEs: 'No se encontro el archivo /llms.txt en la raiz del sitio.',
    },
  ],
  recommendations: [
    {
      priority: 'high',
      category: 'geo',
      en: 'Publish /llms.txt at the domain root.',
      es: 'Publica /llms.txt en la raiz del dominio.',
    },
  ],
  error: null,
};

test('generateLlmsTxt conforms to llmstxt.org Markdown spec', () => {
  const md = generateLlmsTxt(SAMPLE_AUDIT);
  assert.match(md, /^# Demo MX/m);
  assert.match(md, /^> Consultoria digital/m);
  assert.match(md, /^## Core Pages/m);
  assert.match(md, /\[Servicios\]\(https:\/\/demo\.mx\/servicios\)/);

  const parsed = parseLlmsTxt(md, 'text/markdown');
  assert.equal(parsed.present, true);
  assert.equal(parsed.specCompliant, true);
  assert.ok(parsed.markdownLinkCount >= 3);
});

test('generateRobotsAiPatch includes all 6 AI bots and Sitemap', () => {
  const patch = generateRobotsAiPatch(SAMPLE_AUDIT);
  for (const bot of AI_BOTS) {
    assert.ok(patch.includes(`User-agent: ${bot}`), `Missing ${bot}`);
  }
  assert.ok(patch.includes('Sitemap: https://demo.mx/sitemap.xml'));
});

test('generateHtmlReport produces valid escaped EN and ES standalone HTML', () => {
  const enHtml = generateHtmlReport(SAMPLE_AUDIT, { lang: 'en', brandName: 'Aitlon Studio' });
  assert.ok(enHtml.includes('<html lang="en">'));
  assert.ok(enHtml.includes('AI Search (GEO) &amp; Technical SEO Audit Report'));
  assert.ok(enHtml.includes('Demo MX &lt;Agency&gt;')); // XSS-escaped
  assert.ok(!enHtml.includes('<Agency>'));

  const esHtml = generateHtmlReport(SAMPLE_AUDIT, { lang: 'es', brandName: 'Aitlon Studio MX' });
  assert.ok(esHtml.includes('<html lang="es">'));
  assert.ok(esHtml.includes('Auditoria de Busqueda IA (GEO) y SEO Tecnico'));
  assert.ok(esHtml.includes('No se encontro el archivo /llms.txt'));
  assert.ok(esHtml.includes('Bloqueado'));
});

test('generateMarkdownReport supports EN and ES', () => {
  const enMd = generateMarkdownReport(SAMPLE_AUDIT, { lang: 'en' });
  assert.ok(enMd.includes('# AI Search (GEO) & Technical SEO Audit Report: demo.mx'));

  const esMd = generateMarkdownReport(SAMPLE_AUDIT, { lang: 'es' });
  assert.ok(esMd.includes('# Auditoria de Busqueda IA (GEO) y SEO Tecnico: demo.mx'));
});

test('package.json and Apify .actor JSON schemas are valid JSON', async () => {
  const root = path.resolve(new URL('..', import.meta.url).pathname);
  const files = [
    'package.json',
    '.actor/actor.json',
    '.actor/input_schema.json',
    '.actor/dataset_schema.json',
  ];
  for (const rel of files) {
    const raw = await fs.readFile(path.join(root, rel), 'utf8');
    const parsed = JSON.parse(raw);
    assert.equal(typeof parsed, 'object', `${rel} should parse to object`);
    assert.ok(parsed !== null);
  }
});

const SAMPLE_FAILED_AUDIT = {
  url: 'https://timeout.mx/',
  finalUrl: 'https://timeout.mx/',
  domain: 'timeout.mx',
  auditedAt: '2026-12-26T09:05:00.000Z',
  httpStatus: 503,
  blocked: true,
  latencyMs: 12000,
  geoScore: 0,
  seoScore: 0,
  overallScore: 0,
  html: null,
  robots: null,
  sitemap: null,
  llmsTxt: null,
  llmsFullTxt: null,
  issues: [],
  recommendations: [],
  error: 'Blocked, "quoted"\nline2',
};

const SAMPLE_UTF8_AUDIT = {
  ...SAMPLE_AUDIT,
  domain: 'agencia-mexico.mx',
  finalUrl: 'https://agencia-mexico.mx/',
  overallScore: 92,
  geoScore: 90,
  seoScore: 94,
  llmsTxt: { present: true, specCompliant: true },
  robots: {
    ...SAMPLE_AUDIT.robots,
    aiBotsAllowedCount: 6,
  },
  issues: [
    {
      severity: 'medium',
      category: 'seo',
      code: 'TITLE_COMMA',
      message: 'Title "Diseño, SEO & IA" needs review',
      messageEs: 'El título "Diseño, SEO & IA" requiere revisión',
    },
  ],
};

test('generateBatchCsv enforces RFC-4180 escaping, optional UTF-8 BOM, and mixed error rows', () => {
  const csv = generateBatchCsv([SAMPLE_UTF8_AUDIT, SAMPLE_AUDIT, SAMPLE_FAILED_AUDIT], { lang: 'es' });
  assert.ok(!csv.startsWith('\uFEFF'));
  const lines = csv.split('\r\n');
  assert.equal(lines[0], BATCH_CSV_HEADERS.join(','));
  assert.ok(csv.includes('"El título ""Diseño, SEO & IA"" requiere revisión"'));
  assert.ok(csv.includes('"Blocked, ""quoted""\nline2"'));
  assert.ok(csv.includes('timeout.mx,https://timeout.mx/,503,0,0,0,false,false,false,0,false,0,12000,'));

  const bomCsv = generateBatchCsv([SAMPLE_AUDIT], { bom: true });
  assert.ok(bomCsv.startsWith('\uFEFFdomain,finalUrl,'));
});

test('generateBatchHtmlReport renders EN and ES zero-CDN dashboards with mixed success and error rows', () => {
  const results = [SAMPLE_AUDIT, SAMPLE_UTF8_AUDIT, SAMPLE_FAILED_AUDIT];
  const enHtml = generateBatchHtmlReport(results, { lang: 'en', brandName: 'Aitlon <Agency>' });
  assert.ok(enHtml.includes('<html lang="en">'));
  assert.ok(enHtml.includes('Aitlon &lt;Agency&gt;'));
  assert.ok(enHtml.includes('66.7%'));
  assert.ok(enHtml.includes('50%'));
  assert.ok(enHtml.includes('1 site(s) block &gt;= 1 AI bot'));
  assert.ok(enHtml.includes('agencia-mexico.mx'));
  assert.ok(enHtml.includes('timeout.mx'));
  assert.doesNotMatch(enHtml, /<script\b[^>]+src=["']https?:\/\//i);
  assert.doesNotMatch(enHtml, /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com/i);

  // Ranked order puts agencia-mexico.mx (92) ahead of demo.mx (73)
  assert.ok(enHtml.indexOf('agencia-mexico.mx') < enHtml.indexOf('demo.mx'));

  const esHtml = generateBatchHtmlReport(results, { lang: 'es', brandName: 'Agencia MX' });
  assert.ok(esHtml.includes('<html lang="es">'));
  assert.ok(esHtml.includes('Panel Ejecutivo de Auditoria por Lotes GEO y SEO Tecnico'));
  assert.ok(esHtml.includes('Adopcion llms.txt'));
  assert.ok(esHtml.includes('diseño'.toLowerCase()) || esHtml.includes('Diseño'));
});

test('generateBatchMarkdownReport builds ranked EN and ES Markdown tables and handles errors', () => {
  const results = [SAMPLE_AUDIT, SAMPLE_UTF8_AUDIT, SAMPLE_FAILED_AUDIT];
  const enMd = generateBatchMarkdownReport(results, { lang: 'en', brandName: 'Team agy' });
  assert.ok(enMd.includes('# Batch AI Search (GEO) & Technical SEO Benchmark Dashboard'));
  assert.ok(enMd.includes('| 1 | `agencia-mexico.mx` | 200 | 92 | 90 | 94 |'));
  assert.ok(enMd.includes('| 3 | `timeout.mx` | 503 | - | - | - |'));

  const esMd = generateBatchMarkdownReport(results, { lang: 'es', brandName: 'Equipo MX' });
  assert.ok(esMd.includes('# Panel Ejecutivo de Auditoria por Lotes GEO y SEO Tecnico'));
  assert.ok(esMd.includes('Cumple Spec'));
});

test('generateClientDeliveryReadme outputs concise EN and ES instructions for client delivery pack', () => {
  const enNotes = generateClientDeliveryReadme(SAMPLE_AUDIT, { lang: 'en', brandName: 'Aitlon Studio' });
  assert.ok(enNotes.includes('demo.mx'));
  assert.ok(enNotes.includes('report.html'));
  assert.ok(enNotes.includes('llms.txt'));
  assert.ok(enNotes.includes('robots-ai-patch.txt'));
  assert.ok(enNotes.includes('Overall 73/100'));

  const esNotes = generateClientDeliveryReadme(SAMPLE_AUDIT, { lang: 'es', brandName: 'Aitlon MX' });
  assert.ok(esNotes.includes('ENTREGA DE AUDITORIA GEO Y SEO TECNICO - demo.mx'));
  assert.ok(esNotes.includes('report.html'));
  assert.ok(esNotes.includes('llms.txt'));
  assert.ok(esNotes.includes('robots-ai-patch.txt'));
  assert.ok(esNotes.includes('No se encontro el archivo /llms.txt'));
});
