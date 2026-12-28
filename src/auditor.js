import * as cheerio from 'cheerio';

export const AI_BOTS = [
  'GPTBot',
  'OAI-SearchBot',
  'ClaudeBot',
  'PerplexityBot',
  'Google-Extended',
  'CCBot',
];

export const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (compatible; geo-seo-audit/0.4; +https://aitlon.studio/geo-seo-audit)';

const RICH_JSONLD_TYPES = new Set([
  'Organization',
  'WebSite',
  'WebPage',
  'Product',
  'SoftwareApplication',
  'FAQPage',
  'Article',
  'BlogPosting',
  'NewsArticle',
  'LocalBusiness',
  'Store',
  'Corporation',
  'BreadcrumbList',
]);

const SKIP_LINK_EXT =
  /\.(png|jpe?g|gif|svg|webp|ico|css|js|mjs|woff2?|ttf|eot|pdf|zip|mp4|mp3|xml|json)$/i;

export function normalizeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error('URL must be a non-empty string');
  }
  const trimmed = rawUrl.trim();
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const withScheme = hasScheme ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  return parsed.toString();
}

function extractCharset(contentType = '') {
  const match = String(contentType || '').match(/charset\s*=\s*["']?([^"';\s]+)/i);
  if (!match) return 'utf-8';
  const raw = match[1].trim().toLowerCase();
  if (raw === 'iso-8859-1' || raw === 'latin1' || raw === 'latin-1') return 'windows-1252';
  return raw;
}

function decodeBuffer(buffer, contentType = '') {
  const charset = extractCharset(contentType);
  if (charset === 'utf-8' || charset === 'utf8') {
    return buffer.toString('utf8');
  }
  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    return buffer.toString('utf8');
  }
}

async function readTextBounded(response, maxBytes, contentType = '') {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const ab = typeof response.arrayBuffer === 'function' ? await response.arrayBuffer() : null;
    if (ab) {
      const fullBuf = Buffer.from(ab);
      const truncated = fullBuf.byteLength > maxBytes;
      const sliced = truncated ? fullBuf.subarray(0, maxBytes) : fullBuf;
      return { text: decodeBuffer(sliced, contentType), truncated, bytesRead: sliced.byteLength };
    }
    const text = await response.text();
    const truncated = Buffer.byteLength(text, 'utf8') > maxBytes;
    return { text: truncated ? text.slice(0, maxBytes) : text, truncated, bytesRead: Math.min(Buffer.byteLength(text, 'utf8'), maxBytes) };
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
  const merged = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return { text: decodeBuffer(merged, contentType), truncated, bytesRead: total };
}

export async function fetchPlainHttp(url, options = {}) {
  const {
    timeoutMs = 12000,
    maxBytes = 512000,
    userAgent = DEFAULT_USER_AGENT,
    fetchImpl = fetch,
    accept = '*/*',
  } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs);
  const start = performance.now();

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': userAgent,
        Accept: accept,
        'Accept-Language': 'en-US,en;q=0.9,es-MX;q=0.8',
      },
    });
    const contentType = res.headers.get('content-type') || '';
    const { text, truncated, bytesRead } = await readTextBounded(res, maxBytes, contentType);
    const latencyMs = Math.round(performance.now() - start);
    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.url || url,
      contentType,
      text,
      truncated,
      bytesRead,
      latencyMs,
      error: null,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    const message = err?.name === 'AbortError' || String(err?.message || '').includes('Timeout')
      ? `Request timed out after ${timeoutMs}ms`
      : String(err?.message || err);
    return {
      ok: false,
      status: 0,
      finalUrl: url,
      contentType: '',
      text: '',
      truncated: false,
      bytesRead: 0,
      latencyMs,
      error: message,
    };
  } finally {
    clearTimeout(timer);
  }
}

function matchesRootPath(pattern) {
  if (pattern === undefined || pattern === null) return false;
  const p = pattern.trim();
  if (p === '') return false;
  if (p === '/' || p === '/*' || p === '*') return true;
  if (p === '/$') return true;
  return false;
}

function evaluateRulesForRoot(rules) {
  let bestAllowLen = -1;
  let bestDisallowLen = -1;

  for (const rule of rules) {
    if (rule.type === 'disallow' && rule.path === '') {
      // Empty Disallow grants allow-all with precedence 0 if nothing else overrides
      if (bestAllowLen < 0) bestAllowLen = 0;
      continue;
    }
    if (!matchesRootPath(rule.path)) continue;
    const len = rule.path.length;
    if (rule.type === 'allow') {
      if (len > bestAllowLen) bestAllowLen = len;
    } else if (rule.type === 'disallow') {
      if (len > bestDisallowLen) bestDisallowLen = len;
    }
  }

  if (bestAllowLen < 0 && bestDisallowLen < 0) {
    return { allowed: true, matchedRule: null };
  }
  // Per RFC 9309, longest match wins; on equal length, Allow wins over Disallow.
  if (bestAllowLen >= bestDisallowLen) {
    return { allowed: true, matchedRule: bestAllowLen === 0 ? 'Disallow: (empty)' : 'Allow' };
  }
  return { allowed: false, matchedRule: 'Disallow' };
}

