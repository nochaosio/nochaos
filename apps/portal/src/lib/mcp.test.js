import { describe, expect, it, vi } from 'vitest';
import { CLIENTS, KEY_ENV, PLACEHOLDER, explainFailure, keyState, snippets, testConnection } from './mcp.js';

const URL = 'https://nochaos.io/mcp';
const KEY = 'mcp_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

describe('snippets', () => {
  it('fills the key in the personal setup of every client', () => {
    for (const [client] of CLIENTS) {
      const all = snippets(client, URL, KEY).map((s) => s.code).join('\n');
      expect(all).toContain(KEY);
      expect(all).toContain(URL);
      expect(all).not.toContain(PLACEHOLDER);
    }
  });

  it('shows a placeholder when no key was just created', () => {
    for (const [client] of CLIENTS) {
      const all = snippets(client, URL, '').map((s) => s.code).join('\n');
      expect(all).toContain(PLACEHOLDER);
      expect(all).not.toMatch(/mcp_[A-Za-z0-9]{10,}/);
    }
  });

  it('gives Claude Code the documented commands, user and project scope', () => {
    const s = Object.fromEntries(snippets('claude', URL, KEY).map((x) => [x.id, x.code]));
    expect(s['claude-user']).toContain(`export ${KEY_ENV}=${KEY}`);
    expect(s['claude-user']).toContain(`claude mcp add --transport http --scope user nochaos ${URL}`);
    expect(s['claude-user']).toContain(`--header "Authorization: Bearer $${KEY_ENV}"`);
    // The project file a team commits reads the key from the environment, never the literal key.
    expect(s['claude-project']).toContain('--scope project');
    expect(s['claude-project']).toContain(`'Authorization: Bearer \${${KEY_ENV}}'`);
    expect(s['claude-project']).not.toContain(KEY);
    const file = JSON.parse(s['claude-mcp-json']);
    expect(file.mcpServers.nochaos).toEqual({ type: 'http', url: URL, headers: { Authorization: `Bearer \${${KEY_ENV}}` } });
    expect(s['claude-mcp-json']).not.toContain(KEY);
    expect(s['claude-check']).toContain("claude 'List my services with the highest error rate in the last hour'");
  });

  it('gives Codex a bearer token variable, never the key in config.toml', () => {
    const s = Object.fromEntries(snippets('codex', URL, KEY).map((x) => [x.id, x.code]));
    expect(s['codex-add']).toContain(`codex mcp add nochaos --url ${URL} --bearer-token-env-var ${KEY_ENV}`);
    expect(s['codex-toml']).toBe(`[mcp_servers.nochaos]\nurl = "${URL}"\nbearer_token_env_var = "${KEY_ENV}"`);
    expect(s['codex-toml']).not.toContain(KEY);
  });

  it('writes a valid mcp.json for other clients', () => {
    const json = JSON.parse(snippets('json', URL, KEY)[0].code);
    expect(json.mcpServers.nochaos.headers.Authorization).toBe(`Bearer ${KEY}`);
  });

  it('never uses the middle dot', () => {
    for (const [client] of CLIENTS) for (const s of snippets(client, URL, KEY)) expect(s.title + s.code).not.toContain('·');
  });
});

describe('keyState', () => {
  const now = Date.parse('2026-11-14T12:00:00Z');
  it('tells active, expired and revoked keys apart', () => {
    expect(keyState({}, now)).toBe('active');
    expect(keyState({ expires_at: '2026-11-20T00:00:00Z' }, now)).toBe('active');
    expect(keyState({ expires_at: '2026-11-13T00:00:00Z' }, now)).toBe('expired');
    expect(keyState({ revoked_at: '2026-11-13T00:00:00Z', expires_at: '2026-11-20T00:00:00Z' }, now)).toBe('revoked');
  });
});

const reply = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

describe('testConnection', () => {
  it('runs initialize then tools/list with the key, like an MCP client', async () => {
    const fetchImpl = vi.fn()
      .mockReturnValueOnce(reply(200, { jsonrpc: '2.0', id: 1, result: { instructions: 'Read-only access to the telemetry of the nochaos account "acme". Environments: production. This key reads only the environment "production": tools...' } }))
      .mockReturnValueOnce(reply(200, { jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'whoami' }, { name: 'list_services' }] } }));
    const r = await testConnection(URL, KEY, fetchImpl);
    expect(r).toEqual({ ok: true, account: 'acme', environment: 'production', tools: 2 });
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe(URL);
    expect(opts.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(opts.credentials).toBe('omit');
    expect(JSON.parse(opts.body).method).toBe('initialize');
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body).method).toBe('tools/list');
  });

  it('explains a revoked or expired key', async () => {
    const fetchImpl = vi.fn().mockReturnValue(reply(401, { error: { message: 'invalid or revoked MCP key' } }));
    const r = await testConnection(URL, KEY, fetchImpl);
    expect(r.ok).toBe(false);
    expect(r.status).toBe(401);
    expect(r.error).toMatch(/invalid, expired or revoked/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('explains the module being off and a network failure', async () => {
    expect((await testConnection(URL, KEY, () => reply(403, { error: { message: 'MCP is not enabled for this account (feature flag module.mcp)' } }))).error).toBe('MCP is not enabled for this account.');
    expect((await testConnection(URL, KEY, () => Promise.reject(new Error('offline')))).error).toMatch(/could not be reached/);
    expect(explainFailure(429)).toMatch(/Too many calls/);
  });
});
