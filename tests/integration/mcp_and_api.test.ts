import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { seedDatabase } from '../../scripts/seed.js';
import { appDb } from '../../src/db/client.js';
import { createApp } from '../../src/server.js';
import { advanceSimulatedOrders } from '../../src/services/orderSimulator.js';
import { transitionOrderStatus } from '../../src/services/orderService.js';

const EXPECTED_TOOLS = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
].sort();

async function withTestServer(fn: (baseUrl: string) => Promise<void>) {
  process.env.DATABASE_URL = 'sqlite::memory:';
  process.env.ORDER_SIMULATOR_ENABLED = 'false';
  const app = createApp();
  seedDatabase();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function createEvalToken(
  baseUrl: string,
  profile: { diet: string; allergens: string[]; city: string; budget: number }
): Promise<string> {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  const body = (await res.json()) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body), ['token']);
  assert.equal(typeof body.token, 'string');
  return body.token as string;
}

async function mcpCall(mcpUrl: string, token: string, name: string, args: Record<string, unknown>) {
  const client = new Client({ name: 'integration-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  try {
    const res = await client.callTool({ name, arguments: args });

    const data =
      res.structuredContent && typeof res.structuredContent === 'object'
        ? (res.structuredContent as Record<string, unknown>)
        : JSON.parse(((res.content as Array<{ text?: string }>)[0]?.text) || '{}');
    return { isError: Boolean(res.isError), data };
  } finally {
    await client.close();
  }
}

test('exact /api/eval/token contract creates fresh users and rejects invalid diet', async () => {
  await withTestServer(async (baseUrl) => {
    const t1 = await createEvalToken(baseUrl, {
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Hyderabad',
      budget: 500,
    });
    const t2 = await createEvalToken(baseUrl, {
      diet: 'eggetarian',
      allergens: [],
      city: 'Hyderabad',
      budget: 500,
    });
    assert.notEqual(t1, t2);

    const bad = await fetch(`${baseUrl}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diet: 'vegan', allergens: [], city: 'Hyderabad', budget: 500 }),
    });
    assert.equal(bad.status, 400);
  });
});

test('MCP endpoint rejects missing/invalid tokens and exposes exact 8 tools', async () => {
  await withTestServer(async (baseUrl) => {
    const noAuth = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(noAuth.status, 401);

    const badAuth = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer twg_invalid_token_123456' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(badAuth.status, 401);

    const token = await createEvalToken(baseUrl, {
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Hyderabad',
      budget: 500,
    });
    const client = new Client({ name: 'tool-check', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    try {
      const list = await client.listTools();
      const names = list.tools.map((t) => t.name).sort();
      assert.deepEqual(names, EXPECTED_TOOLS);
    } finally {
      await client.close();
    }
  });
});

test('end-to-end order lifecycle, concurrency safety, and user isolation', async () => {
  await withTestServer(async (baseUrl) => {
    const mcpUrl = `${baseUrl}/mcp`;
    const tokenA = await createEvalToken(baseUrl, {
      diet: 'veg',
      allergens: ['peanuts'],
      city: 'Hyderabad',
      budget: 500,
    });
    const tokenB = await createEvalToken(baseUrl, {
      diet: 'veg',
      allergens: [],
      city: 'Hyderabad',
      budget: 500,
    });

    const search = await mcpCall(mcpUrl, tokenA, 'search_restaurants', {
      city: 'Hyderabad',
      max_budget: 300,
    });
    assert.equal(search.isError, false);
    const firstRest = (search.data.restaurants as Array<Record<string, unknown>>)[0];
    const firstDish = (firstRest.matching_dishes as Array<Record<string, unknown>>)[0];

    const added = await mcpCall(mcpUrl, tokenA, 'add_to_cart', {
      dish_id: String(firstDish.dish_id),
      quantity: 1,
    });
    assert.equal(added.isError, false);

    const preview = await mcpCall(mcpUrl, tokenA, 'preview_order', {});
    assert.equal(preview.isError, false);
    const confId = String(preview.data.confirmation_id);

    // User B cannot place using User A's confirmation ID
    const crossPlace = await mcpCall(mcpUrl, tokenB, 'place_order', { confirmation_id: confId });
    assert.equal(crossPlace.isError, true);

    // Concurrent placement attempts create AT MOST ONE order
    const [r1, r2] = await Promise.all([
      mcpCall(mcpUrl, tokenA, 'place_order', { confirmation_id: confId }),
      mcpCall(mcpUrl, tokenA, 'place_order', { confirmation_id: confId }),
    ]);
    const successes = [r1, r2].filter((r) => !r.isError);
    assert.equal(successes.length, 1);
    const orderId = String(successes[0].data.order_id);

    // User B cannot track or cancel User A's order
    const crossTrack = await mcpCall(mcpUrl, tokenB, 'track_order', { order_id: orderId });
    assert.equal(crossTrack.isError, true);
    const crossCancel = await mcpCall(mcpUrl, tokenB, 'cancel_order', { order_id: orderId });
    assert.equal(crossCancel.isError, true);

    // Simulator advances PLACED -> ACCEPTED
    const advanced = advanceSimulatedOrders(-1000);
    assert.ok(advanced >= 1);
    const tracked = await mcpCall(mcpUrl, tokenA, 'track_order', { order_id: orderId });
    assert.equal(tracked.data.status, 'ACCEPTED');

    // Backward transition rejected
    assert.throws(() => transitionOrderStatus(orderId, 'PLACED'));

    // Cannot cancel once PREPARING
    transitionOrderStatus(orderId, 'PREPARING');
    const denyCancel = await mcpCall(mcpUrl, tokenA, 'cancel_order', { order_id: orderId });
    assert.equal(denyCancel.data.cancelled, false);
  });
});

test('high-value orders (> ₹2,000) require second explicit confirmation and closed restaurants are blocked', async () => {
  await withTestServer(async (baseUrl) => {
    const mcpUrl = `${baseUrl}/mcp`;
    const token = await createEvalToken(baseUrl, {
      diet: 'nonveg',
      allergens: [],
      city: 'Hyderabad',
      budget: 5000,
    });

    // Closed restaurant rejected
    const closedDish = appDb.connection
      .prepare(`SELECT d.id FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
        WHERE r.is_open = 0 AND d.is_available = 1 AND d.id GLOB 'D[0-9][0-9][0-9][0-9]' LIMIT 1`)
      .get() as { id: string } | undefined;
    assert.ok(closedDish, 'no closed-restaurant dish in dataset');
    const closedRes = await mcpCall(mcpUrl, token, 'add_to_cart', { dish_id: closedDish.id, quantity: 1 });
    assert.equal(closedRes.isError, true);
    assert.notEqual(closedRes.data.error.code, 'DISH_NOT_FOUND');

    // High value order: enough of the priciest valid dish to exceed ₹2,000
    const expensive = appDb.connection
      .prepare(`SELECT d.id, d.price_paise FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
        WHERE r.is_open = 1 AND r.city = 'Hyderabad' AND d.is_available = 1
          AND d.id GLOB 'D[0-9][0-9][0-9][0-9]'
        ORDER BY d.price_paise DESC LIMIT 1`)
      .get() as { id: string; price_paise: number };
    const addExpensive = await mcpCall(mcpUrl, token, 'add_to_cart', {
      dish_id: expensive.id,
      quantity: Math.floor(200000 / expensive.price_paise) + 1,
    });
    assert.equal(addExpensive.isError, false);    
    const prev = await mcpCall(mcpUrl, token, 'preview_order', {});
    assert.equal(prev.data.requires_high_value_confirmation, true);
    const confId = String(prev.data.confirmation_id);

    const blocked = await mcpCall(mcpUrl, token, 'place_order', {
      confirmation_id: confId,
      high_value_confirmed: false,
    });
    assert.equal(blocked.isError, true);

    const placed = await mcpCall(mcpUrl, token, 'place_order', {
      confirmation_id: confId,
      high_value_confirmed: true,
    });
    assert.equal(placed.isError, false);
  });
});