export function parseRobotsTxt(text, bots = AI_BOTS) {
  const groups = [];
  const sitemaps = [];
  let currentGroup = null;
  let seenNonAgentDirective = false;

  const lines = String(text || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const noComment = rawLine.replace(/#.*$/, '').trim();
    if (!noComment) continue;
    const colonIdx = noComment.indexOf(':');
    if (colonIdx === -1) continue;

    const directive = noComment.slice(0, colonIdx).trim().toLowerCase();
    const value = noComment.slice(colonIdx + 1).trim();

    if (directive === 'sitemap') {
      if (value && /^https?:\/\//i.test(value) && !sitemaps.includes(value)) {
        sitemaps.push(value);
      }
      continue;
    }

    if (directive === 'user-agent') {
      if (!currentGroup || seenNonAgentDirective) {
        currentGroup = { agents: [], rules: [] };
        groups.push(currentGroup);
        seenNonAgentDirective = false;
      }
      if (value) {
        currentGroup.agents.push(value.toLowerCase());
      }
      continue;
    }

    if (directive === 'allow' || directive === 'disallow') {
      if (!currentGroup) continue;
      seenNonAgentDirective = true;
      currentGroup.rules.push({ type: directive, path: value });
    } else if (currentGroup) {
      seenNonAgentDirective = true;
    }
  }

  function evaluateBot(botName) {
    const lower = botName.toLowerCase();
    const exactRules = [];
    const wildcardRules = [];

    for (const g of groups) {
      if (g.agents.includes(lower)) {
        exactRules.push(...g.rules);
      } else if (g.agents.includes('*')) {
        wildcardRules.push(...g.rules);
      }
    }

    if (exactRules.length > 0) {
      const res = evaluateRulesForRoot(exactRules);
      return {
        allowed: res.allowed,
        explicit: true,
        matchedAgent: botName,
        status: res.allowed ? 'allowed' : 'disallowed',
      };
    }

    if (wildcardRules.length > 0) {
      const res = evaluateRulesForRoot(wildcardRules);
      return {
        allowed: res.allowed,
        explicit: false,
        matchedAgent: '*',
        status: res.allowed ? 'default_allowed' : 'default_disallowed',
      };
    }

    return {
      allowed: true,
      explicit: false,
      matchedAgent: null,
      status: 'default_allowed',
    };
  }

  const aiBots = {};
  let aiBotsAllowedCount = 0;
  for (const bot of bots) {
    const result = evaluateBot(bot);
    aiBots[bot] = result;
    if (result.allowed) aiBotsAllowedCount += 1;
  }

  const selfAccess = evaluateBot('geo-seo-audit');

  return {
    groupCount: groups.length,
    sitemaps,
    aiBots,
    aiBotsAllowedCount,
    selfAllowed: selfAccess.allowed,
  };
}

function looksLikeHtml(text, contentType = '') {
  if (/text\/html|application\/xhtml/i.test(contentType)) return true;
  const sample = String(text || '').trim().slice(0, 400).toLowerCase();
  if (!sample) return false;
  return (
    sample.startsWith('<!doctype html') ||
    sample.startsWith('<html') ||
    sample.startsWith('<head') ||
    sample.startsWith('<body') ||
    sample.includes('<html')
  );
}

export function parseLlmsTxt(text, contentType = '') {
  const clean = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!clean || looksLikeHtml(clean, contentType)) {
    return {
      present: false,
      isHtmlFallback: looksLikeHtml(clean, contentType),
      specCompliant: false,
      hasH1: false,
      hasBlockquote: false,
      hasH2Sections: false,
      markdownLinkCount: 0,
      lineCount: 0,
      title: null,
      summary: null,
    };
  }

  const h1Match = clean.match(/^#\s+(.+)$/m);
  const quoteMatch = clean.match(/^>\s+(.+)$/m);
  const hasH2Sections = /^##\s+\S/m.test(clean);
  const linkMatches = clean.match(/\[[^\]]+\]\((?:https?:\/\/|\/)[^)]+\)/g) || [];
  const hasH1 = Boolean(h1Match);
  const hasBlockquote = Boolean(quoteMatch);
  const markdownLinkCount = linkMatches.length;

  return {
    present: true,
    isHtmlFallback: false,
    specCompliant: hasH1 && hasBlockquote && hasH2Sections && markdownLinkCount > 0,
    hasH1,
    hasBlockquote,
    hasH2Sections,
    markdownLinkCount,
    lineCount: clean.split(/\r?\n/).length,
    title: h1Match ? h1Match[1].trim() : null,
    summary: quoteMatch ? quoteMatch[1].trim() : null,
  };
}

function decodeXmlEntities(text) {
  return String(text || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'");
}

export function parseSitemapLocations(xmlText, contentType = '') {
  const clean = String(xmlText || '').replace(/^\uFEFF/, '').trim();
  if (!clean || looksLikeHtml(clean, contentType)) {
    return {
      validXml: false,
      isUrlset: false,
      isSitemapIndex: false,
      locs: [],
    };
  }

  const isUrlset = /<(?:\w+:)?urlset\b/i.test(clean);
  const isSitemapIndex = /<(?:\w+:)?sitemapindex\b/i.test(clean);
  if (!isUrlset && !isSitemapIndex) {
    return {
      validXml: false,
      isUrlset: false,
      isSitemapIndex: false,
      locs: [],
    };
  }

  const locRegex = /<(?:\w+:)?loc\b[^>]*>([\s\S]*?)<\/(?:\w+:)?loc>/gi;
  const locs = [];
  let match;
  while ((match = locRegex.exec(clean)) !== null) {
    let raw = match[1].trim();
    const cdataMatch = raw.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i);
    if (cdataMatch) {
      raw = cdataMatch[1].trim();
    }
    const decoded = decodeXmlEntities(raw).trim();
    if (decoded && /^https?:\/\//i.test(decoded)) {
      locs.push(decoded);
    }
  }

  return {
    validXml: true,
    isUrlset,
    isSitemapIndex,
    locs,
  };
}

export function parseSitemapXml(text, contentType = '') {
  const clean = String(text || '').trim();
  if (!clean || looksLikeHtml(clean, contentType)) {
    return {
      reachable: false,
      validXml: false,
      isSitemapIndex: false,
      urlCountSampled: 0,
      sampleUrls: [],
    };
  }

  const parsed = parseSitemapLocations(clean, contentType);
  if (!parsed.validXml) {
    return {
      reachable: true,
      validXml: false,
      isSitemapIndex: false,
      urlCountSampled: 0,
      sampleUrls: [],
    };
  }

  return {
    reachable: true,
    validXml: true,
    isSitemapIndex: parsed.isSitemapIndex,
    urlCountSampled: parsed.locs.length,
    sampleUrls: parsed.locs.slice(0, 10),
  };
}

function collectJsonLdTypes(node, typesSet) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdTypes(item, typesSet);
    return;
  }
  const t = node['@type'];
  if (typeof t === 'string' && t.trim()) {
    typesSet.add(t.trim());
  } else if (Array.isArray(t)) {
    for (const item of t) {
      if (typeof item === 'string' && item.trim()) typesSet.add(item.trim());
    }
  }
  if (Array.isArray(node['@graph'])) {
    collectJsonLdTypes(node['@graph'], typesSet);
  }
}

