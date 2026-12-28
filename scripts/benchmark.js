import fs from 'node:fs/promises';
import path from 'node:path';
import { auditBatch } from '../src/auditor.js';
import { generateHtmlReport, generateLlmsTxt } from '../src/generators.js';

export const BENCHMARK_SITES = [
  // 10 SaaS / AI / Developer sites
  { url: 'https://polar.sh', category: 'saas_ai_dev' },
  { url: 'https://stripe.com', category: 'saas_ai_dev' },
  { url: 'https://apify.com', category: 'saas_ai_dev' },
  { url: 'https://supabase.com', category: 'saas_ai_dev' },
  { url: 'https://vercel.com', category: 'saas_ai_dev' },
  { url: 'https://linear.app', category: 'saas_ai_dev' },
  { url: 'https://resend.com', category: 'saas_ai_dev' },
  { url: 'https://anthropic.com', category: 'saas_ai_dev' },
  { url: 'https://cloudflare.com', category: 'saas_ai_dev' },
  { url: 'https://posthog.com', category: 'saas_ai_dev' },
  // 5 Public e-commerce stores
  { url: 'https://www.allbirds.com', category: 'ecommerce' },
  { url: 'https://www.gymshark.com', category: 'ecommerce' },
  { url: 'https://www.tentree.com', category: 'ecommerce' },
  { url: 'https://www.brooklinen.com', category: 'ecommerce' },
  { url: 'https://www.chubbiesshorts.com', category: 'ecommerce' },
  // 5 Mexican / LatAm SMB & public sites
  { url: 'https://bitso.com', category: 'mx_latam' },
  { url: 'https://konfio.mx', category: 'mx_latam' },
  { url: 'https://clip.mx', category: 'mx_latam' },
  { url: 'https://luuna.mx', category: 'mx_latam' },
  { url: 'https://albo.mx', category: 'mx_latam' },
];

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

async function main() {
  const root = path.resolve(new URL('..', import.meta.url).pathname);
  const urls = BENCHMARK_SITES.map((s) => s.url);
  const startedAt = Date.now();

  console.log(`Starting 20-site live plain-HTTP benchmark (concurrency=4)...`);
  const rawResults = await auditBatch(urls, { concurrency: 4, timeoutMs: 12000 });
  const totalElapsedMs = Date.now() - startedAt;

  const enriched = rawResults.map((res, idx) => ({
    category: BENCHMARK_SITES[idx].category,
    ...res,
  }));

  const succeeded = enriched.filter((r) => !r.error);
  const blocked = enriched.filter((r) => r.blocked);
  const latencies = succeeded.map((r) => r.latencyMs);
  const medianLatencyMs = median(latencies);
  const successRatePct = Number(((succeeded.length / enriched.length) * 100).toFixed(1));

  const summary = {
    runAt: new Date().toISOString(),
    totalSites: enriched.length,
    succeededCount: succeeded.length,
    failedCount: enriched.length - succeeded.length,
    blockedCount: blocked.length,
    successRatePct,
    medianLatencyMs,
    minLatencyMs: latencies.length ? Math.min(...latencies) : 0,
    maxLatencyMs: latencies.length ? Math.max(...latencies) : 0,
    totalElapsedMs,
    llmsTxtFoundCount: succeeded.filter((r) => r.llmsTxt?.present).length,
    llmsTxtCompliantCount: succeeded.filter((r) => r.llmsTxt?.specCompliant).length,
    llmsFullTxtFoundCount: succeeded.filter((r) => r.llmsFullTxt?.present).length,
    sitemapValidCount: succeeded.filter((r) => r.sitemap?.validXml).length,
    jsonLdValidCount: succeeded.filter((r) => r.html?.jsonLd?.validCount > 0).length,
    avgGeoScore: succeeded.length
      ? Number((succeeded.reduce((a, r) => a + r.geoScore, 0) / succeeded.length).toFixed(1))
      : 0,
    avgSeoScore: succeeded.length
      ? Number((succeeded.reduce((a, r) => a + r.seoScore, 0) / succeeded.length).toFixed(1))
      : 0,
  };

  const outJsonPath = path.join(root, 'benchmark_results.json');
  await fs.writeFile(
    outJsonPath,
    JSON.stringify({ summary, results: enriched }, null, 2),
    'utf8'
  );

  // Generate sample artifacts from real audited sites
  const samplesDir = path.join(root, 'samples');
  await fs.mkdir(samplesDir, { recursive: true });

  const enSampleSite =
    succeeded.find((r) => r.domain === 'polar.sh') ||
    succeeded.find((r) => r.category === 'saas_ai_dev') ||
    succeeded[0];

  const esSampleSite =
    succeeded.find((r) => r.category === 'mx_latam') ||
    succeeded[succeeded.length - 1];

  if (enSampleSite) {
    await fs.writeFile(
      path.join(samplesDir, 'sample_report_en.html'),
      generateHtmlReport(enSampleSite, { lang: 'en', brandName: 'geo-seo-audit' }),
      'utf8'
    );
    await fs.writeFile(
      path.join(samplesDir, 'sample_llms.txt'),
      generateLlmsTxt(enSampleSite),
      'utf8'
    );
  }
  if (esSampleSite) {
    await fs.writeFile(
      path.join(samplesDir, 'sample_report_es.html'),
      generateHtmlReport(esSampleSite, { lang: 'es', brandName: 'geo-seo-audit Mexico' }),
      'utf8'
    );
  }

  console.log('\n=== BENCHMARK SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
  console.log('\n=== PER-SITE RESULTS ===');
  for (const r of enriched) {
    console.log(
      `${r.category.padEnd(11)} | ${r.domain.padEnd(20)} | HTTP ${String(r.httpStatus).padEnd(3)} | ${String(r.latencyMs).padStart(4)}ms | GEO=${String(r.geoScore).padStart(3)} SEO=${String(r.seoScore).padStart(3)} | llms=${r.llmsTxt?.present ? (r.llmsTxt.specCompliant ? 'SPEC' : 'YES ') : 'NO  '} | bots=${r.robots ? `${r.robots.aiBotsAllowedCount}/6` : 'ERR'} | smap=${r.sitemap?.validXml ? String(r.sitemap.urlCountSampled).padStart(4) : 'NO  '} | jsonld=${r.html?.jsonLd?.types?.join(',') || '-'} | err=${r.error || '-'}`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
