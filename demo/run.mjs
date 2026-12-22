#!/usr/bin/env node
// One command, two agents, one escrow.
//
// Starts a local Anvil, deploys the SIC contracts with the repository's own
// DeployLocal script, then starts TWO MCP servers from this extension's
// manifest (one per agent, each with its own key) and drives the whole
// lifecycle over the MCP tool surface that Gemini CLI would call:
//
//   poster  sic_quote -> sic_post_task (worker set: atomic post-and-assign)
//   worker  sic_read_task -> sic_submit
//   poster  sic_accept
//
//   poster  sic_post_task (open task)
//   worker  sic_claim -> sic_submit
//   poster  sic_accept
//
// Every balance is read back with a raw eth_call, not from what the server
// reports about itself, and the script exits non-zero if a status or a balance
// delta is off.
//
// Requirements: Node 20+, Foundry (anvil, forge) on PATH, git, and network
// access on the first run (it clones siccfo/sic-escrow and installs its pinned
// Solidity dependencies).

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createPublicClient, http, erc20Abi, formatUnits } from 'viem';
import { loadServerConfig } from './lib/manifest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(ROOT, 'gemini-extension.json');
const CACHE = path.join(ROOT, '.cache');
const SIC_DIR = path.join(CACHE, 'sic-escrow');
const SIC_REPO = process.env.SIC_DEMO_REPO ?? 'https://github.com/siccfo/sic-escrow.git';
const PORT = Number(process.env.SIC_DEMO_PORT ?? 18545);
const RPC = `http://127.0.0.1:${PORT}`;
const LOCAL_SERVER = path.join(ROOT, 'node_modules', 'sic-escrow-mcp', 'dist', 'mcp.js');

const SPEC_A = 'Write a one-line summary of the SIC escrow README and return it as the result text.';
const RESULT_A = 'SIC holds USDC in escrow until a poster accepts the work or the review window runs out.';
const SPEC_B = 'Open task: report the current USDC fee for a 10 USDC task on this deployment.';
const RESULT_B = 'A 10 USDC task pays a 0.05 USDC protocol fee, so the worker nets 9.95 USDC.';

const checks = [];
const lines = [];

function say(text = '') {
  lines.push(text);
  console.log(text);
}

function step(number, text) {
  say(`\n${String(number).padStart(2, ' ')}. ${text}`);
}

function detail(text) {
  say(`    ${text}`);
}

function check(label, actual, expected) {
  const ok = actual === expected;
  checks.push({ label, ok, actual, expected });
  say(`    ${ok ? 'PASS' : 'FAIL'}  ${label}: ${actual}${ok ? '' : ` (expected ${expected})`}`);
}

function usdc(value) {
  return `${formatUnits(value, 6)} USDC`;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...(options.env ?? {}) },
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw new Error(`${command} could not start: ${result.error.message}`);
  if (result.status !== 0 && !options.allowFail) {
    const tail = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split('\n').slice(-25).join('\n');
    throw new Error(`${command} ${args.join(' ')} exited ${result.status}:\n${tail}`);
  }
  return result;
}

function have(command) {
  const probe = spawnSync(command, ['--version'], { encoding: 'utf8' });
  return !probe.error;
}