export function extractHtmlSignals(html, finalUrl) {
  const $ = cheerio.load(String(html || ''));
  const originUrl = new URL(finalUrl);

  const title = $('title').first().text().replace(/\s+/g, ' ').trim();
  const metaDescription =
    $('meta[name="description"]').attr('content')?.replace(/\s+/g, ' ').trim() ||
    $('meta[name="Description"]').attr('content')?.replace(/\s+/g, ' ').trim() ||
    '';
  const canonical = $('link[rel="canonical"]').attr('href')?.trim() || '';
  const lang = $('html').attr('lang')?.trim() || '';
  const robotsMeta = $('meta[name="robots"]').attr('content')?.trim() || '';
  const viewport = $('meta[name="viewport"]').attr('content')?.trim() || '';

  const h1Elements = $('h1');
  const h1Texts = [];
  h1Elements.each((_, el) => {
    const txt = $(el).text().replace(/\s+/g, ' ').trim();
    if (txt && h1Texts.length < 3) h1Texts.push(txt);
  });
  const h1Count = h1Elements.length;
  const h2Count = $('h2').length;

  const openGraph = {
    title: $('meta[property="og:title"]').attr('content')?.trim() || '',
    description: $('meta[property="og:description"]').attr('content')?.trim() || '',
    image: $('meta[property="og:image"]').attr('content')?.trim() || '',
    type: $('meta[property="og:type"]').attr('content')?.trim() || '',
    url: $('meta[property="og:url"]').attr('content')?.trim() || '',
  };

  const twitterCard = {
    card:
      $('meta[name="twitter:card"]').attr('content')?.trim() ||
      $('meta[property="twitter:card"]').attr('content')?.trim() ||
      '',
    title:
      $('meta[name="twitter:title"]').attr('content')?.trim() ||
      $('meta[property="twitter:title"]').attr('content')?.trim() ||
      '',
    description:
      $('meta[name="twitter:description"]').attr('content')?.trim() ||
      $('meta[property="twitter:description"]').attr('content')?.trim() ||
      '',
  };

  const jsonLdTypesSet = new Set();
  const jsonLdErrors = [];
  let jsonLdCount = 0;
  let jsonLdValidCount = 0;
  let jsonLdInvalidCount = 0;

  $('script[type="application/ld+json"]').each((idx, el) => {
    jsonLdCount += 1;
    const raw = $(el).html() || $(el).text() || '';
    const cleaned = raw.trim().replace(/^<!--/, '').replace(/-->$/, '').trim();
    if (!cleaned) {
      jsonLdInvalidCount += 1;
      jsonLdErrors.push(`Block #${idx + 1}: empty script`);
      return;
    }
    try {
      const parsed = JSON.parse(cleaned);
      jsonLdValidCount += 1;
      collectJsonLdTypes(parsed, jsonLdTypesSet);
    } catch (err) {
      jsonLdInvalidCount += 1;
      jsonLdErrors.push(`Block #${idx + 1}: ${err.message}`);
    }
  });

  const seenPaths = new Set(['/']);
  const internalLinks = [];
  const pushLinksFrom = (selector) => {
    $(selector).each((_, el) => {
      if (internalLinks.length >= 25) return false;
      const href = $(el).attr('href')?.trim();
      if (!href || href.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(href)) return;
      let resolved;
      try {
        resolved = new URL(href, finalUrl);
      } catch {
        return;
      }
      if (resolved.origin !== originUrl.origin) return;
      if (SKIP_LINK_EXT.test(resolved.pathname)) return;
      const normPath = resolved.pathname.replace(/\/+$/, '') || '/';
      if (seenPaths.has(normPath)) return;
      const text = $(el).text().replace(/\s+/g, ' ').trim();
      if (!text || text.length < 2 || text.length > 80) return;
      seenPaths.add(normPath);
      internalLinks.push({
        url: `${resolved.origin}${resolved.pathname}`,
        text,
        path: normPath,
      });
    });
  };

  pushLinksFrom('header a[href], nav a[href]');
  pushLinksFrom('main a[href], a[href]');

  return {
    title,
    titleLength: title.length,
    metaDescription,
    metaDescriptionLength: metaDescription.length,
    canonical,
    lang,
    robotsMeta,
    viewport,
    h1Count,
    h1Texts,
    h2Count,
    openGraph,
    twitterCard,
    jsonLd: {
      count: jsonLdCount,
      validCount: jsonLdValidCount,
      invalidCount: jsonLdInvalidCount,
      types: Array.from(jsonLdTypesSet),
      errors: jsonLdErrors,
    },
    internalLinks,
  };
}

