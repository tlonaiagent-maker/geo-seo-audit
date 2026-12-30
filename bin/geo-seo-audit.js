#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AI_BOTS, auditBatch, auditSite, auditSitemapSite } from '../src/auditor.js';
import {
  getConfiguredLaunchLinks,
  LAUNCH_CONFIG,
  resolvePolarBenefitId,
  resolvePolarOrgId,
} from '../src/config.js';
import {
  generateBatchCsv,
  generateBatchHtmlReport,
  generateBatchMarkdownReport,
  generateClientDeliveryReadme,
  generateHtmlReport,
  generateLlmsTxt,
  generateMarkdownReport,
  generateRobotsAiPatch,
  generateSitemapCsv,
  generateSitemapHtmlReport,
  generateSitemapMarkdownReport,
} from '../src/generators.js';
import { validatePolarLicenseKey } from '../src/license.js';
import { startMcpStdioServer } from '../src/mcp-server.js';

export const CLI_VERSION = '0.4.2';
export const PACKAGE_NAME = 'geo-seo-audit';
export const MCP_LICENSE_PLACEHOLDER = '<YOUR_PRO_KEY>';
export const SUPPORTED_MCP_CLIENTS = ['claude', 'cursor', 'vscode', 'windsurf'];

export function buildMcpConfig(client = 'claude', packageName = PACKAGE_NAME) {
  const normalized = String(client || 'claude').trim().toLowerCase() || 'claude';
  if (!SUPPORTED_MCP_CLIENTS.includes(normalized)) {
    throw new Error(
      `Unsupported --mcp-config client "${client}". Supported clients: ${SUPPORTED_MCP_CLIENTS.join(', ')}.`
    );
  }
  const serverEntry = {
    command: 'npx',
    args: ['-y', packageName, '--mcp'],
    env: { POLAR_LICENSE_KEY: MCP_LICENSE_PLACEHOLDER },
  };
  if (normalized === 'vscode') {
    return {
      servers: {
        [packageName]: {
          type: 'stdio',
          ...serverEntry,
        },
      },
    };
  }
  return {
    mcpServers: {
      [packageName]: serverEntry,
    },
  };
}

export function redactSecret(text, secret) {
  const value = String(text ?? '');
  const raw = String(secret ?? '').trim();
  if (!raw) return value;
  return value.split(raw).join('[REDACTED]');
}

export function buildVerifyKeyPayload(validation, meta = {}) {
  return {
    valid: Boolean(validation?.valid),
    package: meta.packageName || PACKAGE_NAME,
    version: meta.version || CLI_VERSION,
    reason: validation?.reason || 'unknown',
    status: validation?.status || null,
    orgIdConfigured: Boolean(meta.orgIdConfigured),
    benefitIdConfigured: Boolean(meta.benefitIdConfigured),
  };
}

export function formatVerifyKeySummary(validation, meta = {}) {
  const payload = buildVerifyKeyPayload(validation, meta);
  const lines = [
    `License check: ${payload.valid ? 'VALID' : 'INVALID'}`,
    `Package: ${payload.package} v${payload.version}`,
    `Reason: ${payload.reason}`,
    `Status: ${payload.status || 'n/a'}`,
    `Organization ID configured: ${payload.orgIdConfigured ? 'yes' : 'no'}`,
    `Benefit ID configured: ${payload.benefitIdConfigured ? 'yes' : 'no'}`,
  ];
  if (!payload.valid && validation?.message) {
    lines.push(`Detail: ${redactSecret(validation.message, meta.secret)}`);
  }
  return lines.join('\n');
}

