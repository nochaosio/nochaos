#!/usr/bin/env bash
# MCP suite: the protocol and data checks, then the real AI clients. Each
# script makes its own account (admin create-account + module-optin mcp,
# deleted at the end: account.mjs), so AUDIT_KUBECTL must reach the cluster.
#   ./run.sh mcp           AI_MODELS=sonnet,haiku ./run.sh mcp
set -uo pipefail
cd "$(dirname "$0")/../.."
node suites/mcp/test.mjs; t=$?
if command -v claude >/dev/null; then node suites/mcp/ai.mjs; a=$?; else echo "SKIP  mcp-ai — claude CLI not installed"; a=0; fi
# Claude Code and Codex connected like /ai says, on a temporary account (clients.mjs).
if [ "${MCP_CLIENTS:-1}" = 1 ] && command -v claude >/dev/null; then node suites/mcp/clients.mjs; k=$?; else echo "SKIP  mcp-clients"; k=0; fi
exit $(( t || a || k ))
