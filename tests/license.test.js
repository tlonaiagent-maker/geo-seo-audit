import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { formatPolarErrorDetail, POLAR_VALIDATE_PATH, validatePolarLicenseKey } from '../src/license.js';

function createMockPolarServer() {
  return http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== POLAR_VALIDATE_PATH) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: 'Not found' }));
      return;
    }

    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const payload = JSON.parse(body || '{}');
      if (payload.organization_id !== 'org-test-uuid') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Organization mismatch' }));
        return;
      }

      if (payload.key === 'POLAR-PRO-VALID-123') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'lk_001',
            organization_id: 'org-test-uuid',
            display_key: '****-123',
            status: 'granted',
            validations: 1,
            expires_at: null,
          })
        );
        return;
      }

      if (payload.key === 'POLAR-REVOKED-456') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'lk_002',
            organization_id: 'org-test-uuid',
            status: 'revoked',
            expires_at: null,
          })
        );
        return;
      }

      if (payload.key === 'POLAR-EXPIRED-789') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'lk_003',
            organization_id: 'org-test-uuid',
            status: 'granted',
            expires_at: '2020-01-01T00:00:00Z',
          })
        );
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: 'License key not found' }));
    });
  });
}

test('validatePolarLicenseKey validates active, revoked, expired, invalid, and network-error cases', async () => {
  const server = createMockPolarServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const apiBaseUrl = `http://127.0.0.1:${port}`;

  try {
    // Valid Pro key
    const ok = await validatePolarLicenseKey({
      key: 'POLAR-PRO-VALID-123',
      organizationId: 'org-test-uuid',
      apiBaseUrl,
    });
    assert.equal(ok.valid, true);
    assert.equal(ok.tier, 'pro');
    assert.equal(ok.status, 'granted');
    assert.equal(ok.displayKey, '****-123');

    // Revoked key
    const revoked = await validatePolarLicenseKey({
      key: 'POLAR-REVOKED-456',
      organizationId: 'org-test-uuid',
      apiBaseUrl,
    });
    assert.equal(revoked.valid, false);
    assert.equal(revoked.tier, 'free');
    assert.equal(revoked.reason, 'license_inactive');

    // Expired key
    const expired = await validatePolarLicenseKey({
      key: 'POLAR-EXPIRED-789',
      organizationId: 'org-test-uuid',
      apiBaseUrl,
    });
    assert.equal(expired.valid, false);
    assert.equal(expired.reason, 'license_expired');

    // Unknown key (HTTP 404)
    const bad = await validatePolarLicenseKey({
      key: 'NOPE-KEY',
      organizationId: 'org-test-uuid',
      apiBaseUrl,
    });
    assert.equal(bad.valid, false);
    assert.equal(bad.reason, 'invalid_license_key');
    assert.equal(bad.httpStatus, 404);

    // Missing org id
    const missingOrg = await validatePolarLicenseKey({
      key: 'POLAR-PRO-VALID-123',
      organizationId: '',
      apiBaseUrl,
    });
    assert.equal(missingOrg.valid, false);
    assert.equal(missingOrg.reason, 'missing_organization_id');
  } finally {
    server.close();
  }

  // Network error on closed port
  const netErr = await validatePolarLicenseKey({
    key: 'POLAR-PRO-VALID-123',
    organizationId: 'org-test-uuid',
    apiBaseUrl: 'http://127.0.0.1:1',
    timeoutMs: 2000,
  });
  assert.equal(netErr.valid, false);
  assert.equal(netErr.tier, 'free');
  assert.equal(netErr.reason, 'network_error');
});