export function computeScores(auditData) {
  const { html, robots, sitemap, llmsTxt, llmsFullTxt } = auditData;
  const issues = [];
  const recommendations = [];

  let geoScore = 0;
  let seoScore = 0;

  // --- GEO Score (0 - 100) ---
  if (llmsTxt.present) {
    geoScore += 20;
    if (llmsTxt.specCompliant) {
      geoScore += 10;
    } else {
      issues.push({
        severity: 'medium',
        category: 'geo',
        code: 'LLMS_TXT_NON_COMPLIANT',
        message: '/llms.txt exists but does not match full llmstxt.org structure (# title, > summary, ## sections with Markdown links).',
        messageEs: '/llms.txt existe pero no cumple completamente la estructura llmstxt.org (# titulo, > resumen, secciones ## con enlaces Markdown).',
      });
      recommendations.push({
        priority: 'medium',
        category: 'geo',
        en: 'Format /llms.txt with an H1 site title, blockquote summary, H2 sections, and Markdown links to key pages.',
        es: 'Formatea /llms.txt con un titulo H1, resumen en cita (>), secciones H2 y enlaces Markdown a tus paginas clave.',
      });
    }
  } else {
    issues.push({
      severity: 'high',
      category: 'geo',
      code: 'MISSING_LLMS_TXT',
      message: 'No /llms.txt file found at site root.',
      messageEs: 'No se encontro el archivo /llms.txt en la raiz del sitio.',
    });
    recommendations.push({
      priority: 'high',
      category: 'geo',
      en: 'Publish /llms.txt at the domain root using the generated draft so AI assistants discover your core pages cleanly.',
      es: 'Publica /llms.txt en la raiz del dominio usando el borrador generado para que los asistentes de IA entiendan tu sitio.',
    });
  }

  if (llmsFullTxt.present) {
    geoScore += 10;
  } else {
    recommendations.push({
      priority: 'low',
      category: 'geo',
      en: 'Optionally publish /llms-full.txt with expanded Markdown product/docs context for LLM ingestion.',
      es: 'Opcionalmente publica /llms-full.txt con contexto ampliado en Markdown para modelos de IA.',
    });
  }

  // AI crawlers in robots.txt (max 30 points: 5 per allowed AI bot)
  const allowedCount = robots.aiBotsAllowedCount ?? AI_BOTS.length;
  geoScore += Math.min(30, allowedCount * 5);
  const blockedBots = AI_BOTS.filter((b) => robots.aiBots?.[b] && !robots.aiBots[b].allowed);
  if (blockedBots.length > 0) {
    issues.push({
      severity: blockedBots.length >= 3 ? 'high' : 'medium',
      category: 'geo',
      code: 'AI_BOTS_BLOCKED',
      message: `robots.txt disallows ${blockedBots.length} AI crawler(s): ${blockedBots.join(', ')}.`,
      messageEs: `robots.txt bloquea a ${blockedBots.length} rastreador(es) de IA: ${blockedBots.join(', ')}.`,
    });
    recommendations.push({
      priority: 'high',
      category: 'geo',
      en: `Review robots.txt rules for ${blockedBots.join(', ')} and explicitly allow AI search bots you want citing your site.`,
      es: `Revisa las reglas de robots.txt para ${blockedBots.join(', ')} y permite explicitamente los bots de busqueda de IA deseados.`,
    });
  }

  // Structured data JSON-LD for GEO (max 20)
  if (html.jsonLd.validCount > 0) {
    geoScore += 15;
    if (html.jsonLd.types.some((t) => RICH_JSONLD_TYPES.has(t))) {
      geoScore += 5;
    }
  } else {
    issues.push({
      severity: 'high',
      category: 'geo',
      code: 'MISSING_JSON_LD',
      message: 'No valid JSON-LD structured data found on the homepage.',
      messageEs: 'No se encontraron datos estructurados JSON-LD validos en la pagina principal.',
    });
    recommendations.push({
      priority: 'high',
      category: 'geo',
      en: 'Add valid JSON-LD schema (Organization, WebSite, Product or LocalBusiness) to help AI engines identify your brand entities.',
      es: 'Agrega marcado JSON-LD valido (Organization, WebSite, Product o LocalBusiness) para que los motores de IA identifiquen tu marca.',
    });
  }

  if (html.jsonLd.invalidCount > 0) {
    issues.push({
      severity: 'medium',
      category: 'seo',
      code: 'INVALID_JSON_LD',
      message: `${html.jsonLd.invalidCount} JSON-LD script block(s) failed JSON parsing.`,
      messageEs: `${html.jsonLd.invalidCount} bloque(s) de JSON-LD tienen errores de sintaxis JSON.`,
    });
  }

  // Clean semantic HTML identity for LLM extraction (max 10)
  if (html.title) geoScore += 3;
  if (html.metaDescription) geoScore += 3;
  if (html.h1Count === 1) geoScore += 2;
  if (html.lang) geoScore += 2;

  // --- Technical SEO Score (0 - 100) ---
  if (html.titleLength >= 10 && html.titleLength <= 65) {
    seoScore += 15;
  } else if (html.titleLength > 0) {
    seoScore += 8;
    issues.push({
      severity: 'low',
      category: 'seo',
      code: 'TITLE_LENGTH_SUBOPTIMAL',
      message: `Homepage <title> length is ${html.titleLength} chars (recommended 10 to 65).`,
      messageEs: `La longitud de <title> es de ${html.titleLength} caracteres (recomendado: 10 a 65).`,
    });
  } else {
    issues.push({
      severity: 'high',
      category: 'seo',
      code: 'MISSING_TITLE',
      message: 'Homepage is missing a <title> tag.',
      messageEs: 'La pagina principal no tiene etiqueta <title>.',
    });
  }

  if (html.metaDescriptionLength >= 50 && html.metaDescriptionLength <= 165) {
    seoScore += 15;
  } else if (html.metaDescriptionLength > 0) {
    seoScore += 8;
    issues.push({
      severity: 'low',
      category: 'seo',
      code: 'META_DESCRIPTION_LENGTH_SUBOPTIMAL',
      message: `Meta description is ${html.metaDescriptionLength} chars (recommended 50 to 165).`,
      messageEs: `La meta descripcion tiene ${html.metaDescriptionLength} caracteres (recomendado: 50 a 165).`,
    });
  } else {
    issues.push({
      severity: 'high',
      category: 'seo',
      code: 'MISSING_META_DESCRIPTION',
      message: 'Homepage is missing a meta description.',
      messageEs: 'La pagina principal no tiene meta descripcion.',
    });
    recommendations.push({
      priority: 'high',
      category: 'seo',
      en: 'Add a concise 120 to 155 character meta description explaining your offer and target audience.',
      es: 'Agrega una meta descripcion clara de 120 a 155 caracteres explicando tu oferta y clientes.',
    });
  }

  if (html.h1Count === 1) {
    seoScore += 10;
  } else if (html.h1Count > 1) {
    seoScore += 4;
    issues.push({
      severity: 'low',
      category: 'seo',
      code: 'MULTIPLE_H1',
      message: `Found ${html.h1Count} <h1> tags on homepage (best practice is 1).`,
      messageEs: `Se encontraron ${html.h1Count} etiquetas <h1> en la portada (lo ideal es 1).`,
    });
  } else {
    issues.push({
      severity: 'medium',
      category: 'seo',
      code: 'MISSING_H1',
      message: 'No <h1> heading found on the homepage.',
      messageEs: 'No se encontro ningun encabezado <h1> en la pagina principal.',
    });
  }

  if (html.canonical) {
    seoScore += 10;
  } else {
    issues.push({
      severity: 'medium',
      category: 'seo',
      code: 'MISSING_CANONICAL',
      message: 'No <link rel="canonical"> tag found on the homepage.',
      messageEs: 'No se encontro etiqueta <link rel="canonical"> en la pagina principal.',
    });
  }

  if (html.lang) {
    seoScore += 5;
  } else {
    issues.push({
      severity: 'low',
      category: 'seo',
      code: 'MISSING_HTML_LANG',
      message: 'Missing lang attribute on <html> element.',
      messageEs: 'Falta el atributo lang en la etiqueta <html>.',
    });
  }

  if (html.openGraph.title) seoScore += 4;
  if (html.openGraph.description) seoScore += 3;
  if (html.openGraph.image) seoScore += 3;
  if (!html.openGraph.title || !html.openGraph.image) {
    issues.push({
      severity: 'low',
      category: 'seo',
      code: 'INCOMPLETE_OPEN_GRAPH',
      message: 'Open Graph metadata (og:title, og:description, og:image) is incomplete.',
      messageEs: 'Los metadatos Open Graph (og:title, og:description, og:image) estan incompletos.',
    });
  }

  if (html.twitterCard.card) {
    seoScore += 5;
  }

  if (html.jsonLd.validCount > 0) {
    seoScore += 10;
  }

  if (robots.reachable) {
    seoScore += 10;
  } else {
    issues.push({
      severity: 'medium',
      category: 'seo',
      code: 'MISSING_ROBOTS_TXT',
      message: 'No reachable /robots.txt file found.',
      messageEs: 'No se encontro un archivo /robots.txt accesible.',
    });
    recommendations.push({
      priority: 'medium',
      category: 'seo',
      en: 'Add a /robots.txt file declaring explicit AI crawler policies and your XML sitemap URL.',
      es: 'Agrega un archivo /robots.txt declarando reglas explicitas para bots de IA y la URL de tu sitemap XML.',
    });
  }

  if (sitemap.reachable && sitemap.validXml) {
    seoScore += 10;
  } else {
    issues.push({
      severity: 'medium',
      category: 'seo',
      code: 'MISSING_SITEMAP_XML',
      message: 'No valid XML sitemap was reachable at /sitemap.xml or via robots.txt.',
      messageEs: 'No se encontro un sitemap XML valido en /sitemap.xml ni declarado en robots.txt.',
    });
    recommendations.push({
      priority: 'medium',
      category: 'seo',
      en: 'Publish a valid XML sitemap at /sitemap.xml and declare it in /robots.txt.',
      es: 'Publica un sitemap XML valido en /sitemap.xml y declaralo dentro de /robots.txt.',
    });
  }

  const boundedGeo = Math.max(0, Math.min(100, Math.round(geoScore)));
  const boundedSeo = Math.max(0, Math.min(100, Math.round(seoScore)));
  const overallScore = Math.round((boundedGeo + boundedSeo) / 2);

  return {
    geoScore: boundedGeo,
    seoScore: boundedSeo,
    overallScore,
    issues,
    recommendations,
  };
}