function printHelp() {
  console.log(`geo-seo-audit v${CLI_VERSION} - AI Search (GEO), llms.txt & Technical SEO Auditor

Usage:
  geo-seo-audit <url> [options]
  geo-seo-audit <url> --from-sitemap --pro-key <key> [options]
  geo-seo-audit --batch <urls.txt> --pro-key <key> [options]
  geo-seo-audit --verify-key --pro-key <key>
  geo-seo-audit --mcp-config [claude|cursor|vscode|windsurf]
  geo-seo-audit --mcp

Options:
  --verify-key          Validate a Pro key without a target URL (exit 0 valid, 2 invalid)
  --mcp-config [client] Print copy-paste MCP config JSON (claude default, cursor, vscode, windsurf)
  --from-sitemap        Discover & audit same-origin pages from /sitemap.xml [Pro]
  --max-pages <1..250>  Max sitemap pages to audit in --from-sitemap mode (default 50)
  --batch <file>        Audit up to 250 URLs (one per line) [Pro]
  --fail-under <0..100> Exit code 3 if overall score is below threshold or fetch fails (CI gate)
  --fail-on-ai-block    Exit code 3 if robots.txt blocks any of the 6 tracked AI bots (CI gate)
  --lang <en|es>        Report language: en (default) or es (Mexico / LatAm)
  --pro-key <key>       Optional Pro key (the USD 19 offline bundle at https://tlonai.gumroad.com/l/geo-seo-audit-pro needs no key)
  --org-id <uuid>       Pro license organization ID override (optional)
  --benefit-id <uuid>   Pro license benefit UUID override (optional)
  --out-html <path>     Write standalone white-label HTML report (single, batch, or sitemap) [Pro]
  --out-csv <path>      Write RFC-4180 CSV spreadsheet in --batch or --from-sitemap mode [Pro]
  --out-llms <path>     Write llmstxt.org-compliant llms.txt file [Pro]
  --out-robots <path>   Write /robots.txt AI-crawler patch file [Pro]
  --pack-dir <dir>      Write full client delivery bundle (HTML, llms.txt, robots patch, notes) [Pro]
  --out-md <path>       Write Markdown executive report (single, batch, or sitemap)
  --brand <name>        White-label brand name in reports
  --concurrency <n>     Crawl concurrency 1..5 (default 3 for sitemap, 4 for batch)
  --timeout <ms>        HTTP timeout in ms (default 12000)
  --json                Output raw JSON to stdout
  --mcp                 Start JSON-RPC 2.0 MCP stdio server
  --help, -h            Show this help text

Exit Codes:
  0  Audit passed (and CI gates passed if enabled)
  1  Invalid arguments or unhandled fetch/runtime error
  2  Pro license validation failed
  3  CI regression gate failed (--fail-under or --fail-on-ai-block)

Examples:
  geo-seo-audit https://example.com
  geo-seo-audit https://example.com --fail-under 80 --fail-on-ai-block
  geo-seo-audit https://example.com --from-sitemap --max-pages 50 --pro-key KEY --out-html ./site.html --out-csv ./pages.csv
  geo-seo-audit https://bitso.com --pro-key KEY --lang es --brand "Mi Agencia" --pack-dir ./entrega-bitso
  geo-seo-audit --batch ./urls.txt --pro-key KEY --out-html ./batch.html --out-csv ./batch.csv --out-md ./batch.md
  geo-seo-audit --verify-key --pro-key KEY
  geo-seo-audit --mcp-config claude
`);
}

export function parseArgs(argv) {
  const args = {
    url: null,
    batch: null,
    fromSitemap: false,
    maxPages: 50,
    failUnder: null,
    failOnAiBlock: false,
    lang: 'en',
    proKey: process.env.POLAR_LICENSE_KEY || null,
    orgId: process.env.POLAR_ORG_ID || null,
    benefitId: process.env.POLAR_BENEFIT_ID || null,
    outHtml: null,
    outCsv: null,
    outLlms: null,
    outRobots: null,
    packDir: null,
    outMd: null,
    brand: 'geo-seo-audit',
    concurrency: null,
    timeoutMs: 12000,
    json: false,
    mcp: false,
    verifyKey: false,
    mcpConfig: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--json') args.json = true;
    else if (token === '--mcp') args.mcp = true;
    else if (token === '--verify-key') args.verifyKey = true;
    else if (token === '--mcp-config') {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        args.mcpConfig = next;
        i += 1;
      } else {
        args.mcpConfig = 'claude';
      }
    } else if (token.startsWith('--mcp-config=')) {
      const value = token.slice('--mcp-config='.length).trim();
      args.mcpConfig = value || 'claude';
    } else if (token === '--from-sitemap') args.fromSitemap = true;
    else if (token === '--fail-on-ai-block') args.failOnAiBlock = true;
    else if (token === '--max-pages') {
      const parsed = Number(argv[++i]);
      args.maxPages = Number.isFinite(parsed) ? Math.max(1, Math.min(250, Math.floor(parsed))) : 50;
    } else if (token === '--fail-under') {
      const raw = argv[++i];
      const parsed = Number(raw);
      args.failUnder = raw !== undefined && raw !== '' && Number.isFinite(parsed)
        ? Math.max(0, Math.min(100, parsed))
        : null;
    } else if (token === '--batch') args.batch = argv[++i];
    else if (token === '--lang') args.lang = argv[++i] === 'es' ? 'es' : 'en';
    else if (token === '--pro-key') args.proKey = argv[++i];
    else if (token === '--org-id') args.orgId = argv[++i];
    else if (token === '--benefit-id') args.benefitId = argv[++i];
    else if (token === '--out-html') args.outHtml = argv[++i];
    else if (token === '--out-csv') args.outCsv = argv[++i];
    else if (token === '--out-llms') args.outLlms = argv[++i];
    else if (token === '--out-robots') args.outRobots = argv[++i];
    else if (token === '--pack-dir') args.packDir = argv[++i];
    else if (token === '--out-md') args.outMd = argv[++i];
    else if (token === '--brand') args.brand = argv[++i];
    else if (token === '--concurrency') {
      const parsed = Number(argv[++i]);
      args.concurrency = Number.isFinite(parsed) ? Math.max(1, Math.min(5, Math.floor(parsed))) : null;
    } else if (token === '--timeout') args.timeoutMs = Number(argv[++i]) || 12000;
    else if (!token.startsWith('-') && !args.url) args.url = token;
  }

  return args;
}