test('validatePolarLicenseKey sends benefit_id when configured, accepts matching benefit_id, and rejects mismatch', async () => {
  const expectedBenefit = '11111111-2222-4333-8444-555555555555';
  const wrongBenefit = '99999999-8888-4777-8666-555555555555';
  const receivedPayloads = [];

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const payload = JSON.parse(body || '{}');
      receivedPayloads.push(payload);
      if (payload.key === 'GEO-MATCH-OK') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'lk_geo_ok',
            organization_id: payload.organization_id,
            benefit_id: expectedBenefit,
            display_key: 'GEO-****-OK',
            status: 'granted',
            expires_at: null,
          })
        );
        return;
      }
      if (payload.key === 'GEO-MISMATCH') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'lk_geo_bad',
            organization_id: payload.organization_id,
            benefit_id: wrongBenefit,
            display_key: 'GEO-****-BAD',
            status: 'granted',
            expires_at: null,
          })
        );
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: 'Not found' }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const apiBaseUrl = `http://127.0.0.1:${port}`;

  try {
    const ok = await validatePolarLicenseKey({
      key: 'GEO-MATCH-OK',
      organizationId: 'org-test-uuid',
      benefitId: expectedBenefit,
      apiBaseUrl,
    });
    assert.equal(ok.valid, true);
    assert.equal(ok.tier, 'pro');
    assert.equal(ok.benefitId, expectedBenefit);
    assert.equal(receivedPayloads[0].benefit_id, expectedBenefit);

    const mismatch = await validatePolarLicenseKey({
      key: 'GEO-MISMATCH',
      organizationId: 'org-test-uuid',
      benefitId: expectedBenefit,
      apiBaseUrl,
    });
    assert.equal(mismatch.valid, false);
    assert.equal(mismatch.tier, 'free');
    assert.equal(mismatch.reason, 'wrong_product_license');
    assert.match(mismatch.message, /benefit_id/i);
  } finally {
    server.close();
  }
});

test('validatePolarLicenseKey rejects cross-product SHOP-* keys on input and display_key while keeping TEST-* keys working', async () => {
  let fetchCalled = false;
  const localReject = await validatePolarLicenseKey({
    key: 'SHOP-USD29-KEY-1234',
    organizationId: 'org-test-uuid',
    fetchImpl: async () => {
      fetchCalled = true;
      throw new Error('should not call fetch');
    },
  });
  assert.equal(fetchCalled, false);
  assert.equal(localReject.valid, false);
  assert.equal(localReject.tier, 'free');
  assert.equal(localReject.reason, 'wrong_product_license');
  assert.match(localReject.message, /shopify-store-intel/i);

  // Defense-in-depth: display_key returned as SHOP-* even if caller passed an alias/opaque token
  const displayKeyReject = await validatePolarLicenseKey({
    key: 'TEST-OPAQUE-KEY',
    organizationId: 'org-test-uuid',
    fetchImpl: async () => ({
      status: 200,
      json: async () => ({
        id: 'lk_shop',
        organization_id: 'org-test-uuid',
        display_key: 'SHOP-****-9999',
        status: 'granted',
      }),
    }),
  });
  assert.equal(displayKeyReject.valid, false);
  assert.equal(displayKeyReject.reason, 'wrong_product_license');

  // Generic TEST-* key still succeeds when server grants it
  const testKeyOk = await validatePolarLicenseKey({
    key: 'TEST-GENERIC-KEY',
    organizationId: 'org-test-uuid',
    fetchImpl: async () => ({
      status: 200,
      json: async () => ({
        id: 'lk_test',
        organization_id: 'org-test-uuid',
        display_key: 'TEST-****-0001',
        status: 'granted',
      }),
    }),
  });
  assert.equal(testKeyOk.valid, true);
  assert.equal(testKeyOk.tier, 'pro');
});

test('formatPolarErrorDetail formats Pro HTTP 422 FastAPI array detail cleanly with zero [object Object]', async () => {
  const polar422Body = {
    error: 'RequestValidationError',
    detail: [
      {
        type: 'uuid_version',
        loc: ['body', 'organization_id'],
        msg: 'UUID version 4 expected',
      },
    ],
  };

  const formatted = formatPolarErrorDetail(polar422Body, 422);
  assert.equal(formatted, 'body.organization_id: UUID version 4 expected');
  assert.equal(formatted.includes('[object Object]'), false);

  assert.equal(formatPolarErrorDetail({ detail: 'License key not found' }, 404), 'License key not found');
  assert.equal(formatPolarErrorDetail({ error: 'Unauthorized' }, 401), 'Unauthorized (HTTP 401).');

  const res = await validatePolarLicenseKey({
    key: 'TEST-INVALID',
    organizationId: '00000000-0000-0000-0000-000000000000',
    fetchImpl: async () => ({
      status: 422,
      json: async () => polar422Body,
    }),
  });
  assert.equal(res.valid, false);
  assert.equal(res.httpStatus, 422);
  assert.equal(res.reason, 'invalid_license_key');
  assert.equal(res.message, 'body.organization_id: UUID version 4 expected');
  assert.equal(res.message.includes('[object Object]'), false);
});