function isChallengeInterstitial(res) {
  const sample = String(res.text || '').slice(0, 2500).toLowerCase();
  if (res.status === 403 || res.status === 429 || res.status === 503) {
    if (
      sample.includes('just a moment...') ||
      sample.includes('cf-browser-verification') ||
      sample.includes('attention required! | cloudflare') ||
      sample.includes('captcha')
    ) {
      return true;
    }
  }
  if (res.status === 200) {
    if (
      sample.includes('<title>bot verification</title>') ||
      sample.includes('<title>just a moment...</title>') ||
      sample.includes('cf-browser-verification')
    ) {
      return true;
    }
  }
  return false;
}

export async function auditSite(rawUrl, options = {}) {
  const { timeoutMs = 12000, userAgent = DEFAULT_USER_AGENT, fetchImpl = fetch } = options;
  const startedAt = performance.now();
  const normalizedUrl = normalizeUrl(rawUrl);
  const initialParsed = new URL(normalizedUrl);
  const initialOrigin = initialParsed.origin;

  const baseFetchOpts = { timeoutMs, userAgent, fetchImpl };

  const [homeRes, robotsRes, llmsRes, llmsFullRes, defaultSitemapRes] = await Promise.all([
    fetchPlainHttp(normalizedUrl, {
      ...baseFetchOpts,
      maxBytes: 1200000,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    }),
    fetchPlainHttp(`${initialOrigin}/robots.txt`, { ...baseFetchOpts, maxBytes: 256000, accept: 'text/plain,*/*;q=0.5' }),
    fetchPlainHttp(`${initialOrigin}/llms.txt`, { ...baseFetchOpts, maxBytes: 256000, accept: 'text/markdown,text/plain,*/*;q=0.5' }),
    fetchPlainHttp(`${initialOrigin}/llms-full.txt`, { ...baseFetchOpts, maxBytes: 65536, accept: 'text/markdown,text/plain,*/*;q=0.5' }),
    fetchPlainHttp(`${initialOrigin}/sitemap.xml`, { ...baseFetchOpts, maxBytes: 512000, accept: 'application/xml,text/xml,*/*;q=0.5' }),
  ]);

  let finalOrigin = initialOrigin;
  try {
    finalOrigin = new URL(homeRes.finalUrl).origin;
  } catch {
    // keep initialOrigin
  }
  const domain = new URL(finalOrigin).hostname.replace(/^www\./i, '');

  const homeBlocked = isChallengeInterstitial(homeRes);
  if (!homeRes.ok || homeBlocked) {
    const latencyMs = Math.round(performance.now() - startedAt);
    const errMsg = homeRes.error
      ? homeRes.error
      : homeBlocked
        ? `Blocked by anti-bot challenge (HTTP ${homeRes.status})`
        : `Homepage returned HTTP ${homeRes.status}`;
    return {
      url: normalizedUrl,
      finalUrl: homeRes.finalUrl,
      domain,
      auditedAt: new Date().toISOString(),
      httpStatus: homeRes.status,
      blocked: homeBlocked || homeRes.status === 403 || homeRes.status === 429,
      latencyMs,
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
      error: errMsg,
    };
  }

  // Parse robots.txt
  const robotsReachable = robotsRes.ok && !looksLikeHtml(robotsRes.text, robotsRes.contentType);
  const robotsParsed = robotsReachable
    ? parseRobotsTxt(robotsRes.text)
    : parseRobotsTxt('');
  const robots = {
    url: robotsRes.finalUrl,
    httpStatus: robotsRes.status,
    reachable: robotsReachable,
    ...robotsParsed,
  };

  // Parse sitemap.xml; if default /sitemap.xml failed but robots.txt declared a different sitemap URL, check it
  let sitemapRes = defaultSitemapRes;
  let sitemapParsed = sitemapRes.ok
    ? parseSitemapXml(sitemapRes.text, sitemapRes.contentType)
    : { reachable: false, validXml: false, isSitemapIndex: false, urlCountSampled: 0, sampleUrls: [] };

  if (!sitemapParsed.validXml && robots.sitemaps.length > 0) {
    const altSitemapUrl = robots.sitemaps[0];
    if (altSitemapUrl !== `${initialOrigin}/sitemap.xml`) {
      const altRes = await fetchPlainHttp(altSitemapUrl, {
        ...baseFetchOpts,
        maxBytes: 512000,
        accept: 'application/xml,text/xml,*/*;q=0.5',
      });
      if (altRes.ok) {
        const altParsed = parseSitemapXml(altRes.text, altRes.contentType);
        if (altParsed.validXml) {
          sitemapRes = altRes;
          sitemapParsed = altParsed;
        }
      }
    }
  }

  const sitemap = {
    url: sitemapRes.finalUrl,
    httpStatus: sitemapRes.status,
    truncated: sitemapRes.truncated,
    ...sitemapParsed,
  };

  const llmsTxt = {
    url: llmsRes.finalUrl,
    httpStatus: llmsRes.status,
    ...(llmsRes.ok ? parseLlmsTxt(llmsRes.text, llmsRes.contentType) : {
      present: false,
      isHtmlFallback: false,
      specCompliant: false,
      hasH1: false,
      hasBlockquote: false,
      hasH2Sections: false,
      markdownLinkCount: 0,
      lineCount: 0,
      title: null,
      summary: null,
    }),
  };

  const llmsFullTxt = {
    url: llmsFullRes.finalUrl,
    httpStatus: llmsFullRes.status,
    truncated: llmsFullRes.truncated,
    ...(llmsFullRes.ok ? parseLlmsTxt(llmsFullRes.text, llmsFullRes.contentType) : {
      present: false,
      isHtmlFallback: false,
      specCompliant: false,
      hasH1: false,
      hasBlockquote: false,
      hasH2Sections: false,
      markdownLinkCount: 0,
      lineCount: 0,
      title: null,
      summary: null,
    }),
  };

  const html = extractHtmlSignals(homeRes.text, homeRes.finalUrl);
  const scores = computeScores({ html, robots, sitemap, llmsTxt, llmsFullTxt });
  const latencyMs = Math.round(performance.now() - startedAt);

  return {
    url: normalizedUrl,
    finalUrl: homeRes.finalUrl,
    domain,
    auditedAt: new Date().toISOString(),
    httpStatus: homeRes.status,
    blocked: false,
    latencyMs,
    homepageLatencyMs: homeRes.latencyMs,
    geoScore: scores.geoScore,
    seoScore: scores.seoScore,
    overallScore: scores.overallScore,
    html,
    robots,
    sitemap,
    llmsTxt,
    llmsFullTxt,
    issues: scores.issues,
    recommendations: scores.recommendations,
    error: null,
  };
}

