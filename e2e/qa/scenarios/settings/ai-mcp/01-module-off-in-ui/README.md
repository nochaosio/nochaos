# Settings > AI / MCP: módulo desligado, o que a tela mostra

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 03:04 UTC (run `s6af1384e010`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/settings/ai-mcp/01-modulo-desligado-na-tela/test.mjs` (na raiz do repositório).

**Veredito: BLOQUEADO** (módulo mcp desligado para a conta (modules.mcp=false)) | 4 verificações ok, 0 falhas, 1 ressalvas de UX | 5 s

## Objetivo

Quem procura "AI / MCP" (ou recebe o link /ai) numa conta sem o módulo deve entender que ele está desligado e como pedir, em vez de cair em outra página sem explicação.

## Pré-condições

1. Conta `e2e-tests` com `modules.mcp=false`

## Passos

1. Ler `modules.mcp` em `/api/me`
2. Abrir o menu de Settings (Get started) e procurar "AI / MCP"
3. Abrir `/ai` direto
4. Conferir onde terminou e o que a tela explica

## Entrada (valores exatos)

- Nenhuma

`<RUN>` nesta execução: `s6af1384e010`.

## Resultado esperado

1. Se ligado: tela "AI / MCP" com "New MCP key"
2. Se desligado: BLOQUEADO; registrar se /ai explica e oferece pedir acesso ou redireciona em silêncio

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | UX | abrir /setup: utilizável em < 5 s | ok | 2.4 s |
| 3 | UX | abrir /ai: utilizável em < 5 s | ok | 1.9 s |
| 4 | Tela | menu esconde o item de um módulo desligado | ok | oculto |
| 5 | UX | /ai explica que o módulo está desligado e como pedir | ressalva | terminou em /: Overview All environments Past 1 hour 15 services critical Health from error rate (≥ 1% degraded, ≥  |

Observações da execução:

- modules.mcp: false
- item "AI / MCP" no menu de Settings: ausente

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] AI / MCP desligado: /ai volta em silêncio para a Overview**. Link /ai numa conta sem o módulo termina em / sem nenhuma mensagem (App.jsx:65 Gate -> <Navigate to="/" />). Datadog/New Relic mostram a página do recurso com "request access/upgrade".
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**BLOQUEADO**

## Evidências

- Onde /ai termina: /: [results/01-onde-termina.png](results/01-onde-termina.png)

  ![Onde /ai termina: /](results/01-onde-termina.png)
- Saída completa: [results/result.json](results/result.json)