function getBlockedAiBots(robots) {
  if (!robots || !robots.aiBots) return [];
  return AI_BOTS.filter((bot) => robots.aiBots[bot] && robots.aiBots[bot].allowed === false);
}

export function evaluateCiGates(payload, options = {}) {
  const { failUnder = null, failOnAiBlock = false, mode = 'single' } = options;
  const failures = [];

  if (failUnder === null && !failOnAiBlock) {
    return { passed: true, failures };
  }

  if (mode === 'batch') {
    const list = Array.isArray(payload) ? payload : [];
    for (const item of list) {
      const label = item?.domain || item?.url || 'unknown';
      if (failUnder !== null) {
        if (item?.error) {
          failures.push(`--fail-under ${failUnder} violated for ${label}: fetch error (${item.error})`);
        } else if ((item?.overallScore ?? 0) < failUnder) {
          failures.push(`--fail-under ${failUnder} violated for ${label}: overall score ${item.overallScore}/100 < ${failUnder}`);
        }
      }
      if (failOnAiBlock) {
        if (item?.error) {
          failures.push(`--fail-on-ai-block violated for ${label}: fetch error (${item.error})`);
        } else {
          const blocked = getBlockedAiBots(item?.robots);
          if (blocked.length > 0) {
            failures.push(`--fail-on-ai-block violated for ${label}: robots.txt blocks ${blocked.join(', ')}`);
          }
        }
      }
    }
    return { passed: failures.length === 0, failures };
  }

  if (mode === 'sitemap') {
    const label = payload?.domain || payload?.url || 'unknown';
    const score = payload?.summary?.overallSiteScore ?? 0;
    if (failUnder !== null) {
      if (payload?.error) {
        failures.push(`--fail-under ${failUnder} violated for ${label}: fetch error (${payload.error})`);
      } else if (score < failUnder) {
        failures.push(`--fail-under ${failUnder} violated for ${label}: overall site score ${score}/100 < ${failUnder}`);
      }
    }
    if (failOnAiBlock) {
      if (payload?.error) {
        failures.push(`--fail-on-ai-block violated for ${label}: fetch error (${payload.error})`);
      } else {
        const blocked = getBlockedAiBots(payload?.robots || payload?.rootAudit?.robots);
        if (blocked.length > 0) {
          failures.push(`--fail-on-ai-block violated for ${label}: robots.txt blocks ${blocked.join(', ')}`);
        }
      }
    }
    return { passed: failures.length === 0, failures };
  }

  // Single-URL mode
  const label = payload?.domain || payload?.url || 'unknown';
  if (failUnder !== null) {
    if (payload?.error) {
      failures.push(`--fail-under ${failUnder} violated for ${label}: fetch error (${payload.error})`);
    } else if ((payload?.overallScore ?? 0) < failUnder) {
      failures.push(`--fail-under ${failUnder} violated for ${label}: overall score ${payload.overallScore}/100 < ${failUnder}`);
    }
  }
  if (failOnAiBlock) {
    if (payload?.error) {
      failures.push(`--fail-on-ai-block violated for ${label}: fetch error (${payload.error})`);
    } else {
      const blocked = getBlockedAiBots(payload?.robots);
      if (blocked.length > 0) {
        failures.push(`--fail-on-ai-block violated for ${label}: robots.txt blocks ${blocked.join(', ')}`);
      }
    }
  }
  return { passed: failures.length === 0, failures };
}