export async function auditBatch(urls, options = {}) {
  const concurrency = Math.max(1, Math.min(5, Number(options.concurrency) || 4));
  const list = Array.from(urls);
  const results = new Array(list.length);
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= list.length) break;
      try {
        results[idx] = await auditSite(list[idx], options);
      } catch (err) {
        results[idx] = {
          url: String(list[idx]),
          finalUrl: String(list[idx]),
          domain: String(list[idx]),
          auditedAt: new Date().toISOString(),
          httpStatus: 0,
          blocked: false,
          latencyMs: 0,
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
          error: String(err?.message || err),
        };
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, list.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function normalizeSameOriginPageUrl(rawUrl, targetOrigin) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.origin !== targetOrigin) return null;
    if (SKIP_LINK_EXT.test(parsed.pathname)) return null;
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeSameOriginSitemapUrl(rawUrl, targetOrigin) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.origin !== targetOrigin) return null;
    if (/\.gz$/i.test(parsed.pathname)) return null;
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function discoverSitemapUrls(baseUrl, options = {}) {
  const {
    maxPages: rawMaxPages = 50,
    maxChildSitemaps: rawMaxChildren = 5,
    timeoutMs = 12000,
    userAgent = DEFAULT_USER_AGENT,
    fetchImpl = fetch,
    robotsSitemaps = null,
    preferredSitemapUrl = null,
  } = options;

  const maxPages = Math.max(1, Math.min(250, Math.floor(Number(rawMaxPages) || 50)));
  const maxChildSitemaps = Math.max(1, Math.min(5, Math.floor(Number(rawMaxChildren) || 5)));
  const normalizedBase = normalizeUrl(baseUrl);
  const targetOrigin = new URL(normalizedBase).origin;
  const baseFetchOpts = {
    timeoutMs,
    userAgent,
    fetchImpl,
    maxBytes: 1500000,
    accept: 'application/xml,text/xml,*/*;q=0.5',
  };

  const candidateSitemaps = [];
  const pushCandidate = (u) => {
    const norm = normalizeSameOriginSitemapUrl(u, targetOrigin);
    if (norm && !candidateSitemaps.includes(norm)) {
      candidateSitemaps.push(norm);
    }
  };

  if (preferredSitemapUrl) pushCandidate(preferredSitemapUrl);
  if (Array.isArray(robotsSitemaps)) {
    for (const sm of robotsSitemaps) pushCandidate(sm);
  }
  pushCandidate(`${targetOrigin}/sitemap.xml`);
  pushCandidate(`${targetOrigin}/sitemap_index.xml`);

  const sitemapsChecked = [];
  const errors = [];
  let rootSitemapUrl = null;
  let rootParsed = null;

  const tryFetchSitemap = async (url) => {
    const res = await fetchPlainHttp(url, baseFetchOpts);
    sitemapsChecked.push(res.finalUrl || url);
    if (!res.ok) {
      errors.push(`Sitemap ${url} failed: ${res.error || `HTTP ${res.status}`}`);
      return null;
    }
    const parsed = parseSitemapLocations(res.text, res.contentType);
    if (!parsed.validXml) {
      errors.push(`Sitemap ${url} is not valid XML urlset or sitemapindex`);
      return null;
    }
    return { url: res.finalUrl || url, parsed };
  };

  for (const cand of candidateSitemaps) {
    const hit = await tryFetchSitemap(cand);
    if (hit) {
      rootSitemapUrl = hit.url;
      rootParsed = hit.parsed;
      break;
    }
  }

  // If no candidate worked and robotsSitemaps wasn't already supplied, check /robots.txt once
  if (!rootParsed && !Array.isArray(robotsSitemaps)) {
    const robotsRes = await fetchPlainHttp(`${targetOrigin}/robots.txt`, {
      timeoutMs,
      userAgent,
      fetchImpl,
      maxBytes: 256000,
      accept: 'text/plain,*/*;q=0.5',
    });
    if (robotsRes.ok && !looksLikeHtml(robotsRes.text, robotsRes.contentType)) {
      const rp = parseRobotsTxt(robotsRes.text);
      for (const sm of rp.sitemaps) {
        const norm = normalizeSameOriginSitemapUrl(sm, targetOrigin);
        if (norm && !sitemapsChecked.includes(norm)) {
          const hit = await tryFetchSitemap(norm);
          if (hit) {
            rootSitemapUrl = hit.url;
            rootParsed = hit.parsed;
            break;
          }
        }
      }
    }
  }

  if (!rootParsed) {
    return {
      origin: targetOrigin,
      sitemapUrl: null,
      sitemapsChecked,
      isSitemapIndex: false,
      childSitemapsChecked: 0,
      totalDiscovered: 0,
      urls: [],
      truncatedByCap: false,
      errors,
    };
  }

  const seenUrls = new Set();
  const discoveredUrls = [];
  let childSitemapsChecked = 0;

  const collectPageLocs = (locs) => {
    for (const loc of locs) {
      const norm = normalizeSameOriginPageUrl(loc, targetOrigin);
      if (!norm || seenUrls.has(norm)) continue;
      seenUrls.add(norm);
      discoveredUrls.push(norm);
    }
  };

  if (rootParsed.isSitemapIndex) {
    const childCandidates = [];
    for (const loc of rootParsed.locs) {
      const normChild = normalizeSameOriginSitemapUrl(loc, targetOrigin);
      if (normChild && !childCandidates.includes(normChild) && normChild !== rootSitemapUrl) {
        childCandidates.push(normChild);
      }
    }
    for (const childUrl of childCandidates.slice(0, maxChildSitemaps)) {
      if (discoveredUrls.length >= maxPages) break;
      childSitemapsChecked += 1;
      const hit = await tryFetchSitemap(childUrl);
      if (hit && hit.parsed.isUrlset) {
        collectPageLocs(hit.parsed.locs);
      }
    }
  } else {
    collectPageLocs(rootParsed.locs);
  }

  const totalDiscovered = discoveredUrls.length;
  const urls = discoveredUrls.slice(0, maxPages);

  return {
    origin: targetOrigin,
    sitemapUrl: rootSitemapUrl,
    sitemapsChecked,
    isSitemapIndex: rootParsed.isSitemapIndex,
    childSitemapsChecked,
    totalDiscovered,
    urls,
    truncatedByCap: totalDiscovered > maxPages,
    errors,
  };
}

