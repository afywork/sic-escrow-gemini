// Reads the extension manifest and resolves the MCP server config the same way
// Gemini CLI does, so the demo runs the extension's own config instead of a
// hand-written copy of it.
//
// Gemini CLI resolves `$VAR`, `${VAR}` and `${VAR:-default}` in every string of
// `gemini-extension.json` against the extension's settings (and process.env).
// See packages/cli/src/utils/envVarResolver.ts and
// packages/cli/src/config/extension-manager.ts in google-gemini/gemini-cli.

import { readFileSync } from 'node:fs';

const PLACEHOLDER = /\$(?:(\w+)|{([^}]+?)(?::-([^}]*))?})/g;

export function resolvePlaceholders(value, env = {}, { strict = false } = {}) {
  if (typeof value !== 'string') return value;
  return value.replace(PLACEHOLDER, (match, bare, braced, fallback) => {
    const name = bare || braced || '';
    if (!name) return match;
    const raw = env[name];
    if (typeof raw === 'string' && raw !== '') return raw;
    if (fallback !== undefined) return fallback;
    if (strict) throw new Error(`Unresolved placeholder ${match} in the extension manifest.`);
    return match;
  });
}

function resolveDeep(value, env, options) {
  if (Array.isArray(value)) return value.map((item) => resolveDeep(item, env, options));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, resolveDeep(item, env, options)]),
    );
  }
  return resolvePlaceholders(value, env, options);
}

export function loadManifest(manifestPath) {
  return JSON.parse(readFileSync(manifestPath, 'utf8'));
}

/// The environment the MCP server will see: the manifest's own `env` block with
/// placeholders resolved, plus nothing else. `strict` turns a typo in a
/// placeholder into an error instead of passing the literal `${...}` through.
export function loadServerConfig(manifestPath, env = {}, { serverName = 'sic', strict = true } = {}) {
  const manifest = loadManifest(manifestPath);
  const server = manifest.mcpServers?.[serverName];
  if (!server) throw new Error(`The manifest has no mcpServers.${serverName} entry.`);
  const resolved = resolveDeep(server, env, { strict });
  return {
    manifest,
    name: serverName,
    command: resolved.command,
    args: resolved.args ?? [],
    env: resolved.env ?? {},
  };
}

export function flag(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

/// The two switches this extension promises to keep off by default.
export function safetyState(env) {
  return {
    writes: flag(env.SIC_MCP_ALLOW_WRITES),
    mainnet: flag(env.SIC_MAINNET),
    hasKey: typeof env.SIC_PRIVATE_KEY === 'string' && env.SIC_PRIVATE_KEY.length > 0,
  };
}