export function formatTerminalSummary(audit, lang = 'en', isPro = false, launchConfig = LAUNCH_CONFIG) {
  const lines = [];
  if (audit.error) {
    lines.push(`[ERROR] ${audit.url} -> ${audit.error} (${audit.latencyMs} ms)`);
    return lines.join('\n');
  }
  lines.push(`=== geo-seo-audit: ${audit.domain} ===`);
  lines.push(`URL:      ${audit.finalUrl} (HTTP ${audit.httpStatus}, ${audit.latencyMs} ms)`);
  lines.push(`Scores:   Overall ${audit.overallScore}/100 | GEO ${audit.geoScore}/100 | SEO ${audit.seoScore}/100`);
  lines.push(
    `Files:    llms.txt=${audit.llmsTxt.present ? (audit.llmsTxt.specCompliant ? 'YES (spec OK)' : 'YES (non-compliant)') : 'NO'} | llms-full.txt=${audit.llmsFullTxt.present ? 'YES' : 'NO'} | robots.txt=${audit.robots.reachable ? 'YES' : 'NO'} | sitemap.xml=${audit.sitemap.validXml ? `YES (${audit.sitemap.urlCountSampled} URLs)` : 'NO'}`
  );
  lines.push(
    `AI Bots:  ${audit.robots.aiBotsAllowedCount}/${AI_BOTS.length} allowed (${AI_BOTS.map((b) => `${b}:${audit.robots.aiBots[b].allowed ? 'OK' : 'BLOCKED'}`).join(', ')})`
  );
  lines.push(
    `JSON-LD:  ${audit.html.jsonLd.validCount} valid (${audit.html.jsonLd.types.join(', ') || 'none'})`
  );

  if (audit.issues.length > 0) {
    lines.push('Top Issues:');
    for (const issue of audit.issues.slice(0, 5)) {
      const msg = lang === 'es' ? issue.messageEs : issue.message;
      lines.push(`  - [${issue.severity.toUpperCase()}] ${msg}`);
    }
  }

  if (!isPro) {
    const links = getConfiguredLaunchLinks(launchConfig);
    const supportEmail = links.supportEmail || '';
    const contact = supportEmail ? `${supportEmail} (mailto:${supportEmail})` : 'our support email';
    const usdcUrl = links.websiteUrl ? `${links.websiteUrl}#usdc-base` : 'the #usdc-base section of our website';
    lines.push('');
    lines.push(
      lang === 'es'
        ? `Pro Offline + Fix-Pack Generator: USD 19 pago único, descarga inmediata en https://tlonai.gumroad.com/l/geo-seo-audit-pro (tarjetas y PayPal en todo el mundo). Paquete AI-Search Fix Pack listo para subir (escribimos tu llms.txt, datos estructurados y etiquetas Open Graph): 25 USDC en Base, pago directo en ${usdcUrl} (wallet 0x211b94e1569c80B6ECDa09F564de9C7250725361). Opción México o por correo (MXN 499 IVA incluido): escríbenos a ${contact}.`
        : `Pro Offline + Fix-Pack Generator: USD 19 one-time payment, instant download at https://tlonai.gumroad.com/l/geo-seo-audit-pro (cards and PayPal worldwide). Done-for-you AI-Search Fix Pack (we write your llms.txt, structured data and Open Graph tags): 25 USDC on Base, self-serve at ${usdcUrl} (wallet 0x211b94e1569c80B6ECDa09F564de9C7250725361). Mexico or email option (MXN 499 IVA incluido): write to ${contact}.`
    );
    if (links.websiteUrl) {
      lines.push(
        lang === 'es'
          ? `Sitio y muestras: ${links.websiteUrl}`
          : `Website & samples: ${links.websiteUrl}`
      );
    }
  }
  return lines.join('\n');
}