export function computePageSeoScore(html) {
  if (!html) return 0;
  let score = 0;
  if (html.titleLength >= 10 && html.titleLength <= 65) score += 20;
  else if (html.titleLength > 0) score += 10;

  if (html.metaDescriptionLength >= 50 && html.metaDescriptionLength <= 165) score += 20;
  else if (html.metaDescriptionLength > 0) score += 10;

  if (html.h1Count === 1) score += 15;
  else if (html.h1Count > 1) score += 7;

  if (html.canonical) score += 15;
  if (html.lang) score += 5;

  if (html.openGraph?.title) score += 4;
  if (html.openGraph?.description) score += 3;
  if (html.openGraph?.image) score += 3;

  if (html.twitterCard?.card) score += 5;
  if ((html.jsonLd?.validCount || 0) > 0) score += 10;

  return Math.max(0, Math.min(100, Math.round(score)));
}

function findDuplicateValues(pages, fieldName) {
  const groups = new Map();
  for (const page of pages) {
    if (!page.ok) continue;
    const raw = String(page[fieldName] || '').trim();
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (!groups.has(key)) {
      groups.set(key, { value: raw, urls: [] });
    }
    groups.get(key).urls.push(page.url);
  }
  return Array.from(groups.values())
    .filter((g) => g.urls.length >= 2)
    .map((g) => ({ value: g.value, count: g.urls.length, urls: g.urls }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.value.localeCompare(b.value)));
}

