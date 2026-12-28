// Apify Actor entrypoint for geo-seo-audit v0.4.2.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditBatch } from './auditor.js';
import { generateLlmsTxt, generateRobotsAiPatch } from './generators.js';

const __filename = fileURLToPath(import.meta.url);

export function toGeoDatasetRecord(audit, includeGeneratedLlmsTxt = true, lang = 'en') {
  const source = audit && typeof audit === 'object' ? audit : {};
  const record = {
    domain: source.domain ?? null,
    finalUrl: source.finalUrl ?? null,
    httpStatus: Number(source.httpStatus) || 0,
    overallScore: Number(source.overallScore) || 0,
    geoScore: Number(source.geoScore) || 0,
    seoScore: Number(source.seoScore) || 0,
    hasLlmsTxt: Boolean(source.llmsTxt?.present),
    llmsTxtCompliant: Boolean(source.llmsTxt?.specCompliant),
    hasLlmsFullTxt: Boolean(source.llmsFullTxt?.present),
    hasRobotsTxt: Boolean(source.robots?.reachable),
    aiBotsAllowedCount: source.robots?.aiBotsAllowedCount ?? 0,
    hasSitemapXml: Boolean(source.sitemap?.validXml),
    sitemapUrlCountSampled: source.sitemap?.urlCountSampled ?? 0,
    jsonLdTypes: source.html?.jsonLd?.types ?? [],
    title: source.html?.title ?? '',
    metaDescription: source.html?.metaDescription ?? '',
    canonical: source.html?.canonical ?? '',
    lang: source.html?.lang ?? '',
    h1Count: source.html?.h1Count ?? 0,
    latencyMs: Number(source.latencyMs) || 0,
    llmsTxt: {
      present: Boolean(source.llmsTxt?.present),
      specCompliant: Boolean(source.llmsTxt?.specCompliant),
      hasH1: Boolean(source.llmsTxt?.hasH1),
      hasBlockquote: Boolean(source.llmsTxt?.hasBlockquote),
      hasH2Sections: Boolean(source.llmsTxt?.hasH2Sections),
      markdownLinkCount: Number(source.llmsTxt?.markdownLinkCount) || 0,
      title: source.llmsTxt?.title ?? null,
    },
    sitemap: {
      reachable: Boolean(source.sitemap?.reachable),
      validXml: Boolean(source.sitemap?.validXml),
      isSitemapIndex: Boolean(source.sitemap?.isSitemapIndex),
      urlCountSampled: Number(source.sitemap?.urlCountSampled) || 0,
    },
    issues: (source.issues || []).map((issue) => ({
      severity: issue?.severity ?? null,
      category: issue?.category ?? null,
      code: issue?.code ?? null,
      message: lang === 'es' ? issue?.messageEs : issue?.message,
    })),
    recommendations: (source.recommendations || []).map((rec) => (lang === 'es' ? rec?.es : rec?.en)),
    error: source.error ?? null,
  };

  if (includeGeneratedLlmsTxt && !source.error && source.html) {
    record.generatedLlmsTxt = generateLlmsTxt(source);
    record.generatedRobotsPatch = generateRobotsAiPatch(source);
  }

  return record;
}

export function normalizeGeoInput(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const urls = Array.isArray(input.urls)
    ? input.urls.map((u) => String(u || '').trim()).filter(Boolean).slice(0, 250)
    : [];
  const concurrencyRaw = Number(input.concurrency);
  const timeoutRaw = Number(input.timeoutSecs);
  return {
    urls,
    includeGeneratedLlmsTxt: input.includeGeneratedLlmsTxt !== false,
    lang: input.lang === 'es' ? 'es' : 'en',
    concurrency: Number.isFinite(concurrencyRaw) ? Math.max(1, Math.min(5, Math.round(concurrencyRaw))) : 4,
    timeoutSecs: Number.isFinite(timeoutRaw) ? Math.max(3, Math.min(30, Math.round(timeoutRaw))) : 12,
  };
}

export async function runGeoApifyActor({
  actor = null,
  auditFn = auditBatch,
  input = null,
  logger = console.log,
} = {}) {
  let resolvedActor = actor;
  if (!resolvedActor) {
    try {
      const mod = await import('apify');
      resolvedActor = mod.Actor;
    } catch {
      resolvedActor = null;
    }
  }
  const invokeAudit = typeof auditFn === 'function' ? auditFn : auditBatch;

  if (resolvedActor) {
    const hasInit = typeof resolvedActor.init === 'function';
    const hasExit = typeof resolvedActor.exit === 'function';
    if (hasInit) await resolvedActor.init();
    try {
      const rawInput =
        input && typeof input === 'object'
          ? input
          : typeof resolvedActor.getInput === 'function'
            ? await resolvedActor.getInput()
            : {};
      const normalized = normalizeGeoInput(rawInput);
      const results = await invokeAudit(normalized.urls, {
        concurrency: normalized.concurrency,
        timeoutMs: normalized.timeoutSecs * 1000,
      });
      const records = (Array.isArray(results) ? results : []).map((audit) =>
        toGeoDatasetRecord(audit, normalized.includeGeneratedLlmsTxt, normalized.lang)
      );
      for (const record of records) {
        if (typeof resolvedActor.pushData === 'function') {
          await resolvedActor.pushData(record);
        }
      }
      return records;
    } finally {
      if (hasExit) await resolvedActor.exit();
    }
  }

  // Standalone fallback when the apify SDK is not installed locally.
  const fallbackInput =
    input && typeof input === 'object' ? input : JSON.parse(process.env.APIFY_TEST_INPUT_JSON || '{"urls":[]}');
  const normalized = normalizeGeoInput(fallbackInput);
  const results = await invokeAudit(normalized.urls, {
    concurrency: normalized.concurrency,
    timeoutMs: normalized.timeoutSecs * 1000,
  });
  const records = (Array.isArray(results) ? results : []).map((audit) =>
    toGeoDatasetRecord(audit, normalized.includeGeneratedLlmsTxt, normalized.lang)
  );
  logger(JSON.stringify(records, null, 2));
  return records;
}

export const runApifyActor = runGeoApifyActor;

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isDirect) {
  runGeoApifyActor().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
