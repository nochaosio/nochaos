# Settings > AI / MCP

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:39 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/ai-mcp/test.mjs` (na raiz do repositório).

**Veredito: BLOQUEADO** (módulo mcp desligado para a conta (modules.mcp=false)) | 2 verificações ok, 0 falhas, 1 ressalvas de UX | 4 s

## Objetivo

Verificar se AI / MCP está disponível para a conta; se desligado, como a rota e o menu se comportam e se o cliente tem como pedir acesso. O fluxo completo com chave MCP e cliente de IA está em suites/mcp (conta própria).

## Pré-condições

1. Conta `e2e-tests`

## Passos

1. Ler `modules.mcp` em `/api/me`
2. `GET /api/mcp/tokens` e `POST /mcp` sem chave
3. Abrir `/ai` e conferir onde termina
4. Conferir o item "AI / MCP" no menu de Settings

## Entrada (valores exatos)

- Nenhuma

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. Se ligado: tela de chaves MCP
2. Se desligado: explicação e caminho para pedir acesso (não redirecionar em silêncio)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | POST /mcp sem chave é recusado (401/403/404) | ok | HTTP 401 |
| 3 | UX | rota desligada explica e oferece pedir acesso | ressalva | terminou em / |

Observações da execução:

- modules.mcp: false
- GET /api/mcp/tokens: HTTP 404 {"error":"this module is turned off for this account"}

- /ai termina em: /; item no menu: false

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[média] AI / MCP desligado: /ai volta em silêncio para a Overview, sem como pedir acesso** (já conhecido: producao-prontidao "AI/MCP desligado para quase todos, sem como o cliente pedir"). Confirmado: /ai -> /; item no menu: false.
Detalhes, reprodução e correção sugerida em [../FINDINGS.md](../FINDINGS.md).

## Veredito

**BLOQUEADO**

## Evidências

- Onde /ai termina: [results/01-ai-redirect.png](results/01-ai-redirect.png)

  ![Onde /ai termina](results/01-ai-redirect.png)
- Saída completa: [results/result.json](results/result.json)
