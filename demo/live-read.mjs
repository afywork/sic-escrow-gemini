#!/usr/bin/env node
// Read-only check against the live Base mainnet deployment, using this
// extension's manifest and no key at all. Writes stay disabled, so nothing here
// can spend anything: it reads the config, the task list and one settled task,
// and quotes a 25 USDC task.
//
//   npm run live

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadServerConfig, safetyState } from './lib/manifest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(ROOT, 'gemini-extension.json');
const LOCAL_SERVER = path.join(ROOT, 'node_modules', 'sic-escrow-mcp', 'dist', 'mcp.js');

const config = loadServerConfig(MANIFEST, {
  SIC_MAINNET: 'true',
  SIC_MCP_ALLOW_WRITES: 'false',
  SIC_PRIVATE_KEY: '',
});
const state = safetyState(config.env);
if (state.writes) throw new Error('refusing to run: writes are enabled');
if (state.hasKey) throw new Error('refusing to run: a key is loaded, this script is read-only');

const local = existsSync(LOCAL_SERVER);
const transport = new StdioClientTransport({
  command: local ? process.execPath : config.command,
  args: local ? [LOCAL_SERVER] : config.args,
  env: { ...getDefaultEnvironment(), ...config.env },
  stderr: 'pipe',
});
const client = new Client({ name: 'sic-live-read', version: '0.1.0' }, { capabilities: {} });
await client.connect(transport);

async function call(tool, args) {
  const result = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 60_000 });
  const text = (result.content ?? []).filter((item) => item.type === 'text').map((item) => item.text).join('\n');
  if (result.isError) throw new Error(`${tool}: ${text}`);
  return JSON.parse(text);
}

const config_ = await call('sic_config', {});
console.log('sic_config');
console.log(`  chainId            ${config_.chainId}`);
console.log(`  escrow             ${config_.escrow}`);
console.log(`  usdc               ${config_.usdc}`);
console.log(`  version            ${config_.version}`);
console.log(`  feeBps             ${config_.feeBps} (ceiling ${config_.maxFeeBps})`);
console.log(`  nextTaskId         ${config_.nextTaskId}`);
console.log(`  totalEscrowed      ${config_.totalEscrowedUsdc} USDC`);
console.log(`  writesEnabled      ${config_.writesEnabled}`);
console.log(`  signer             ${config_.signer}`);
console.log(`  audited            ${config_.audited}`);

const tasks = await call('sic_list_tasks', {});
const settled = tasks.filter((task) => task.status === 'Accepted').length;
console.log('\nsic_list_tasks');
console.log(`  tasks              ${tasks.length} (${settled} accepted)`);
for (const task of tasks.slice(-3)) {
  console.log(`  #${task.id} ${String(task.status).padEnd(10)} ${task.amountUsdc} USDC  worker ${task.worker}`);
}

const last = tasks[tasks.length - 1];
if (last) {
  const task = await call('sic_read_task', { taskId: last.id });
  console.log('\nsic_read_task');
  console.log(`  taskId             ${task.id}`);
  console.log(`  statusName         ${task.statusName} (status is the number ${task.status})`);
  console.log(`  amountUsdc         ${task.amountUsdc}`);
  console.log(`  specHash           ${task.specHash}`);
  console.log(`  resultHash         ${task.resultHash}`);
}

const quote = await call('sic_quote', { amountUsdc: '25' });
console.log('\nsic_quote for a 25 USDC task');
console.log(`  fee                ${quote.feeUsdc} USDC`);
console.log(`  workerNet          ${quote.workerNetUsdc} USDC`);
console.log(`  withinTaskCap      ${quote.withinTaskCap}`);
console.log(`  withinSpendLimit   ${quote.withinSpendLimit}`);

await client.close();
