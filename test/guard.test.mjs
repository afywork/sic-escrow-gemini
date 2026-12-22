// Proves the promise instead of restating it: with SIC_MAINNET unset, the server
// refuses chain 8453 even when the RPC it is pointed at really is Base mainnet.
// The "mainnet" here is a stub that answers eth_chainId with 0x2105, so the test
// needs no network and no funds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadServerConfig } from '../demo/lib/manifest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(ROOT, 'gemini-extension.json');
const LOCAL_SERVER = path.join(ROOT, 'node_modules', 'sic-escrow-mcp', 'dist', 'mcp.js');

function stubChain(chainIdHex) {
  return new Promise((resolve) => {
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => {
        body += chunk;
      });
      request.on('end', () => {
        let payload = {};
        try {
          payload = JSON.parse(body);
        } catch {
          payload = {};
        }
        const calls = Array.isArray(payload) ? payload : [payload];
        const replies = calls.map((call) => ({
          jsonrpc: '2.0',
          id: call.id ?? null,
          result: call.method === 'eth_chainId' ? chainIdHex : '0x',
        }));
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify(Array.isArray(payload) ? replies : replies[0]));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function withServer(chainIdHex, env, run) {
  const server = await stubChain(chainIdHex);
  const { port } = server.address();
  const config = loadServerConfig(MANIFEST, {
    SIC_RPC_URL: `http://127.0.0.1:${port}`,
    SIC_ESCROW_ADDRESS: '0x6a156bb17046cb941b79ac7691b242163f98a472',
    SIC_USDC_ADDRESS: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    ...env,
  });
  const local = existsSync(LOCAL_SERVER);
  const transport = new StdioClientTransport({
    command: local ? process.execPath : config.command,
    args: local ? [LOCAL_SERVER] : config.args,
    env: { ...getDefaultEnvironment(), ...config.env },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'guard-test', version: '0.1.0' }, { capabilities: {} });
  try {
    await client.connect(transport);
    return await run(client, config);
  } finally {
    await client.close().catch(() => {});
    server.close();
  }
}

test('chain 8453 is refused while SIC_MAINNET is unset', async () => {
  const result = await withServer('0x2105', {}, (client) =>
    client.callTool({ name: 'sic_read_task', arguments: { taskId: '1' } }, undefined, { timeout: 30_000 }),
  );
  assert.equal(result.isError, true);
  const text = result.content.map((item) => item.text).join('\n');
  assert.match(text, /Base mainnet/i);
  assert.match(text, /SIC_MAINNET=true/);
});

test('the same chain is accepted once SIC_MAINNET=true is set', async () => {
  const result = await withServer('0x2105', { SIC_MAINNET: 'true' }, (client) =>
    client.callTool({ name: 'sic_read_task', arguments: { taskId: '1' } }, undefined, { timeout: 30_000 }),
  );
  const text = result.content.map((item) => item.text).join('\n');
  // The stub answers eth_call with 0x, so the read fails past the chain gate.
  // What matters here is that it is no longer the chain gate that refuses it.
  assert.doesNotMatch(text, /Base mainnet/i);
});

test('the server exposes the full 15-tool surface', async () => {
  const tools = await withServer('0x2105', { SIC_MAINNET: 'true' }, (client) => client.listTools());
  assert.equal(tools.tools.length, 15);
  assert.deepEqual(
    tools.tools.map((tool) => tool.name).sort(),
    [
      'sic_accept',
      'sic_assign_worker',
      'sic_cancel',
      'sic_claim',
      'sic_config',
      'sic_dispute',
      'sic_finalize',
      'sic_list_tasks',
      'sic_post_task',
      'sic_preview_resolve',
      'sic_quote',
      'sic_read_task',
      'sic_refund',
      'sic_resolve',
      'sic_submit',
    ],
  );
});
