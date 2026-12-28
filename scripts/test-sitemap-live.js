#!/usr/bin/env node
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { auditSitemapSite } from '../src/auditor.js';
import { generateSitemapHtmlReport } from '../src/generators.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const CLI_PATH = path.join(ROOT, 'bin', 'geo-seo-audit.js');
const RAW_PROOF_PATH = path.join(ROOT, 'raw', 'sitemap_proof.json');
const PROOF_MD_PATH = path.join(ROOT, 'SITEMAP_PROOF.md');
const SAMPLE_HTML_PATH = path.join(ROOT, 'docs', 'samples', 'sitemap-audit-en.html');

const TARGETS = [
  { label: 'Global SaaS / Dev', url: 'https://example.invalid' },
  { label: 'Mexico SEO Agency (COM-383)', url: 'https://www.cliento.mx' },
];

async function verifyProGateExitCode2() {
  let exitCode = 0;
  let stderr = '';
  try {
    await execFileAsync(process.execPath, [CLI_PATH, 'https://example.invalid', '--from-sitemap'], {
      timeout: 15000,
      env: { ...process.env, POLAR_LICENSE_KEY: '', POLAR_ORG_ID: '' },
    });
  } catch (err) {
    exitCode = typeof err.code === 'number' ? err.code : -1;
    stderr = String(err.stderr || err.message || '').trim();
  }
  return {
    command: 'node bin/geo-seo-audit.js https://example.invalid --from-sitemap',
    exitCode,
    passed: exitCode === 2 && /example\.invalid license validation failed/i.test(stderr),
    stderrExcerpt: stderr.slice(0, 220),
  };
}

