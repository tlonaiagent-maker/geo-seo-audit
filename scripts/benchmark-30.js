import fs from 'node:fs/promises';
import path from 'node:path';
import { AI_BOTS, auditBatch } from '../src/auditor.js';
import {
  generateBatchCsv,
  generateBatchHtmlReport,
  generateBatchMarkdownReport,
} from '../src/generators.js';

export const BENCHMARK_30_SITES = [
  // 15 Mexican public sites (fintech/SaaS, e-commerce/retail, digital agencies, public institutions)
  { url: 'https://bitso.com', cohort: 'mexico', category: 'MX Fintech/SaaS' },
  { url: 'https://konfio.mx', cohort: 'mexico', category: 'MX Fintech/SaaS' },
  { url: 'https://clip.mx', cohort: 'mexico', category: 'MX Fintech/SaaS' },
  { url: 'https://albo.mx', cohort: 'mexico', category: 'MX Fintech/SaaS' },
  { url: 'https://bind.com.mx', cohort: 'mexico', category: 'MX Fintech/SaaS' },
  { url: 'https://luuna.mx', cohort: 'mexico', category: 'MX E-commerce/Retail' },
  { url: 'https://benandfrank.com', cohort: 'mexico', category: 'MX E-commerce/Retail' },
  { url: 'https://truper.com', cohort: 'mexico', category: 'MX E-commerce/Retail' },
  { url: 'https://www.enviaflores.com', cohort: 'mexico', category: 'MX E-commerce/Retail' },
  { url: 'https://www.intagono.com', cohort: 'mexico', category: 'MX Digital Agency' },
  { url: 'https://jdigital.mx', cohort: 'mexico', category: 'MX Digital Agency' },
  { url: 'https://seoenmexico.com', cohort: 'mexico', category: 'MX Digital Agency' },
  { url: 'https://www.unam.mx', cohort: 'mexico', category: 'MX Public/Portal' },
  { url: 'https://tec.mx', cohort: 'mexico', category: 'MX Public/Portal' },
  { url: 'https://www.banxico.org.mx', cohort: 'mexico', category: 'MX Public/Portal' },

  // 15 Global SaaS / AI / Developer / E-commerce sites
  { url: 'https://polar.sh', cohort: 'global', category: 'Global SaaS/AI/Dev' },
  { url: 'https://stripe.com', cohort: 'global', category: 'Global SaaS/AI/Dev' },
  { url: 'https://apify.com', cohort: 'global', category: 'Global SaaS/AI/Dev' },
  { url: 'https://supabase.com', cohort: 'global', category: 'Global SaaS/AI/Dev' },
  { url: 'https://vercel.com', cohort: 'global', category: 'Global SaaS/AI/Dev' },
  { url: 'https://linear.app', cohort: 'global', category: 'Global SaaS/AI/Dev' },
  { url: 'https://resend.com', cohort: 'global', category: 'Global SaaS/AI/Dev' },
  { url: 'https://anthropic.com', cohort: 'global', category: 'Global SaaS/AI/Dev' },
  { url: 'https://cloudflare.com', cohort: 'global', category: 'Global SaaS/AI/Dev' },
  { url: 'https://posthog.com', cohort: 'global', category: 'Global SaaS/AI/Dev' },
  { url: 'https://www.allbirds.com', cohort: 'global', category: 'Global E-commerce' },
  { url: 'https://www.gymshark.com', cohort: 'global', category: 'Global E-commerce' },
  { url: 'https://www.tentree.com', cohort: 'global', category: 'Global E-commerce' },
  { url: 'https://www.brooklinen.com', cohort: 'global', category: 'Global E-commerce' },
  { url: 'https://www.chubbiesshorts.com', cohort: 'global', category: 'Global E-commerce' },
];

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function summarizeCohort(rows) {
  const succeeded = rows.filter((r) => !r.error);
  const failed = rows.filter((r) => Boolean(r.error));
  const blocked = rows.filter((r) => r.blocked);
  const latencies = succeeded.map((r) => r.latencyMs);
  const llmsPresent = succeeded.filter((r) => r.llmsTxt?.present).length;
  const llmsCompliant = succeeded.filter((r) => r.llmsTxt?.specCompliant).length;
  const llmsFullPresent = succeeded.filter((r) => r.llmsFullTxt?.present).length;
  const robotsReachable = succeeded.filter((r) => r.robots?.reachable).length;
  const sitesBlockingAiBots = succeeded.filter(
    (r) => (r.robots?.aiBotsAllowedCount ?? AI_BOTS.length) < AI_BOTS.length
  ).length;
  const totalAiBotBlocks = succeeded.reduce(
    (sum, r) => sum + Math.max(0, AI_BOTS.length - (r.robots?.aiBotsAllowedCount ?? AI_BOTS.length)),
    0
  );
  const sitemapValid = succeeded.filter((r) => r.sitemap?.validXml).length;
  const jsonLdValid = succeeded.filter((r) => (r.html?.jsonLd?.validCount || 0) > 0).length;

  return {
    totalSites: rows.length,
    succeededCount: succeeded.length,
    failedCount: failed.length,
    blockedCount: blocked.length,
    successRatePct: rows.length ? Number(((succeeded.length / rows.length) * 100).toFixed(1)) : 0,
    medianLatencyMs: median(latencies),
    minLatencyMs: latencies.length ? Math.min(...latencies) : 0,
    maxLatencyMs: latencies.length ? Math.max(...latencies) : 0,
    avgOverallScore: succeeded.length
      ? Number((succeeded.reduce((a, r) => a + r.overallScore, 0) / succeeded.length).toFixed(1))
      : 0,
    avgGeoScore: succeeded.length
      ? Number((succeeded.reduce((a, r) => a + r.geoScore, 0) / succeeded.length).toFixed(1))
      : 0,
    avgSeoScore: succeeded.length
      ? Number((succeeded.reduce((a, r) => a + r.seoScore, 0) / succeeded.length).toFixed(1))
      : 0,
    llmsTxtPresentCount: llmsPresent,
    llmsTxtPresentPct: succeeded.length ? Number(((llmsPresent / succeeded.length) * 100).toFixed(1)) : 0,
    llmsTxtCompliantCount: llmsCompliant,
    llmsTxtCompliantPct: succeeded.length ? Number(((llmsCompliant / succeeded.length) * 100).toFixed(1)) : 0,
    llmsFullTxtPresentCount: llmsFullPresent,
    robotsReachableCount: robotsReachable,
    sitesBlockingAiBotsCount: sitesBlockingAiBots,
    totalAiBotBlocks,
    sitemapValidCount: sitemapValid,
    sitemapValidPct: succeeded.length ? Number(((sitemapValid / succeeded.length) * 100).toFixed(1)) : 0,
    jsonLdValidCount: jsonLdValid,
    jsonLdValidPct: succeeded.length ? Number(((jsonLdValid / succeeded.length) * 100).toFixed(1)) : 0,
  };
}

