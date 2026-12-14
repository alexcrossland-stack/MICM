import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkHealth } from './check-health.mjs';

const healthy = { status: 'ok', database: { status: 'ok' } };
test('requires HTTPS public health, no redirect and a bounded request', async () => {
  let request;
  const result = await checkHealth(async (url, options) => {
    request = { url, options };
    return Response.json(healthy);
  });
  assert.equal(result, true);
  assert.equal(request.url, 'https://app.micm-mm.com/api/healthz');
  assert.equal(request.options.redirect, 'error');
  assert.ok(request.options.signal instanceof AbortSignal);
});

for (const [name, request] of [
  ['unavailable', async () => Response.json(healthy, { status: 503 })],
  ['degraded database', async () => Response.json({ status: 'ok', database: { status: 'degraded' } })],
  ['missing database', async () => Response.json({ status: 'ok' })],
  ['degraded API', async () => Response.json({ ...healthy, status: 'degraded' })],
  ['redirect', async () => Response.redirect('https://example.invalid')],
  ['HTML fallback', async () => new Response('<html>')],
  ['network failure', async () => { throw new Error('offline'); }],
]) {
  test('fails closed: ' + name, async () => assert.equal(await checkHealth(request), false));
}
