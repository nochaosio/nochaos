# Logs > Log patterns: filtrar por severidade

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:46 UTC (run `s6af13400005`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/logs/patterns/02-filtrar-por-severidade/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 21 verificações ok, 0 falhas, 1 ressalvas de UX | 43 s

## Objetivo

Os botões de severidade do cartão Patterns deixam só os templates daquele nível; o filtro deveria ficar na URL para compartilhar a visão.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar as 50 linhas para `qa-s-<RUN>-lpsev`
2. Abrir Log patterns e buscar o serviço
3. Clicar em "Error"
4. Clicar em "Warn"
5. Clicar em "All"
6. Recarregar a página com "Error" ligado

## Entrada (valores exatos)

- 3 templates: login INFO 30, pagamento ERROR 15, cache WARN 5

`<RUN>` nesta execução: `s6af13400005`.

## Resultado esperado

1. Error: 1 linha (pagamento, 15)
2. Warn: 1 linha (cache, 5)
3. All: 3 linhas
4. API `severity=error` devolve o mesmo template
5. URL guarda filtro (ressalva se não)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão das 50 linhas (gzip e JSON) aceita | ok | 200,200,200 |
| 3 | API | API: 3 templates | ok | 3 |
| 4 | API | API severity=error: só o de pagamento | ok | 1 |
| 5 | UX | abrir /log-patterns: utilizável em < 5 s | ok | 2.5 s |
| 6 | Tela | digitar "qa-s-s6af13400005-lpsev" em "Search templates or services" | ok |  |
| 7 | Tela | tela mostra cache miss | ok |  |
| 8 | Tela | clicar em "Error" | ok |  |
| 9 | Tela | Error esconde o template INFO | ok |  |
| 10 | Tela | Error: 1 linha, a do pagamento com 15 | ok | 1 linhas |
| 11 | Tela | clicar em "Warn" | ok |  |
| 12 | Tela | tela mostra cache miss | ok |  |
| 13 | Tela | Warn esconde o de pagamento | ok |  |
| 14 | Tela | Warn: 1 linha | ok | 1 linhas |
| 15 | Tela | clicar em "All" | ok |  |
| 16 | Tela | tela mostra logged in, payment, cache miss | ok |  |
| 17 | Tela | All: 3 linhas de volta | ok |  |
| 18 | Tela | clicar em "Error" | ok |  |
| 19 | UX | filtro de severidade e busca ficam na URL (link compartilhável) | ressalva | ?range=15m&theme=kanagawa |
| 20 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 21 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 22 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


### Defeitos encontrados neste teste

- **[baixa] Log patterns: filtros (severidade, serviço, busca, ordem) não vão para a URL**. Ao filtrar, a URL continua só com `range`; recarregar ou compartilhar o link perde o filtro. Os estados são useState locais em apps/portal/src/pages/LogPatterns.jsx (service, severity, sort, search). Datadog/New Relic mantêm a consulta na URL.
Detalhes, reprodução e correção sugerida em [FINDINGS.md](../../../FINDINGS.md).

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Filtro Error: só o template de pagamento: [results/01-sev-error.png](results/01-sev-error.png)

  ![Filtro Error: só o template de pagamento](results/01-sev-error.png)
- Saída completa: [results/result.json](results/result.json)