function medianOf(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export async function auditSitemapSite(baseUrl, options = {}) {
  const {
    maxPages: rawMaxPages = 50,
    concurrency: rawConcurrency = 3,
    timeoutMs = 12000,
    userAgent = DEFAULT_USER_AGENT,
    fetchImpl = fetch,
    slowThresholdMs = 2000,
    maxChildSitemaps = 5,
  } = options;

  const maxPages = Math.max(1, Math.min(250, Math.floor(Number(rawMaxPages) || 50)));
  const concurrency = Math.max(1, Math.min(5, Math.floor(Number(rawConcurrency) || 3)));
  const startedAt = performance.now();

  const rootAudit = await auditSite(baseUrl, { timeoutMs, userAgent, fetchImpl });

  if (rootAudit.error) {
    return {
      mode: 'sitemap',
      url: rootAudit.url,
      finalUrl: rootAudit.finalUrl,
      domain: rootAudit.domain,
      auditedAt: new Date().toISOString(),
      latencyMs: Math.round(performance.now() - startedAt),
      maxPages,
      concurrency,
      sitemapDiscovery: {
        origin: new URL(rootAudit.url).origin,
        sitemapUrl: null,
        sitemapsChecked: [],
        isSitemapIndex: false,
        childSitemapsChecked: 0,
        totalDiscovered: 0,
        urls: [],
        truncatedByCap: false,
        errors: [rootAudit.error],
      },
      rootAudit,
      robots: rootAudit.robots,
      llmsTxt: rootAudit.llmsTxt,
      llmsFullTxt: rootAudit.llmsFullTxt,
      sitemap: rootAudit.sitemap,
      summary: {
        pagesDiscovered: 0,
        pagesAudited: 0,
        pagesSucceeded: 0,
        pagesFailed: 0,
        non200Count: 0,
        slowPagesCount: 0,
        missingTitleCount: 0,
        missingDescriptionCount: 0,
        missingH1Count: 0,
        missingCanonicalCount: 0,
        missingJsonLdCount: 0,
        duplicateTitles: [],
        duplicateDescriptions: [],
        meanSeoScore: 0,
        rootGeoScore: 0,
        overallSiteScore: 0,
        medianLatencyMs: 0,
      },
      pages: [],
      error: rootAudit.error,
    };
  }

  const discovery = await discoverSitemapUrls(rootAudit.finalUrl, {
    maxPages,
    maxChildSitemaps,
    timeoutMs,
    userAgent,
    fetchImpl,
    robotsSitemaps: rootAudit.robots?.sitemaps || [],
    preferredSitemapUrl: rootAudit.sitemap?.validXml ? rootAudit.sitemap.url : null,
  });

  const targetUrls = discovery.urls;
  const pages = new Array(targetUrls.length);
  let cursor = 0;

  async function crawlWorker() {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= targetUrls.length) break;
      const pageUrl = targetUrls[idx];
      const res = await fetchPlainHttp(pageUrl, {
        timeoutMs,
        maxBytes: 1200000,
        userAgent,
        fetchImpl,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      });

      const blocked = isChallengeInterstitial(res);
      if (!res.ok || blocked) {
        const errMsg = res.error
          ? res.error
          : blocked
            ? `Blocked by anti-bot challenge (HTTP ${res.status})`
            : `HTTP ${res.status}`;
        const defects = [];
        if (res.status !== 200) defects.push('NON_200');
        if (blocked) defects.push('BLOCKED');
        if (res.latencyMs > slowThresholdMs) defects.push('SLOW_PAGE');
        pages[idx] = {
          url: pageUrl,
          finalUrl: res.finalUrl,
          httpStatus: res.status,
          latencyMs: res.latencyMs,
          ok: false,
          blocked: blocked || res.status === 403 || res.status === 429,
          error: errMsg,
          title: '',
          titleLength: 0,
          metaDescription: '',
          metaDescriptionLength: 0,
          canonical: '',
          lang: '',
          h1Count: 0,
          h1Texts: [],
          jsonLdCount: 0,
          jsonLdInvalidCount: 0,
          jsonLdTypes: [],
          openGraph: { title: '', description: '', image: '', type: '', url: '' },
          twitterCard: { card: '', title: '', description: '' },
          pageSeoScore: 0,
          defects,
        };
        continue;
      }

      const html = extractHtmlSignals(res.text, res.finalUrl);
      const pageSeoScore = computePageSeoScore(html);
      const defects = [];
      if (res.status !== 200) defects.push('NON_200');
      if (res.latencyMs > slowThresholdMs) defects.push('SLOW_PAGE');
      if (!html.title) defects.push('MISSING_TITLE');
      if (!html.metaDescription) defects.push('MISSING_DESCRIPTION');
      if (html.h1Count === 0) defects.push('MISSING_H1');
      else if (html.h1Count > 1) defects.push('MULTIPLE_H1');
      if (!html.canonical) defects.push('MISSING_CANONICAL');
      if (html.jsonLd.validCount === 0) defects.push('MISSING_JSON_LD');

      pages[idx] = {
        url: pageUrl,
        finalUrl: res.finalUrl,
        httpStatus: res.status,
        latencyMs: res.latencyMs,
        ok: true,
        blocked: false,
        error: null,
        title: html.title,
        titleLength: html.titleLength,
        metaDescription: html.metaDescription,
        metaDescriptionLength: html.metaDescriptionLength,
        canonical: html.canonical,
        lang: html.lang,
        h1Count: html.h1Count,
        h1Texts: html.h1Texts,
        jsonLdCount: html.jsonLd.validCount,
        jsonLdInvalidCount: html.jsonLd.invalidCount,
        jsonLdTypes: html.jsonLd.types,
        openGraph: html.openGraph,
        twitterCard: html.twitterCard,
        pageSeoScore,
        defects,
      };
    }
  }

  const workerCount = Math.min(concurrency, targetUrls.length);
  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => crawlWorker()));
  }

  const succeededPages = pages.filter((p) => p.ok);
  const failedPages = pages.filter((p) => !p.ok);
  const non200Count = pages.filter((p) => p.httpStatus !== 200).length;
  const slowPagesCount = pages.filter((p) => p.latencyMs > slowThresholdMs).length;
  const missingTitleCount = succeededPages.filter((p) => !p.title).length;
  const missingDescriptionCount = succeededPages.filter((p) => !p.metaDescription).length;
  const missingH1Count = succeededPages.filter((p) => p.h1Count === 0).length;
  const missingCanonicalCount = succeededPages.filter((p) => !p.canonical).length;
  const missingJsonLdCount = succeededPages.filter((p) => p.jsonLdCount === 0).length;
  const duplicateTitles = findDuplicateValues(succeededPages, 'title');
  const duplicateDescriptions = findDuplicateValues(succeededPages, 'metaDescription');

  const meanSeoScore = succeededPages.length
    ? Number(
        (
          succeededPages.reduce((sum, p) => sum + (Number(p.pageSeoScore) || 0), 0) /
          succeededPages.length
        ).toFixed(1)
      )
    : 0;
  const rootGeoScore = rootAudit.geoScore;
  const overallSiteScore = succeededPages.length
    ? Math.round((rootGeoScore + meanSeoScore) / 2)
    : Math.round(rootGeoScore / 2);
  const latencySample = (succeededPages.length ? succeededPages : pages).map((p) => p.latencyMs);
  const medianLatencyMs = medianOf(latencySample);

  return {
    mode: 'sitemap',
    url: rootAudit.url,
    finalUrl: rootAudit.finalUrl,
    domain: rootAudit.domain,
    auditedAt: new Date().toISOString(),
    latencyMs: Math.round(performance.now() - startedAt),
    maxPages,
    concurrency,
    sitemapDiscovery: discovery,
    rootAudit,
    robots: rootAudit.robots,
    llmsTxt: rootAudit.llmsTxt,
    llmsFullTxt: rootAudit.llmsFullTxt,
    sitemap: rootAudit.sitemap,
    summary: {
      pagesDiscovered: discovery.totalDiscovered,
      pagesAudited: pages.length,
      pagesSucceeded: succeededPages.length,
      pagesFailed: failedPages.length,
      non200Count,
      slowPagesCount,
      missingTitleCount,
      missingDescriptionCount,
      missingH1Count,
      missingCanonicalCount,
      missingJsonLdCount,
      duplicateTitles,
      duplicateDescriptions,
      meanSeoScore,
      rootGeoScore,
      overallSiteScore,
      medianLatencyMs,
    },
    pages,
    error: null,
  };
}
