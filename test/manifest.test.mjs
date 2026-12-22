// The manifest is the integration, so the manifest gets tests: safe defaults,
// a declared setting for every variable it passes, and no key material in the
// repository.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadManifest, loadServerConfig, resolvePlaceholders, safetyState } from '../demo/lib/manifest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(ROOT, 'gemini-extension.json');

test('the manifest declares the extension name, a context file and one MCP server', () => {
  const manifest = loadManifest(MANIFEST);
  assert.equal(manifest.name, 'sic-escrow-gemini');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.contextFileName, 'GEMINI.md');
  assert.ok(statSync(path.join(ROOT, manifest.contextFileName)).isFile());
  assert.deepEqual(Object.keys(manifest.mcpServers), ['sic']);
});

test('every environment variable the server receives is a declared setting', () => {
  const manifest = loadManifest(MANIFEST);
  const declared = new Set((manifest.settings ?? []).map((setting) => setting.envVar));
  const passed = Object.keys(manifest.mcpServers.sic.env ?? {});
  assert.ok(passed.length > 0);
  for (const name of passed) {
    assert.ok(declared.has(name), `${name} is passed to the server but not declared as a setting`);
  }
});

test('the defaults are the safe ones: no writes, no mainnet, no key, 5 USDC cap', () => {
  const config = loadServerConfig(MANIFEST, {});
  const state = safetyState(config.env);
  assert.equal(state.writes, false);
  assert.equal(state.mainnet, false);
  assert.equal(state.hasKey, false);
  assert.equal(config.env.SIC_MCP_MAX_TASK_USDC, '5');
  assert.equal(config.env.SIC_RPC_URL, 'https://mainnet.base.org');
  assert.equal(config.env.SIC_ESCROW_ADDRESS, '0x6a156bb17046cb941b79ac7691b242163f98a472');
});

test('the manifest runs the published package through npx', () => {
  const config = loadServerConfig(MANIFEST, {});
  assert.equal(config.command, 'npx');
  assert.deepEqual(config.args, ['-y', 'sic-escrow-mcp']);
});

test('a configured setting replaces the default', () => {
  const config = loadServerConfig(MANIFEST, { SIC_MAINNET: 'true', SIC_MCP_ALLOW_WRITES: 'true' });
  const state = safetyState(config.env);
  assert.equal(state.mainnet, true);
  assert.equal(state.writes, true);
});

test('the signing key is marked sensitive and never has a default value', () => {
  const manifest = loadManifest(MANIFEST);
  const key = manifest.settings.find((setting) => setting.envVar === 'SIC_PRIVATE_KEY');
  assert.ok(key, 'SIC_PRIVATE_KEY must be a declared setting');
  assert.equal(key.sensitive, true);
  assert.equal(manifest.mcpServers.sic.env.SIC_PRIVATE_KEY, '${SIC_PRIVATE_KEY:-}');
});

test('placeholder resolution matches Gemini CLI: $VAR, ${VAR} and ${VAR:-default}', () => {
  assert.equal(resolvePlaceholders('${A:-fallback}', {}), 'fallback');
  assert.equal(resolvePlaceholders('${A:-fallback}', { A: 'set' }), 'set');
  assert.equal(resolvePlaceholders('$A/b', { A: 'x' }), 'x/b');
  assert.equal(resolvePlaceholders('${A}', {}), '${A}');
  assert.throws(() => resolvePlaceholders('${A}', {}, { strict: true }), /Unresolved placeholder/);
});

test('no source or config file carries a 32-byte hex key', () => {
  const skip = new Set(['node_modules', '.cache', '.git']);
  // Only files that could plausibly carry a secret. Transaction hashes and
  // spec hashes in docs/run-output.txt are public on-chain values.
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      if (skip.has(entry)) continue;
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(mjs|js|json|toml|yml|yaml)$/.test(entry)) {
        const text = readFileSync(full, 'utf8');
        for (const match of text.matchAll(/0x[0-9a-fA-F]{64}/g)) {
          offenders.push(`${path.relative(ROOT, full)}: ${match[0].slice(0, 10)}…`);
        }
      }
    }
  };
  walk(ROOT);
  assert.deepEqual(offenders, [], `key-shaped literals found: ${offenders.join(', ')}`);
});

test('the custom commands are valid TOML with a prompt', () => {
  const dir = path.join(ROOT, 'commands', 'sic');
  const files = readdirSync(dir).filter((name) => name.endsWith('.toml'));
  assert.deepEqual(files.sort(), ['board.toml', 'deliver.toml', 'hire.toml', 'quote.toml']);
  for (const file of files) {
    const text = readFileSync(path.join(dir, file), 'utf8');
    assert.match(text, /^description = "/m, `${file} needs a description`);
    assert.match(text, /^prompt = """/m, `${file} needs a prompt block`);
  }
});