export function formatSitemapTerminalSummary(sitemapAudit) {
  if (sitemapAudit.error) {
    return `[ERROR] ${sitemapAudit.url} -> ${sitemapAudit.error} (${sitemapAudit.latencyMs} ms)`;
  }
  const s = sitemapAudit.summary;
  const lines = [
    `=== geo-seo-audit (--from-sitemap): ${sitemapAudit.domain} ===`,
    `Site:     ${sitemapAudit.finalUrl} (Sitemap: ${sitemapAudit.sitemapDiscovery?.sitemapUrl || 'none'})`,
    `Scores:   Overall Site ${s.overallSiteScore}/100 | Root GEO ${s.rootGeoScore}/100 | Mean Page SEO ${s.meanSeoScore}/100`,
    `Pages:    ${s.pagesAudited} audited (${s.pagesSucceeded} OK, ${s.pagesFailed} failed, ${s.pagesDiscovered} discovered) | Median ${s.medianLatencyMs} ms`,
    `Defects:  non200=${s.non200Count} | slow(>2s)=${s.slowPagesCount} | missingTitle=${s.missingTitleCount} | missingDesc=${s.missingDescriptionCount} | missingH1=${s.missingH1Count} | missingCanonical=${s.missingCanonicalCount} | missingJsonLd=${s.missingJsonLdCount}`,
    `Dups:     duplicateTitles=${s.duplicateTitles.length} | duplicateDescriptions=${s.duplicateDescriptions.length}`,
    `AI Bots:  ${sitemapAudit.robots?.aiBotsAllowedCount ?? 0}/${AI_BOTS.length} allowed`,
  ];
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.mcp) {
    startMcpStdioServer();
    return;
  }

  if (args.mcpConfig !== null) {
    try {
      const config = buildMcpConfig(args.mcpConfig, PACKAGE_NAME);
      console.log(JSON.stringify(config, null, 2));
      return;
    } catch (err) {
      console.error(err?.message || String(err));
      process.exit(1);
    }
  }

  if (args.verifyKey) {
    const resolvedOrgId = resolvePolarOrgId(args.orgId);
    const resolvedBenefitId = resolvePolarBenefitId(args.benefitId);
    const validation = await validatePolarLicenseKey({
      key: args.proKey,
      organizationId: resolvedOrgId,
      benefitId: resolvedBenefitId,
    });
    const meta = {
      packageName: PACKAGE_NAME,
      version: CLI_VERSION,
      orgIdConfigured: Boolean(resolvedOrgId),
      benefitIdConfigured: Boolean(resolvedBenefitId),
      secret: args.proKey,
    };
    if (args.json) {
      console.log(JSON.stringify(buildVerifyKeyPayload(validation, meta), null, 2));
    } else {
      console.log(formatVerifyKeySummary(validation, meta));
    }
    process.exit(validation.valid ? 0 : 2);
  }

  if (args.help || (!args.url && !args.batch)) {
    printHelp();
    process.exit(args.help ? 0 : 1);
  }

  const wantsPro = Boolean(
    args.batch ||
      args.fromSitemap ||
      args.outHtml ||
      args.outLlms ||
      args.outCsv ||
      args.outRobots ||
      args.packDir
  );
  let isPro = false;

  if (wantsPro || args.proKey) {
    const validation = await validatePolarLicenseKey({
      key: args.proKey,
      organizationId: resolvePolarOrgId(args.orgId),
      benefitId: resolvePolarBenefitId(args.benefitId),
    });
    isPro = validation.valid;
    if (wantsPro && !isPro) {
      const links = getConfiguredLaunchLinks();
      console.error(
        `Pro feature requested (--from-sitemap, --batch, --out-html, --out-csv, --out-llms, --out-robots, or --pack-dir), but Pro license validation failed: ${validation.message}`
      );
      console.error(
        'Download the USD 19 offline Pro bundle at https://tlonai.gumroad.com/l/geo-seo-audit-pro. The paid offline bundle is unlocked without a key.'
      );
      process.exit(2);
    }
  }

  if (args.fromSitemap) {
    if (!args.url) {
      console.error('Missing URL argument for --from-sitemap.');
      process.exit(1);
    }
    const sitemapAudit = await auditSitemapSite(args.url, {
      maxPages: args.maxPages,
      concurrency: args.concurrency ?? 3,
      timeoutMs: args.timeoutMs,
    });

    if (!sitemapAudit.error) {
      if (args.outCsv) {
        const csvContent = generateSitemapCsv(sitemapAudit);
        await fs.mkdir(path.dirname(path.resolve(args.outCsv)), { recursive: true });
        await fs.writeFile(args.outCsv, csvContent, 'utf8');
      }
      if (args.outHtml) {
        const htmlContent = generateSitemapHtmlReport(sitemapAudit, {
          lang: args.lang,
          brand: args.brand,
        });
        await fs.mkdir(path.dirname(path.resolve(args.outHtml)), { recursive: true });
        await fs.writeFile(args.outHtml, htmlContent, 'utf8');
      }
      if (args.outMd) {
        const mdContent = generateSitemapMarkdownReport(sitemapAudit, {
          lang: args.lang,
          brand: args.brand,
        });
        await fs.mkdir(path.dirname(path.resolve(args.outMd)), { recursive: true });
        await fs.writeFile(args.outMd, mdContent, 'utf8');
      }
      if (args.outLlms && sitemapAudit.rootAudit?.html) {
        await fs.mkdir(path.dirname(path.resolve(args.outLlms)), { recursive: true });
        await fs.writeFile(args.outLlms, generateLlmsTxt(sitemapAudit.rootAudit), 'utf8');
      }
      if (args.outRobots && sitemapAudit.rootAudit) {
        await fs.mkdir(path.dirname(path.resolve(args.outRobots)), { recursive: true });
        await fs.writeFile(args.outRobots, generateRobotsAiPatch(sitemapAudit.rootAudit), 'utf8');
      }
      if (args.packDir && sitemapAudit.rootAudit?.html) {
        const packRoot = path.resolve(args.packDir);
        await fs.mkdir(packRoot, { recursive: true });
        await Promise.all([
          fs.writeFile(
            path.join(packRoot, 'sitemap-report.html'),
            generateSitemapHtmlReport(sitemapAudit, { lang: args.lang, brand: args.brand }),
            'utf8'
          ),
          fs.writeFile(
            path.join(packRoot, 'sitemap-pages.csv'),
            generateSitemapCsv(sitemapAudit),
            'utf8'
          ),
          fs.writeFile(
            path.join(packRoot, 'sitemap-summary.md'),
            generateSitemapMarkdownReport(sitemapAudit, { lang: args.lang, brand: args.brand }),
            'utf8'
          ),
          fs.writeFile(
            path.join(packRoot, 'llms.txt'),
            generateLlmsTxt(sitemapAudit.rootAudit),
            'utf8'
          ),
          fs.writeFile(
            path.join(packRoot, 'robots-ai-patch.txt'),
            generateRobotsAiPatch(sitemapAudit.rootAudit),
            'utf8'
          ),
        ]);
      }
    }

    if (args.json) {
      console.log(JSON.stringify({ tier: 'pro', ...sitemapAudit }, null, 2));
    } else {
      console.log(formatSitemapTerminalSummary(sitemapAudit));
    }

    const ciCheck = evaluateCiGates(sitemapAudit, {
      failUnder: args.failUnder,
      failOnAiBlock: args.failOnAiBlock,
      mode: 'sitemap',
    });
    if (!ciCheck.passed) {
      for (const msg of ciCheck.failures) {
        console.error(`CI gate failed: ${msg}`);
      }
      process.exit(3);
    }

    if (sitemapAudit.error) {
      process.exit(1);
    }
    return;
  }

  if (args.batch) {
    const raw = await fs.readFile(args.batch, 'utf8');
    const urls = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .slice(0, 250);
    const results = await auditBatch(urls, {
      concurrency: args.concurrency ?? 4,
      timeoutMs: args.timeoutMs,
    });

    if (args.outCsv) {
      const csvContent = generateBatchCsv(results, { lang: args.lang });
      await fs.mkdir(path.dirname(path.resolve(args.outCsv)), { recursive: true });
      await fs.writeFile(args.outCsv, csvContent, 'utf8');
    }
    if (args.outHtml) {
      const htmlContent = generateBatchHtmlReport(results, { lang: args.lang, brandName: args.brand });
      await fs.mkdir(path.dirname(path.resolve(args.outHtml)), { recursive: true });
      await fs.writeFile(args.outHtml, htmlContent, 'utf8');
    }
    if (args.outMd) {
      const mdContent = generateBatchMarkdownReport(results, { lang: args.lang, brandName: args.brand });
      await fs.mkdir(path.dirname(path.resolve(args.outMd)), { recursive: true });
      await fs.writeFile(args.outMd, mdContent, 'utf8');
    }

    if (args.json) {
      console.log(JSON.stringify({ tier: 'pro', count: results.length, results }, null, 2));
    } else {
      for (const r of results) {
        console.log(formatTerminalSummary(r, args.lang, true));
        console.log('');
      }
    }

    const ciCheck = evaluateCiGates(results, {
      failUnder: args.failUnder,
      failOnAiBlock: args.failOnAiBlock,
      mode: 'batch',
    });
    if (!ciCheck.passed) {
      for (const msg of ciCheck.failures) {
        console.error(`CI gate failed: ${msg}`);
      }
      process.exit(3);
    }
    return;
  }

  const audit = await auditSite(args.url, { timeoutMs: args.timeoutMs });

  if (isPro && !audit.error) {
    if (args.outLlms) {
      const llmsContent = generateLlmsTxt(audit);
      await fs.mkdir(path.dirname(path.resolve(args.outLlms)), { recursive: true });
      await fs.writeFile(args.outLlms, llmsContent, 'utf8');
    }
    if (args.outRobots) {
      const robotsContent = generateRobotsAiPatch(audit);
      await fs.mkdir(path.dirname(path.resolve(args.outRobots)), { recursive: true });
      await fs.writeFile(args.outRobots, robotsContent, 'utf8');
    }
    if (args.outHtml) {
      const htmlContent = generateHtmlReport(audit, { lang: args.lang, brandName: args.brand });
      await fs.mkdir(path.dirname(path.resolve(args.outHtml)), { recursive: true });
      await fs.writeFile(args.outHtml, htmlContent, 'utf8');
    }
    if (args.packDir) {
      const packRoot = path.resolve(args.packDir);
      await fs.mkdir(packRoot, { recursive: true });
      await Promise.all([
        fs.writeFile(
          path.join(packRoot, 'report.html'),
          generateHtmlReport(audit, { lang: args.lang, brandName: args.brand }),
          'utf8'
        ),
        fs.writeFile(path.join(packRoot, 'llms.txt'), generateLlmsTxt(audit), 'utf8'),
        fs.writeFile(path.join(packRoot, 'robots-ai-patch.txt'), generateRobotsAiPatch(audit), 'utf8'),
        fs.writeFile(
          path.join(packRoot, 'DELIVERY_NOTES.txt'),
          generateClientDeliveryReadme(audit, { lang: args.lang, brandName: args.brand }),
          'utf8'
        ),
      ]);
    }
  }

  if (args.outMd && !audit.error) {
    const mdContent = generateMarkdownReport(audit, { lang: args.lang, brandName: args.brand });
    await fs.mkdir(path.dirname(path.resolve(args.outMd)), { recursive: true });
    await fs.writeFile(args.outMd, mdContent, 'utf8');
  }

  if (args.json) {
    const out = {
      tier: isPro ? 'pro' : 'free',
      audit,
      ...(isPro && !audit.error
        ? {
            generatedLlmsTxt: generateLlmsTxt(audit),
            generatedRobotsPatch: generateRobotsAiPatch(audit),
          }
        : {}),
    };
    console.log(JSON.stringify(out, null, 2));
  } else {
    console.log(formatTerminalSummary(audit, args.lang, isPro));
  }

  const ciCheck = evaluateCiGates(audit, {
    failUnder: args.failUnder,
    failOnAiBlock: args.failOnAiBlock,
    mode: 'single',
  });
  if (!ciCheck.passed) {
    for (const msg of ciCheck.failures) {
      console.error(`CI gate failed: ${msg}`);
    }
    process.exit(3);
  }

  if (audit.error) {
    process.exit(1);
  }
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isDirectRun()) {
  main().catch((err) => {
    console.error(`Fatal error: ${err?.message || err}`);
    process.exit(1);
  });
}