/// Clone the SIC repository once, install its pinned Solidity dependencies and
/// build it. Everything lands in .cache/ and is reused on later runs.
function prepareSicSource() {
  mkdirSync(CACHE, { recursive: true });
  if (!existsSync(path.join(SIC_DIR, 'script', 'DeployLocal.s.sol'))) {
    detail(`cloning ${SIC_REPO}`);
    run('git', ['clone', '--depth', '1', SIC_REPO, SIC_DIR]);
  }
  if (!existsSync(path.join(SIC_DIR, 'lib', 'forge-std', 'src'))) {
    // Clone the two dependencies at the tags pinned in the repository's own
    // foundry.lock. `make deps` runs `forge install ...@vX`, which can fall back
    // to the default branch, and OpenZeppelin's default branch now needs a
    // solc this repository's foundry.toml does not pin.
    detail('fetching the pinned Solidity dependencies (first run only)');
    const deps = [
      ['https://github.com/foundry-rs/forge-std.git', 'v1.11.0', 'forge-std'],
      ['https://github.com/OpenZeppelin/openzeppelin-contracts.git', 'v5.3.0', 'openzeppelin-contracts'],
    ];
    for (const [url, tag, dir] of deps) {
      const target = path.join(SIC_DIR, 'lib', dir);
      if (existsSync(target)) continue;
      run('git', ['clone', '--quiet', '--depth', '1', '--branch', tag, url, target]);
    }
  }
  if (!existsSync(path.join(SIC_DIR, 'out', 'DeployLocal.s.sol'))) {
    detail('building the contracts (forge build, tests skipped)');
    run('forge', ['build', '--skip', 'test/**'], { cwd: SIC_DIR });
  }
  const sha = run('git', ['rev-parse', '--short', 'HEAD'], { cwd: SIC_DIR }).stdout.trim();
  return sha;
}

