import readline from 'node:readline';
import { auditSite, auditSitemapSite } from './auditor.js';
import { getConfiguredLaunchLinks, LAUNCH_CONFIG, resolvePolarOrgId } from './config.js';
import { generateLlmsTxt, generateRobotsAiPatch } from './generators.js';
import { validatePolarLicenseKey } from './license.js';

export const MCP_PROTOCOL_VERSION = '2024-11-05';
export const SERVER_INFO = {
  name: 'geo-seo-audit',
  version: '0.4.3',
};

// Upgrade copy for audit_site_geo_seo. configure-launch.js rewrites these three constants per launch mode.
const AUDIT_PRO_NOTE =
  'Pro Offline + Fix-Pack Generator (up to 250 sitemap URLs, white-label HTML/CSV reports, ready-to-upload llms.txt + JSON-LD fix-pack, no license key needed): USD 19 one-time instant download at https://tlonai.gumroad.com/l/geo-seo-audit-pro';
const AUDIT_USDC_NOTE = 'Or pay 25 USDC on Base (wallet 0x211b94e1569c80B6ECDa09F564de9C7250725361) at';
const AUDIT_MP_NOTE = 'Mexico (Fix Pack MXN 499 IVA incluido): https://mpago.li/21ELagN';

export function buildAuditUpgradeNote(launchConfig = LAUNCH_CONFIG) {
  const links = getConfiguredLaunchLinks(launchConfig);
  const parts = [AUDIT_PRO_NOTE];
  if (links.polarCheckoutUrl) parts.push(`Get Pro: ${links.polarCheckoutUrl}`);
  if (AUDIT_USDC_NOTE) {
    parts.push(links.websiteUrl ? `${AUDIT_USDC_NOTE}: ${links.websiteUrl}#usdc-base` : AUDIT_USDC_NOTE);
  }
  if (AUDIT_MP_NOTE) parts.push(AUDIT_MP_NOTE);
  if (links.websiteUrl) parts.push(`Docs & benchmarks: ${links.websiteUrl}`);
  return parts.join(' ');
}

export const MCP_TOOLS = [
  {
    name: 'audit_site_geo_seo',
    description:
      'Audit a single public website over plain HTTP for AI Search (GEO), /llms.txt compliance, AI-crawler /robots.txt matrix, /sitemap.xml, JSON-LD structured data, and Technical SEO scores (Free tier).',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Public website URL or domain to audit (for example stripe.com or https://example.com).',
        },
        timeoutMs: {
          type: 'integer',
          description: 'Optional HTTP timeout in milliseconds (default 12000).',
          minimum: 2000,
          maximum: 30000,
        },
      },
      required: ['url'],
    },
  },
  {
    name: 'generate_llms_txt',
    description:
      'Generate an llmstxt.org-compliant /llms.txt file and /robots.txt AI-crawler patch from real fetched site data. Full Pro output is included in the USD 19 offline bundle at https://tlonai.gumroad.com/l/geo-seo-audit-pro.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Public website URL or domain.',
        },
        proKey: {
          type: 'string',
          description: 'Optional Pro license key (the paid offline bundle needs no key).',
        },
        organizationId: {
          type: 'string',
          description: 'Optional Pro license organization UUID (defaults to POLAR_ORG_ID env var).',
        },
        benefitId: {
          type: 'string',
          description: 'Optional Pro license product benefit UUIDv4 override for license validation.',
        },
      },
      required: ['url'],
    },
  },
  {
    name: 'audit_sitemap_geo_seo',
    description:
      'Discover and audit same-origin pages from /sitemap.xml (or sitemapindex) for duplicate titles/meta descriptions, missing H1/canonical/JSON-LD, non-200 links, and slow pages. Free for up to 3 pages; up to 250 pages in the USD 19 offline bundle at https://tlonai.gumroad.com/l/geo-seo-audit-pro.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Public website URL or domain whose sitemap should be audited (for example https://example.com).',
        },
        maxPages: {
          type: 'integer',
          description: 'Maximum same-origin sitemap pages to audit (1 to 3 free, up to 250 with a Pro key; default 3).',
          minimum: 1,
          maximum: 250,
          default: 3,
        },
        proKey: {
          type: 'string',
          description: 'Optional Pro license key (GEO-*). The free CLI and MCP server need no key.',
        },
        organizationId: {
          type: 'string',
          description: 'Optional Pro license organization UUID (defaults to POLAR_ORG_ID env or stamped config).',
        },
        benefitId: {
          type: 'string',
          description: 'Optional Pro license product benefit UUIDv4 override for license validation.',
        },
        timeoutMs: {
          type: 'integer',
          description: 'Optional HTTP timeout in milliseconds per request (default 12000).',
          minimum: 2000,
          maximum: 30000,
          default: 12000,
        },
      },
      required: ['url'],
    },
  },
];

