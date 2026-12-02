import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConnectSteps, TestResult } from './AiMcp.jsx';

const URL = 'https://nochaos.io/mcp';
const KEY = 'mcp_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
const html = (el) => renderToStaticMarkup(el).replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

describe('ConnectSteps', () => {
  it('renders the Claude Code commands with the key that was just created', () => {
    const out = html(<ConnectSteps client="claude" url={URL} plainKey={KEY} />);
    expect(out).toContain(`export NOCHAOS_MCP_KEY=${KEY}`);
    expect(out).toContain('claude mcp add --transport http --scope user nochaos');
    expect(out).toContain('data-snippet="claude-project"');
    // The project variant reads the env var: the key appears only in the personal setup.
    expect(out.split(KEY).length - 1).toBe(1);
    expect(out).toContain('Bearer ${NOCHAOS_MCP_KEY}');
  });

  it('renders the Codex setup with the env var and no key in config.toml', () => {
    const out = html(<ConnectSteps client="codex" url={URL} plainKey={KEY} />);
    expect(out).toContain('--bearer-token-env-var NOCHAOS_MCP_KEY');
    expect(out).toContain('bearer_token_env_var = "NOCHAOS_MCP_KEY"');
    expect(out.split(KEY).length - 1).toBe(1);
  });

  it('renders placeholders until a key exists', () => {
    const out = html(<ConnectSteps client="json" url={URL} />);
    expect(out).toContain('Bearer mcp_...');
    expect(out).not.toContain(KEY);
  });
});

describe('TestResult', () => {
  it('shows nothing, testing, connected and failed', () => {
    expect(html(<TestResult state={null} />)).toBe('');
    expect(html(<TestResult state={{ running: true }} />)).toContain('Testing the connection');
    const ok = html(<TestResult state={{ ok: true, account: 'acme', environment: 'production', tools: 31 }} />);
    expect(ok).toContain('Connected to "acme", environment production: 31 tools available.');
    expect(ok).toContain('role="status"');
    const bad = html(<TestResult state={{ ok: false, error: 'The key is invalid, expired or revoked. Create a new one.' }} />);
    expect(bad).toContain('Connection failed: The key is invalid, expired or revoked.');
    expect(bad).toContain('role="alert"');
  });
});