/// Anvil prints its funded accounts and their keys on startup. Parsing them
/// keeps this demo free of hardcoded private keys.
function startAnvil() {
  return new Promise((resolve, reject) => {
    const child = spawn('anvil', ['--port', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let buffer = '';
    let settled = false;
    const onData = (chunk) => {
      buffer += chunk.toString();
      if (settled) return;
      const accounts = [...buffer.matchAll(/^\((\d+)\)\s+(0x[0-9a-fA-F]{40})\s+\(/gm)].map((m) => m[2]);
      const keys = [...buffer.matchAll(/^\((\d+)\)\s+(0x[0-9a-fA-F]{64})$/gm)].map((m) => m[2]);
      if (accounts.length >= 5 && keys.length >= 5) {
        settled = true;
        resolve({ child, accounts, keys });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => {
      if (!settled) reject(new Error(`anvil exited with code ${code} before it was ready`));
    });
    setTimeout(() => {
      if (!settled) {
        child.kill('SIGKILL');
        reject(new Error('anvil did not start within 20 seconds'));
      }
    }, 20_000);
  });
}

/// Deploy with the repository's own script and read the two addresses it logs.
function deploy(deployerKey) {
  const result = run(
    'forge',
    ['script', 'script/DeployLocal.s.sol', '--rpc-url', RPC, '--broadcast', '-vv'],
    { cwd: SIC_DIR, env: { PRIVATE_KEY: deployerKey } },
  );
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  const usdc = output.match(/^\s*USDC\s+(0x[0-9a-fA-F]{40})\s*$/m)?.[1];
  const escrow = output.match(/^\s*ESCROW\s+(0x[0-9a-fA-F]{40})\s*$/m)?.[1];
  if (!usdc || !escrow) throw new Error(`could not read the deployed addresses from forge:\n${output.slice(-2000)}`);
  return { usdc, escrow };
}

async function connectAgent(role, env) {
  const config = loadServerConfig(MANIFEST, env);
  const local = existsSync(LOCAL_SERVER);
  const transport = new StdioClientTransport({
    command: local ? process.execPath : config.command,
    args: local ? [LOCAL_SERVER] : config.args,
    env: { ...getDefaultEnvironment(), ...config.env },
    stderr: 'pipe',
  });
  const stderr = [];
  transport.stderr?.on('data', (chunk) => stderr.push(chunk.toString()));
  const client = new Client({ name: `sic-demo-${role}`, version: '0.1.0' }, { capabilities: {} });
  try {
    await client.connect(transport);
  } catch (error) {
    throw new Error(`${role} MCP server did not start: ${error.message}\n${stderr.join('').slice(-1500)}`);
  }
  return { role, client, stderr, config, local };
}

async function call(agent, tool, args) {
  const result = await agent.client.callTool({ name: tool, arguments: args }, undefined, { timeout: 180_000 });
  const text = (result.content ?? [])
    .filter((item) => item.type === 'text')
    .map((item) => item.text)
    .join('\n');
  if (result.isError) {
    throw new Error(`${agent.role} ${tool} failed: ${text}\n${agent.stderr.join('').slice(-800)}`);
  }
  return JSON.parse(text);
}

async function main() {
  for (const binary of ['node', 'git', 'forge', 'anvil', 'make']) {
    if (!have(binary)) throw new Error(`${binary} is not on PATH. Install it and re-run (Foundry: https://book.getfoundry.sh).`);
  }

  say('SIC escrow x Gemini CLI - local two-agent demo');
  say('=============================================');

  const sha = prepareSicSource();
  const anvil = await startAnvil();
  const chain = createPublicClient({ transport: http(RPC) });
  const chainId = await chain.getChainId();

  const deployer = { key: anvil.keys[0], address: anvil.accounts[0] };
  const treasury = anvil.accounts[1];
  const poster = { key: anvil.keys[3], address: anvil.accounts[3] };
  const worker = { key: anvil.keys[4], address: anvil.accounts[4] };

  const { usdc: usdcAddress, escrow: escrowAddress } = deploy(deployer.key);

  say(`\nExtension   gemini-extension.json (mcpServers.sic)`);
  say(`SIC source  siccfo/sic-escrow @ ${sha} (in .cache/sic-escrow)`);
  say(`Chain       Anvil ${chainId} at ${RPC}`);
  say(`Escrow      ${escrowAddress}`);
  say(`USDC        ${usdcAddress} (MockUSDC, 6 decimals)`);
  say(`Poster      ${poster.address}`);
  say(`Worker      ${worker.address}`);
  say(`Treasury    ${treasury} (0.50% fee recipient)`);
  say(`Server      ${existsSync(LOCAL_SERVER) ? 'local install of sic-escrow-mcp@0.1.0' : 'npx -y sic-escrow-mcp'} (the manifest's entry, with this run\'s env)`);

  const baseEnv = {
    SIC_RPC_URL: RPC,
    SIC_ESCROW_ADDRESS: escrowAddress,
    SIC_USDC_ADDRESS: usdcAddress,
    SIC_MAINNET: 'false',
    SIC_MCP_ALLOW_WRITES: 'true',
    SIC_MCP_MAX_TASK_USDC: '5',
  };

  const posterAgent = await connectAgent('poster', { ...baseEnv, SIC_PRIVATE_KEY: poster.key });
  const workerAgent = await connectAgent('worker', { ...baseEnv, SIC_PRIVATE_KEY: worker.key });

  try {
    const tools = await posterAgent.client.listTools();
    const names = (tools.tools ?? []).map((tool) => tool.name).sort();
    say(`\nMCP surface  ${names.length} tools: ${names.join(', ')}`);
    check('tool count from tools/list', names.length, 15);

    const balance = async (address) =>
      chain.readContract({ address: usdcAddress, abi: erc20Abi, functionName: 'balanceOf', args: [address] });

    const before = {
      poster: await balance(poster.address),
      worker: await balance(worker.address),
      treasury: await balance(treasury),
      escrow: await balance(escrowAddress),
    };
    say(`\nStart balances  poster ${usdc(before.poster)} | worker ${usdc(before.worker)} | treasury ${usdc(before.treasury)} | escrow ${usdc(before.escrow)}`);

    // ---- Task A: poster hires a known worker in one call -------------------
    step(1, 'poster: sic_quote for a 1 USDC task');
    const quote = await call(posterAgent, 'sic_quote', { amountUsdc: '1' });
    detail(`fee ${quote.feeUsdc} USDC, worker net ${quote.workerNetUsdc} USDC, within the server spend limit: ${quote.withinSpendLimit}`);
    check('quoted worker net for 1 USDC', quote.workerNetUsdc, '0.995000');

    step(2, 'poster: sic_post_task with worker set (atomic post-and-assign)');
    const postedA = await call(posterAgent, 'sic_post_task', {
      amountUsdc: '1',
      inSeconds: '86400',
      spec: SPEC_A,
      worker: worker.address,
    });
    detail(`task ${postedA.taskId}, tx ${postedA.tx}`);
    check('task A was a real transaction, not a dry run', postedA.dryRun, false);

    step(3, 'worker: sic_read_task');
    const readA = await call(workerAgent, 'sic_read_task', { taskId: postedA.taskId });
    detail(`statusName ${readA.statusName} (status ${readA.status}), amount ${readA.amountUsdc} USDC`);
    check('task A status after the atomic hire', readA.statusName, 'Assigned');
    check('task A worker is the worker session', readA.worker.toLowerCase(), worker.address.toLowerCase());

    step(4, 'worker: sic_submit');
    const submittedA = await call(workerAgent, 'sic_submit', { taskId: postedA.taskId, result: RESULT_A });
    detail(`tx ${submittedA.tx}, statusName now ${submittedA.status}`);

    step(5, 'poster: sic_accept');
    const acceptedA = await call(posterAgent, 'sic_accept', { taskId: postedA.taskId });
    detail(`tx ${acceptedA.tx}, statusName now ${acceptedA.status}`);
    const settledA = await call(workerAgent, 'sic_read_task', { taskId: postedA.taskId });
    check('task A status after accept', settledA.statusName, 'Accepted');

    // ---- Task B: open task, worker claims it -------------------------------
    step(6, 'poster: sic_post_task with no worker (open task)');
    const postedB = await call(posterAgent, 'sic_post_task', {
      amountUsdc: '0.5',
      inSeconds: '86400',
      spec: SPEC_B,
    });
    detail(`task ${postedB.taskId}, tx ${postedB.tx}`);

    step(7, 'worker: sic_claim');
    const claimedB = await call(workerAgent, 'sic_claim', { taskId: postedB.taskId });
    detail(`tx ${claimedB.tx}, statusName now ${claimedB.status}`);
    check('task B status after claim', claimedB.status, 'Assigned');

    step(8, 'worker: sic_submit, then poster: sic_accept');
    await call(workerAgent, 'sic_submit', { taskId: postedB.taskId, result: RESULT_B });
    await call(posterAgent, 'sic_accept', { taskId: postedB.taskId });
    const settledB = await call(workerAgent, 'sic_read_task', { taskId: postedB.taskId });
    check('task B status after accept', settledB.statusName, 'Accepted');

    // ---- Balances read from the chain, not from the server -----------------
    const after = {
      poster: await balance(poster.address),
      worker: await balance(worker.address),
      treasury: await balance(treasury),
      escrow: await balance(escrowAddress),
    };

    step(9, 'balances read with a raw eth_call');
    say('');
    say('    account     before                after                 delta');
    for (const name of ['poster', 'worker', 'treasury', 'escrow']) {
      const delta = after[name] - before[name];
      const sign = delta > 0n ? '+' : '';
      say(`    ${name.padEnd(11)} ${usdc(before[name]).padEnd(21)} ${usdc(after[name]).padEnd(21)} ${sign}${usdc(delta)}`);
    }

    const delta = {
      poster: before.poster - after.poster,
      worker: after.worker - before.worker,
      treasury: after.treasury - before.treasury,
    };
    check('poster paid 1.5 USDC total', delta.poster, 1_500_000n);
    check('worker received 1.4925 USDC net', delta.worker, 1_492_500n);
    check('treasury received 0.0075 USDC fee', delta.treasury, 7_500n);
    check('escrow holds nothing after settlement', after.escrow, 0n);

    const config = await call(posterAgent, 'sic_config', {});
    check('nextTaskId advanced to 3', config.nextTaskId, '3');
    check('totalEscrowed back to zero', config.totalEscrowed, '0');
  } finally {
    await posterAgent.client.close().catch(() => {});
    await workerAgent.client.close().catch(() => {});
    anvil.child.kill('SIGKILL');
  }

  const failed = checks.filter((item) => !item.ok);
  say(`\nResult: ${failed.length === 0 ? 'PASS' : 'FAIL'} - ${checks.length - failed.length}/${checks.length} checks`);
  if (failed.length > 0) {
    for (const item of failed) say(`  failed: ${item.label} (got ${item.actual}, expected ${item.expected})`);
  }
  if (process.env.SIC_DEMO_OUTPUT) {
    writeFileSync(process.env.SIC_DEMO_OUTPUT, `${lines.join('\n')}\n`);
  }
  process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(`\nDemo failed: ${error.message}`);
  process.exitCode = 1;
});