export async function handleMcpRequest(message, deps = {}) {
  const {
    auditSiteFn = auditSite,
    auditSitemapSiteFn = auditSitemapSite,
    validateLicenseFn = validatePolarLicenseKey,
    launchConfig = LAUNCH_CONFIG,
  } = deps;

  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
    return {
      jsonrpc: '2.0',
      id: message?.id ?? null,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
    };
  }

  const { id, method, params } = message;

  // Notifications have no id and require no response
  if (method === 'notifications/initialized' || id === undefined) {
    return null;
  }

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: {},
        },
        serverInfo: SERVER_INFO,
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: MCP_TOOLS,
      },
    };
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const args = params?.arguments || {};

    try {
      if (toolName === 'audit_site_geo_seo') {
        if (!args.url) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: 'Missing required argument: url' }],
            },
          };
        }
        const audit = await auditSiteFn(args.url, {
          timeoutMs: args.timeoutMs || 12000,
        });
        const auditPayload = audit.error ? audit : { ...audit, upgradeNote: buildAuditUpgradeNote(launchConfig) };
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: Boolean(audit.error),
            content: [{ type: 'text', text: JSON.stringify(auditPayload, null, 2) }],
          },
        };
      }

      if (toolName === 'generate_llms_txt') {
        if (!args.url) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: 'Missing required argument: url' }],
            },
          };
        }

        let licenseInfo = { valid: false, tier: 'free', reason: 'no_key_provided' };
        if (args.proKey) {
          const resolvedOrgId = resolvePolarOrgId(args.organizationId, process.env, launchConfig);
          licenseInfo = await validateLicenseFn({
            key: args.proKey,
            organizationId: resolvedOrgId,
            benefitId: args.benefitId,
            apiBaseUrl: process.env.POLAR_API_BASE_URL,
            launchConfig,
          });
        }

        const audit = await auditSiteFn(args.url, { timeoutMs: 12000 });
        if (audit.error) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: JSON.stringify({ error: audit.error, url: audit.url }, null, 2) }],
            },
          };
        }

        const fullLlmsTxt = generateLlmsTxt(audit);
        const robotsPatch = generateRobotsAiPatch(audit);
        const links = getConfiguredLaunchLinks(launchConfig);
        const supportEmail = links.supportEmail;
        const usdcUrl = links.websiteUrl ? `${links.websiteUrl}#usdc-base` : 'the #usdc-base section of our website';
        const upgradeParts = [
          supportEmail
            ? `Pro Offline + Fix-Pack Generator: USD 19 one-time payment, instant download at https://tlonai.gumroad.com/l/geo-seo-audit-pro (cards and PayPal worldwide). Done-for-you AI-Search Fix Pack (we write your llms.txt, structured data and Open Graph tags): 25 USDC on Base, self-serve at ${usdcUrl} (wallet 0x211b94e1569c80B6ECDa09F564de9C7250725361). Mexico or email option (MXN 499 IVA incluido): write to ${supportEmail} (mailto:${supportEmail}).`
            : `Pro Offline + Fix-Pack Generator: USD 19 one-time payment, instant download at https://tlonai.gumroad.com/l/geo-seo-audit-pro (cards and PayPal worldwide). Done-for-you AI-Search Fix Pack (we write your llms.txt, structured data and Open Graph tags): 25 USDC on Base, self-serve at ${usdcUrl} (wallet 0x211b94e1569c80B6ECDa09F564de9C7250725361). Mexico or email option (MXN 499 IVA incluido): contact support by email.`,
        ];
        if (links.websiteUrl) upgradeParts.push(`Docs & samples: ${links.websiteUrl}`);

        const payload = licenseInfo.valid
          ? {
              tier: 'pro',
              domain: audit.domain,
              geoScore: audit.geoScore,
              seoScore: audit.seoScore,
              llmsTxt: fullLlmsTxt,
              robotsAiPatch: robotsPatch,
            }
          : {
              tier: 'free_preview',
              licenseReason: licenseInfo.reason,
              domain: audit.domain,
              geoScore: audit.geoScore,
              seoScore: audit.seoScore,
              llmsTxtPreview: fullLlmsTxt.split('\n').slice(0, 8).join('\n'),
              robotsAiPatch: robotsPatch,
              upgradeNote: upgradeParts.join(' '),
            };

        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: false,
            content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
          },
        };
      }

      if (toolName === 'audit_sitemap_geo_seo') {
        if (!args.url) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: JSON.stringify({ error: 'Missing required argument: url' }, null, 2) }],
            },
          };
        }

        const requestedMaxPages = args.maxPages === undefined || args.maxPages === null ? 3 : Number(args.maxPages);
        if (!Number.isInteger(requestedMaxPages) || requestedMaxPages < 1 || requestedMaxPages > 250) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({ error: 'maxPages must be an integer between 1 and 250.' }, null, 2),
                },
              ],
            },
          };
        }

        let licenseInfo = { valid: false, tier: 'free', reason: 'no_key_provided', message: null };
        if (args.proKey) {
          const resolvedOrgId = resolvePolarOrgId(args.organizationId, process.env, launchConfig);
          licenseInfo = await validateLicenseFn({
            key: args.proKey,
            organizationId: resolvedOrgId,
            benefitId: args.benefitId,
            apiBaseUrl: process.env.POLAR_API_BASE_URL,
            launchConfig,
          });
        }

        const isPro = licenseInfo.valid === true;
        const links = getConfiguredLaunchLinks(launchConfig);
        const supportEmail = links.supportEmail;
        const usdcUrl = links.websiteUrl ? `${links.websiteUrl}#usdc-base` : 'the #usdc-base section of our website';

        if (requestedMaxPages > 3 && !isPro) {
          const upgradeParts = [
            supportEmail
              ? `Pro Offline + Fix-Pack Generator: USD 19 one-time payment, instant download at https://tlonai.gumroad.com/l/geo-seo-audit-pro (cards and PayPal worldwide). Done-for-you AI-Search Fix Pack (we write your llms.txt, structured data and Open Graph tags): 25 USDC on Base, self-serve at ${usdcUrl} (wallet 0x211b94e1569c80B6ECDa09F564de9C7250725361). Mexico or email option (MXN 499 IVA incluido): write to ${supportEmail} (mailto:${supportEmail}).`
              : `Pro Offline + Fix-Pack Generator: USD 19 one-time payment, instant download at https://tlonai.gumroad.com/l/geo-seo-audit-pro (cards and PayPal worldwide). Done-for-you AI-Search Fix Pack (we write your llms.txt, structured data and Open Graph tags): 25 USDC on Base, self-serve at ${usdcUrl} (wallet 0x211b94e1569c80B6ECDa09F564de9C7250725361). Mexico or email option (MXN 499 IVA incluido): contact support by email.`,
          ];
          if (links.websiteUrl) upgradeParts.push(`Docs & samples: ${links.websiteUrl}`);

          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      error:
                        'audit_sitemap_geo_seo is free for up to 3 sitemap pages. The USD 19 offline Pro bundle at https://tlonai.gumroad.com/l/geo-seo-audit-pro audits up to 250 pages.',
                      tier: 'free',
                      licenseReason: licenseInfo.reason || 'no_key_provided',
                      licenseMessage: licenseInfo.message || null,
                      upgradeNote: upgradeParts.join(' '),
                      polarCheckoutUrl: links.polarCheckoutUrl || null,
                      websiteUrl: links.websiteUrl || null,
                    },
                    null,
                    2
                  ),
                },
              ],
            },
          };
        }

        const sitemapAudit = await auditSitemapSiteFn(args.url, {
          maxPages: requestedMaxPages,
          timeoutMs: args.timeoutMs || 12000,
        });

        const payload = {
          tier: isPro ? 'pro' : 'free',
          ...sitemapAudit,
        };

        const pagesDiscovered =
          sitemapAudit?.summary?.pagesDiscovered ?? sitemapAudit?.sitemapDiscovery?.totalDiscovered ?? 0;

        if (!isPro && !sitemapAudit.error && pagesDiscovered > 3) {
          const upgradeParts = [
            `Sitemap discovery found ${pagesDiscovered} URLs (Free tier audited ${sitemapAudit?.summary?.pagesAudited ?? requestedMaxPages}). ${supportEmail ? `Pro Offline + Fix-Pack Generator: USD 19 one-time payment, instant download at https://tlonai.gumroad.com/l/geo-seo-audit-pro (cards and PayPal worldwide). Done-for-you AI-Search Fix Pack (we write your llms.txt, structured data and Open Graph tags): 25 USDC on Base, self-serve at ${usdcUrl} (wallet 0x211b94e1569c80B6ECDa09F564de9C7250725361). Mexico or email option (MXN 499 IVA incluido): write to ${supportEmail} (mailto:${supportEmail}).` : `Pro Offline + Fix-Pack Generator: USD 19 one-time payment, instant download at https://tlonai.gumroad.com/l/geo-seo-audit-pro (cards and PayPal worldwide). Done-for-you AI-Search Fix Pack (we write your llms.txt, structured data and Open Graph tags): 25 USDC on Base, self-serve at ${usdcUrl} (wallet 0x211b94e1569c80B6ECDa09F564de9C7250725361). Mexico or email option (MXN 499 IVA incluido): contact support by email.`}`,
          ];
          if (links.websiteUrl) upgradeParts.push(`Docs & samples: ${links.websiteUrl}`);
          payload.upgradeNote = upgradeParts.join(' ');
          payload.polarCheckoutUrl = links.polarCheckoutUrl || null;
          payload.websiteUrl = links.websiteUrl || null;
        }

        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: Boolean(sitemapAudit.error),
            content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown tool: ${toolName}` },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `Tool execution failed: ${err?.message || err}` }],
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

export function startMcpStdioServer(deps = {}) {
  const input = deps.input || process.stdin;
  const output = deps.output || process.stdout;
  const rl = readline.createInterface({ input, crlfDelay: Infinity });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      const parseErr = {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON' },
      };
      output.write(`${JSON.stringify(parseErr)}\n`);
      return;
    }

    const res = await handleMcpRequest(req, deps);
    if (res !== null) {
      output.write(`${JSON.stringify(res)}\n`);
    }
  });

  return rl;
}
