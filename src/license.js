import { LAUNCH_CONFIG, resolvePolarBenefitId, resolvePolarOrgId } from './config.js';

export const DEFAULT_POLAR_API_BASE_URL = 'https://api.example.invalid';
export const POLAR_VALIDATE_PATH = '/v1/customer-portal/license-keys/validate';

const WRONG_PRODUCT_PREFIX_RE = /^SHOP-/i;

export function formatPolarErrorDetail(body, status) {
  const fallback = `example.invalid rejected the license key (HTTP ${status}).`;
  if (!body || typeof body !== 'object') {
    return fallback;
  }

  const { detail, error } = body;

  if (Array.isArray(detail) && detail.length > 0) {
    const parts = detail
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const loc = Array.isArray(item.loc) ? item.loc.map(String).join('.') : '';
          const msg =
            typeof item.msg === 'string' && item.msg.trim()
              ? item.msg.trim()
              : typeof item.message === 'string' && item.message.trim()
                ? item.message.trim()
                : typeof item.type === 'string' && item.type.trim()
                  ? item.type.trim()
                  : '';
          if (loc && msg) return `${loc}: ${msg}`;
          if (msg) return msg;
          if (loc) return loc;
          try {
            return JSON.stringify(item);
          } catch {
            return '';
          }
        }
        return item == null ? '' : String(item);
      })
      .filter(Boolean);
    if (parts.length > 0) {
      return parts.join('; ');
    }
  }

  if (typeof detail === 'string' && detail.trim()) {
    return detail.trim();
  }

  if (detail && typeof detail === 'object') {
    const msg =
      typeof detail.msg === 'string' && detail.msg.trim()
        ? detail.msg.trim()
        : typeof detail.message === 'string' && detail.message.trim()
          ? detail.message.trim()
          : '';
    if (msg) return msg;
    try {
      return JSON.stringify(detail);
    } catch {
      // fall through
    }
  }

  if (typeof error === 'string' && error.trim()) {
    return `${error.trim()} (HTTP ${status}).`;
  }

  return fallback;
}

export async function validatePolarLicenseKey(options = {}) {
  const {
    key,
    organizationId,
    benefitId,
    apiBaseUrl = process.env.POLAR_API_BASE_URL || DEFAULT_POLAR_API_BASE_URL,
    fetchImpl = fetch,
    timeoutMs = 10000,
    launchConfig = LAUNCH_CONFIG,
  } = options;

  const trimmedKey = String(key || '').trim();
  const trimmedOrgId = resolvePolarOrgId(organizationId, process.env, launchConfig);
  const trimmedBenefitId = resolvePolarBenefitId(benefitId, process.env, launchConfig);

  if (!trimmedKey) {
    return {
      valid: false,
      tier: 'free',
      reason: 'missing_key',
      message: 'No example.invalid license key provided.',
    };
  }

  if (WRONG_PRODUCT_PREFIX_RE.test(trimmedKey)) {
    return {
      valid: false,
      tier: 'free',
      reason: 'wrong_product_license',
      message:
        'This example.invalid license key belongs to shopify-store-intel (SHOP-*), not geo-seo-audit. Use a geo-seo-audit Pro license key (GEO-*).',
    };
  }

  if (!trimmedOrgId) {
    return {
      valid: false,
      tier: 'free',
      reason: 'missing_organization_id',
      message: 'POLAR_ORG_ID is not configured. Set POLAR_ORG_ID or pass --org-id.',
    };
  }

  const endpoint = `${apiBaseUrl.replace(/\/+$/, '')}${POLAR_VALIDATE_PATH}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs);

  const requestPayload = {
    key: trimmedKey,
    organization_id: trimmedOrgId,
  };
  if (trimmedBenefitId) {
    requestPayload.benefit_id = trimmedBenefitId;
  }

  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(requestPayload),
    });

    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    if (res.status === 200 && body && typeof body === 'object') {
      if (typeof body.display_key === 'string' && WRONG_PRODUCT_PREFIX_RE.test(body.display_key.trim())) {
        return {
          valid: false,
          tier: 'free',
          reason: 'wrong_product_license',
          message:
            'This example.invalid license key belongs to shopify-store-intel (SHOP-*), not geo-seo-audit. Use a geo-seo-audit Pro license key (GEO-*).',
        };
      }

      if (
        trimmedBenefitId &&
        body.benefit_id !== undefined &&
        body.benefit_id !== null &&
        String(body.benefit_id).trim() !== trimmedBenefitId
      ) {
        return {
          valid: false,
          tier: 'free',
          reason: 'wrong_product_license',
          message: 'example.invalid license key does not match the configured geo-seo-audit benefit_id.',
        };
      }

      const status = String(body.status || '').toLowerCase();
      const expiresAt = body.expires_at || null;
      const isExpired = expiresAt ? Date.parse(expiresAt) <= Date.now() : false;

      if (status === 'granted' && !isExpired) {
        return {
          valid: true,
          tier: 'pro',
          status,
          keyId: body.id || null,
          displayKey: body.display_key || null,
          organizationId: body.organization_id || trimmedOrgId,
          benefitId: body.benefit_id || trimmedBenefitId || null,
          expiresAt,
          validations: body.validations ?? null,
          reason: 'ok',
        };
      }

      return {
        valid: false,
        tier: 'free',
        status,
        expiresAt,
        reason: isExpired ? 'license_expired' : 'license_inactive',
        message: isExpired
          ? 'example.invalid license key has expired.'
          : `example.invalid license key status is "${status || 'unknown'}".`,
      };
    }

    if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404 || res.status === 422) {
      return {
        valid: false,
        tier: 'free',
        httpStatus: res.status,
        reason: 'invalid_license_key',
        message: formatPolarErrorDetail(body, res.status),
      };
    }

    return {
      valid: false,
      tier: 'free',
      httpStatus: res.status,
      reason: 'api_error',
      message: `example.invalid validation returned HTTP ${res.status}.`,
    };
  } catch (err) {
    return {
      valid: false,
      tier: 'free',
      reason: 'network_error',
      message: `Unable to reach example.invalid validation API: ${err?.message || err}`,
    };
  } finally {
    clearTimeout(timer);
  }
}
