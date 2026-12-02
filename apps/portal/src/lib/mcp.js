// Connecting an AI assistant to the MCP server (docs/mcp.md): ready-to-paste
// setup per client, and the "Test connection" check the /ai page runs in the
// browser against <portal>/mcp with the key that was just created.

/** The environment variable every snippet reads the key from. */
export const KEY_ENV = 'NOCHAOS_MCP_KEY';
export const SERVER_NAME = 'nochaos';
export const TEST_PROMPT = 'List my services with the highest error rate in the last hour';
export const PLACEHOLDER = 'mcp_...';
export const EXPIRY_DAYS = [7, 30, 90];

export const CLIENTS = [
  ['claude', 'Claude Code'],
  ['codex', 'Codex'],
  ['json', 'Other MCP clients'],
];

const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * Setup for one client. key is the plaintext key (only right after it is
 * created) or empty for the placeholder. Each entry: { id, title, lang, code }.
 * Personal setups write the key only to the user's own config; project setups
 * (files a team commits) never contain it and read ${NOCHAOS_MCP_KEY}.
 */
export function snippets(client, url, key) {
  const k = key || PLACEHOLDER;
  const exportKey = `export ${KEY_ENV}=${k}`;
  if (client === 'claude') {
    return [
      { id: 'claude-user', title: 'Add it for you, in every project (user scope)', lang: 'bash',
        code: `${exportKey}\nclaude mcp add --transport http --scope user ${SERVER_NAME} ${url} \\\n  --header "Authorization: Bearer $${KEY_ENV}"` },
      { id: 'claude-project', title: 'Share it with a repository (.mcp.json, no key inside)', lang: 'bash',
        code: `claude mcp add --transport http --scope project ${SERVER_NAME} ${url} \\\n  --header 'Authorization: Bearer \${${KEY_ENV}}'` },
      { id: 'claude-mcp-json', title: '.mcp.json it writes (commit it; each developer exports their own key)', lang: 'json',
        code: JSON.stringify({ mcpServers: { [SERVER_NAME]: { type: 'http', url, headers: { Authorization: `Bearer \${${KEY_ENV}}` } } } }, null, 2) },
      { id: 'claude-check', title: 'Check and ask', lang: 'bash',
        code: `claude mcp list\nclaude ${sh(TEST_PROMPT)}` },
    ];
  }
  if (client === 'codex') {
    return [
      { id: 'codex-add', title: 'Add it (the key stays in your environment, not in the config)', lang: 'bash',
        code: `${exportKey}\ncodex mcp add ${SERVER_NAME} --url ${url} --bearer-token-env-var ${KEY_ENV}` },
      { id: 'codex-toml', title: 'Or by hand in ~/.codex/config.toml (or a trusted project\'s .codex/config.toml)', lang: 'toml',
        code: `[mcp_servers.${SERVER_NAME}]\nurl = "${url}"\nbearer_token_env_var = "${KEY_ENV}"` },
      { id: 'codex-check', title: 'Check and ask', lang: 'bash',
        code: `codex mcp list\ncodex ${sh(TEST_PROMPT)}` },
    ];
  }
  return [
    { id: 'json-mcp', title: 'Cursor, Claude Desktop, VS Code and other clients (mcp.json)', lang: 'json',
      code: JSON.stringify({ mcpServers: { [SERVER_NAME]: { type: 'http', url, headers: { Authorization: `Bearer ${k}` } } } }, null, 2) },
    { id: 'json-curl', title: 'Any HTTP client (JSON-RPC over Streamable HTTP)', lang: 'bash',
      code: `curl -s ${url} -H "Authorization: Bearer ${k}" \\\n  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'` },
  ];
}

/** State of a key in the list: active, expired or revoked. */
export function keyState(t, now = Date.now()) {
  if (t.revoked_at) return 'revoked';
  if (t.expires_at && Date.parse(t.expires_at) <= now) return 'expired';
  return 'active';
}

const rpcBody = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });

/** Why a test failed, in words a user can act on. */
export function explainFailure(status, message) {
  if (status === 401) return 'The key is invalid, expired or revoked. Create a new one.';
  if (status === 403 && /not enabled/i.test(message || '')) return 'MCP is not enabled for this account.';
  if (status === 429) return 'Too many calls with this key in the last minute. Wait and try again.';
  if (status === 0) return 'The MCP server could not be reached. Check your connection and try again.';
  return message || `HTTP ${status}`;
}

/**
 * Test connection: initialize, then tools/list, exactly as an MCP client does.
 * Resolves { ok: true, account, environment, tools } or { ok: false, status, error }.
 */
export async function testConnection(url, key, fetchImpl = globalThis.fetch) {
  const call = async (id, method, params) => {
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
        body: rpcBody(id, method, params),
        credentials: 'omit',
      });
    } catch {
      return { status: 0, error: 'unreachable' };
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok || data?.error) return { status: res.ok ? 500 : res.status, error: data?.error?.message || `HTTP ${res.status}` };
    return { status: res.status, result: data?.result };
  };
  const init = await call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'nochaos-portal', version: '1' } });
  if (init.error) return { ok: false, status: init.status, error: explainFailure(init.status, init.error) };
  const list = await call(2, 'tools/list');
  if (list.error) return { ok: false, status: list.status, error: explainFailure(list.status, list.error) };
  const instructions = init.result?.instructions || '';
  const account = instructions.match(/account "([^"]+)"/)?.[1] || '';
  const environment = instructions.match(/reads only the environment "([^"]+)"/)?.[1] || '';
  return { ok: true, account, environment, tools: (list.result?.tools || []).length };
}