async function main() {
  const root = path.resolve(new URL('..', import.meta.url).pathname);
  const urls = BENCHMARK_30_SITES.map((s) => s.url);
  const startedAt = Date.now();

  console.log('Starting 30-site live plain-HTTP Global + Mexico benchmark (concurrency=4, timeout=12000ms)...');
  const rawResults = await auditBatch(urls, { concurrency: 4, timeoutMs: 12000 });
  const totalElapsedMs = Date.now() - startedAt;

  const enriched = rawResults.map((res, idx) => ({
    cohort: BENCHMARK_30_SITES[idx].cohort,
    category: BENCHMARK_30_SITES[idx].category,
    ...res,
  }));

  const mxRows = enriched.filter((r) => r.cohort === 'mexico');
  const globalRows = enriched.filter((r) => r.cohort === 'global');

  const summary = {
    runAt: new Date().toISOString(),
    version: '0.3.0',
    concurrency: 4,
    timeoutMs: 12000,
    totalElapsedMs,
    overall: summarizeCohort(enriched),
    mexico: summarizeCohort(mxRows),
    global: summarizeCohort(globalRows),
  };

  // Verify batch generators run cleanly on the real 30-site result set (zero uncaught exceptions)
  const batchCsv = generateBatchCsv(enriched, { bom: true });
  const batchHtmlEn = generateBatchHtmlReport(enriched, { lang: 'en', brandName: 'geo-seo-audit' });
  const batchHtmlEs = generateBatchHtmlReport(enriched, { lang: 'es', brandName: 'geo-seo-audit Mexico' });
  const batchMd = generateBatchMarkdownReport(enriched, { lang: 'en', brandName: 'geo-seo-audit' });

  summary.batchGeneratorChecks = {
    csvBytes: Buffer.byteLength(batchCsv, 'utf8'),
    csvLines: batchCsv.trim().split(/\r?\n/).length,
    htmlEnBytes: Buffer.byteLength(batchHtmlEn, 'utf8'),
    htmlEsBytes: Buffer.byteLength(batchHtmlEs, 'utf8'),
    mdBytes: Buffer.byteLength(batchMd, 'utf8'),
  };

  const outJsonPath = path.join(root, 'benchmark_30_results.json');
  await fs.writeFile(outJsonPath, JSON.stringify({ summary, results: enriched }, null, 2), 'utf8');

  console.log('\n=== 30-SITE BENCHMARK SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
  console.log('\n=== PER-SITE RESULTS ===');
  for (const r of enriched) {
    console.log(
      `${r.cohort.padEnd(6)} | ${r.category.padEnd(20)} | ${String(r.domain).padEnd(20)} | HTTP ${String(r.httpStatus).padEnd(3)} | ${String(r.latencyMs).padStart(5)}ms | OVR=${String(r.overallScore).padStart(3)} GEO=${String(r.geoScore).padStart(3)} SEO=${String(r.seoScore).padStart(3)} | llms=${r.llmsTxt?.present ? (r.llmsTxt.specCompliant ? 'SPEC' : 'YES ') : 'NO  '} | bots=${r.robots ? `${r.robots.aiBotsAllowedCount}/6` : 'ERR'} | smap=${r.sitemap?.validXml ? String(r.sitemap.urlCountSampled).padStart(4) : 'NO  '} | jld=${r.html?.jsonLd?.validCount ?? 0} | err=${r.error || '-'}`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