function renderProofMarkdown(proof) {
  const lines = [
    '# Live 2-Site `--from-sitemap` Whole-Site Proof (`geo-seo-audit` v0.4.0)',
    '',
    `- **Task:** COM-390 (Team agy Offer #2 v0.4.0 upgrade)`,
    `- **Run timestamp (UTC):** ${proof.runAtUtc}`,
    `- **Command:** \`nice -n 15 node scripts/test-sitemap-live.js\` (plain HTTP only, \`maxPages: 15\`, \`concurrency: 3\`, zero proxies, zero headless browsers, zero WAF bypass)`,
    `- **Raw JSON evidence:** \`raw/sitemap_proof.json\``,
    `- **Generated zero-CDN sample HTML:** \`docs/samples/sitemap-audit-en.html\` (source site: \`${proof.sampleSiteDomain}\`, ${proof.sampleHtmlBytes} bytes)`,
    '',
    '## Pro-Gate CLI Enforcement Check',
    '',
    `- **Command:** \`${proof.proGateCheck.command}\` (no \`--pro-key\`, empty \`POLAR_LICENSE_KEY\`)`,
    `- **Observed Exit Code:** **${proof.proGateCheck.exitCode}** (Expected: \`2\`)`,
    `- **Verdict:** **${proof.proGateCheck.passed ? 'PASS' : 'FAIL'}**`,
    `- **Stderr excerpt:** \`${proof.proGateCheck.stderrExcerpt.replace(/[\r\n]+/g, ' ')}\``,
    '',
    '## Live 2-Site Whole-Site Sitemap Results (`maxPages: 15`, `concurrency: 3`)',
    '',
    '| Site | Cohort | Sitemap Source | Discovered | Audited | Succeeded (%) | Median Latency | Overall Site | Root GEO | Mean SEO | Non-200 | Slow (>2s) | Missing Title | Missing Desc | Missing H1 | Missing Canonical | Missing JSON-LD | Dup Titles | Dup Descs |',
    '|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];

  for (const r of proof.sites) {
    const s = r.summary;
    const pct = s.pagesAudited > 0 ? ((s.pagesSucceeded / s.pagesAudited) * 100).toFixed(1) : '0.0';
    lines.push(
      `| \`${r.domain}\` | ${r.cohort} | \`${r.sitemapDiscovery.sitemapUrl || 'none'}\` | ${s.pagesDiscovered} | ${s.pagesAudited} | ${s.pagesSucceeded}/${s.pagesAudited} (${pct}%) | ${s.medianLatencyMs} ms | ${s.overallSiteScore}/100 | ${s.rootGeoScore}/100 | ${s.meanSeoScore}/100 | ${s.non200Count} | ${s.slowPagesCount} | ${s.missingTitleCount} | ${s.missingDescriptionCount} | ${s.missingH1Count} | ${s.missingCanonicalCount} | ${s.missingJsonLdCount} | ${s.duplicateTitles.length} | ${s.duplicateDescriptions.length} |`
    );
  }

  for (const r of proof.sites) {
    const s = r.summary;
    lines.push(
      '',
      `### Detailed Findings: \`${r.domain}\` (${r.cohort})`,
      '',
      `- **Sitemap:** \`${r.sitemapDiscovery.sitemapUrl || 'none'}\` (sitemapindex=${r.sitemapDiscovery.isSitemapIndex}, child sitemaps checked=${r.sitemapDiscovery.childSitemapsChecked})`,
      `- **Total elapsed time:** ${r.latencyMs} ms`,
      `- **Root AI signals:** \`/llms.txt\`=${r.llmsTxt?.present ? (r.llmsTxt.specCompliant ? 'Spec OK' : 'Present (non-spec)') : 'Missing'}, \`/llms-full.txt\`=${r.llmsFullTxt?.present ? 'Present' : 'Missing'}, AI bots allowed=${r.robots?.aiBotsAllowedCount ?? 0}/6`,
      `- **Duplicate title groups:** ${s.duplicateTitles.length}${s.duplicateTitles.length > 0 ? ` (${s.duplicateTitles.slice(0, 3).map((d) => `"${d.value}" x${d.count}`).join('; ')})` : ''}`,
      `- **Duplicate meta description groups:** ${s.duplicateDescriptions.length}${s.duplicateDescriptions.length > 0 ? ` (${s.duplicateDescriptions.slice(0, 3).map((d) => `"${d.value.slice(0, 60)}" x${d.count}`).join('; ')})` : ''}`,
      '',
      '| # | URL | HTTP | Latency | Page SEO | H1 | Canonical | JSON-LD | Defects / Error |',
      '|---:|---|---:|---:|---:|---:|---|---:|---|'
    );
    r.pages.forEach((p, idx) => {
      const def = p.error ? `ERROR: ${p.error}` : p.defects.length > 0 ? p.defects.join(', ') : 'OK';
      lines.push(
        `| ${idx + 1} | \`${p.url}\` | ${p.httpStatus} | ${p.latencyMs} ms | ${p.ok ? p.pageSeoScore : '-'} | ${p.h1Count} | ${p.canonical ? 'Yes' : 'No'} | ${p.jsonLdCount} | ${def} |`
      );
    });
  }

  lines.push(
    '',
    '## Honest Pass Mark Check',
    '',
    `- Both live sites fetched cleanly over plain HTTP at \`>= 80%\` of sampled pages: **${proof.allPassed ? 'PASS' : 'FAIL'}**`,
    `- Pro gate exit code \`2\` verified without \`--pro-key\`: **${proof.proGateCheck.passed ? 'PASS' : 'FAIL'}**`,
    '- Zero headless browsers, zero proxies, zero WAF/CAPTCHA bypasses, zero invented metrics.',
    ''
  );
  return lines.join('\n');
}

export function parseLiveProofArgs(argv = []) {
  return {
    writeProof: argv.includes('--write-proof'),
    help: argv.includes('--help') || argv.includes('-h'),
  };
}

async function main() {
  const args = parseLiveProofArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      'Usage: node scripts/test-sitemap-live.js [--write-proof]\n' +
        '  Default: prints a JSON summary and never writes tracked repo proof files.\n' +
        '  --write-proof: refresh raw/sitemap_proof.json, SITEMAP_PROOF.md, and docs/samples/sitemap-audit-en.html.'
    );
    return;
  }
  const startedAll = Date.now();
  const proGateCheck = await verifyProGateExitCode2();

  const sites = [];
  for (const target of TARGETS) {
    const audit = await auditSitemapSite(target.url, {
      maxPages: 15,
      concurrency: 3,
      timeoutMs: 12000,
    });
    const successRatePct =
      audit.summary.pagesAudited > 0
        ? Number(((audit.summary.pagesSucceeded / audit.summary.pagesAudited) * 100).toFixed(1))
        : 0;
    sites.push({
      cohort: target.label,
      successRatePct,
      passed80Pct: audit.summary.pagesAudited > 0 && successRatePct >= 80,
      ...audit,
    });
  }

  // Export live sample HTML using cliento.mx if it passed cleanly (rich real-world defect showcase), else example.invalid
  const sampleTarget = sites.find((s) => s.domain.includes('cliento.mx') && s.passed80Pct) || sites[0];
  const sampleHtml = generateSitemapHtmlReport(sampleTarget, {
    lang: 'en',
    brand: 'geo-seo-audit v0.4.0',
  });
  const sampleHtmlBytes = Buffer.byteLength(sampleHtml, 'utf8');

  const allPassed = proGateCheck.passed && sites.every((s) => s.passed80Pct);
  const proof = {
    runAtUtc: new Date().toISOString(),
    totalElapsedMs: Date.now() - startedAll,
    maxPages: 15,
    concurrency: 3,
    proGateCheck,
    sampleSiteDomain: sampleTarget.domain,
    sampleHtmlBytes,
    allPassed,
    sites,
  };

  if (args.writeProof) {
    await fs.mkdir(path.dirname(SAMPLE_HTML_PATH), { recursive: true });
    await fs.writeFile(SAMPLE_HTML_PATH, sampleHtml, 'utf8');
    await fs.mkdir(path.dirname(RAW_PROOF_PATH), { recursive: true });
    const proofJson = `${JSON.stringify(proof, null, 2)}\n`.replace(/\u2014/g, '\\u2014');
    await fs.writeFile(RAW_PROOF_PATH, proofJson, 'utf8');
    await fs.writeFile(PROOF_MD_PATH, renderProofMarkdown(proof), 'utf8');
  }

  if (!args.writeProof) {
    const summary = {
      runAtUtc: proof.runAtUtc,
      totalElapsedMs: proof.totalElapsedMs,
      maxPages: proof.maxPages,
      concurrency: proof.concurrency,
      proGateCheck: {
        exitCode: proGateCheck.exitCode,
        passed: proGateCheck.passed,
      },
      sampleSiteDomain: proof.sampleSiteDomain,
      sampleHtmlBytes,
      allPassed,
      wroteTrackedFiles: false,
      sites: sites.map((s) => ({
        domain: s.domain,
        successRatePct: s.successRatePct,
        pagesDiscovered: s.summary.pagesDiscovered,
        pagesAudited: s.summary.pagesAudited,
        pagesSucceeded: s.summary.pagesSucceeded,
        overallSiteScore: s.summary.overallSiteScore,
        rootGeoScore: s.summary.rootGeoScore,
        meanSeoScore: s.summary.meanSeoScore,
        medianLatencyMs: s.summary.medianLatencyMs,
      })),
    };
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`[${allPassed ? 'PASS' : 'FAIL'}] Live 2-site sitemap proof completed in ${proof.totalElapsedMs} ms`);
    console.log(`  Pro-gate exit code: ${proGateCheck.exitCode} (${proGateCheck.passed ? 'PASS' : 'FAIL'})`);
    for (const s of sites) {
      console.log(
        `  ${s.domain}: ${s.summary.pagesSucceeded}/${s.summary.pagesAudited} (${s.successRatePct}%) | discovered=${s.summary.pagesDiscovered} | overall=${s.summary.overallSiteScore} | geo=${s.summary.rootGeoScore} | meanSeo=${s.summary.meanSeoScore} | median=${s.summary.medianLatencyMs} ms | dupTitles=${s.summary.duplicateTitles.length} | dupDesc=${s.summary.duplicateDescriptions.length}`
      );
    }
    console.log(`  Sample HTML: ${SAMPLE_HTML_PATH} (${sampleHtmlBytes} bytes)`);
  }

  if (!allPassed) {
    process.exit(1);
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (!process.env.NODE_TEST_CONTEXT && isDirectRun) {
  main().catch((err) => {
    console.error(`SITEMAP_UPGRADE_BLOCKED: ${err?.message || err}`);
    process.exit(1);
  });
}
