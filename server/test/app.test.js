const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../src/app');

test('serves the health endpoint and static homepage', async (t) => {
  const app = createApp({
    config: {
      supabaseUrl: 'https://example.supabase.co',
      supabaseAnonKey: 'test-key',
      supabaseOrigin: 'https://example.supabase.co',
      uploadLimitBytes: 10 * 1024 * 1024,
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const healthResponse = await fetch(`${baseUrl}/api/v1/health`);
  assert.equal(healthResponse.status, 200);
  assert.deepEqual(await healthResponse.json(), { data: { status: 'ok' } });

  const homeResponse = await fetch(baseUrl);
  assert.equal(homeResponse.status, 200);
  assert.match(await homeResponse.text(), /Ngân hàng đề Tiểu học/);
});
