# Settings > AI / MCP: API de chaves e /mcp recusam com o módulo desligado

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:04 UTC (run `s6af13854011`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/ai-mcp/02-api-mcp-recusada/test.mjs` (na raiz do repositório).

**Veredito: BLOQUEADO** (módulo mcp desligado para a conta (modules.mcp=false)) | 4 verificações ok, 0 falhas, 0 ressalvas de UX | 1 s

## Objetivo

Desligar o módulo tem de valer no servidor, não só no menu: criar chave MCP e chamar /mcp precisam ser recusados.

## Pré-condições

1. Conta `e2e-tests` com `modules.mcp=false`

## Passos

1. `GET /api/mcp/tokens`
2. `POST /api/mcp/tokens {"name":"qa-s-<RUN>"}`
3. `POST /mcp` sem chave e com uma chave inventada

## Entrada (valores exatos)

- Nome da chave `qa-s-<RUN>`; chave inventada `mcp_qa_s_invalida`

`<RUN>` nesta execução: `s6af13854011`.

## Resultado esperado

1. Criação recusada (403/404) sem criar nada
2. /mcp 401/403/404 nos dois casos
3. BLOQUEADO: módulo desligado

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | criar chave MCP recusado com o módulo desligado | ok | HTTP 404 this module is turned off for this account |
| 3 | API | /mcp sem chave recusado | ok | HTTP 401 |
| 4 | API | /mcp com chave inventada recusado | ok | HTTP 401 |

Observações da execução:

- GET /api/mcp/tokens: HTTP 404 {"error":"this module is turned off for this account"}


### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**BLOQUEADO**

## Evidências

_sem prints_
- Saída completa: [results/result.json](results/result.json)
