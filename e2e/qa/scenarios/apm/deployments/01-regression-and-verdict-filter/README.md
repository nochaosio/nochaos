# APM > Deployments: versão com mais erros vira regressão

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 04:33 UTC (run `s6af14d17001`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/apm/deployments/01-regressao-e-filtro-de-veredito/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 19 verificações ok, 0 falhas, 0 ressalvas de UX | 437 s

## Objetivo

Como o Deployment Tracking do Datadog: depois de um deploy ruim, a lista diz "Regression" sem a pessoa comparar gráficos, e o filtro por veredito acha os deploys problemáticos.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Job Flink de deployments ativo (veredito 5 min após o primeiro span da versão nova, mínimo de 50 amostras)

## Passos

1. Enviar `GET /api/items` do api: 120 req em 1.0.0 sem erro (9 a 7 min atrás) e 80 req em 2.0.0 com 40 erros (6 min atrás até agora)
2. Esperar o veredito na API (até 8 min)
3. Abrir APM > Deployments e filtrar pelo api
4. Conferir `1.0.0 → 2.0.0`, o selo do veredito e Regressions 1 / 1
5. Clicar em "Regression" e depois em "Improvement"

## Entrada (valores exatos)

- `qa-s-<RUN>-api` v1.0.0: 120 x `GET /api/items`, 20 ms, 0 erro
- v2.0.0: 80 x `GET /api/items`, 20 ms, 40 com HTTP 500 (`UpstreamError: bad gateway`), 50 %

`<RUN>` nesta execução: `s6af14d17001`.

## Resultado esperado

1. API: deployment 2.0.0, previous 1.0.0, verdict `regression`
2. Linha: `1.0.0 → 2.0.0`, selo Regression, Regressions `1 / 1`
3. Filtro Regression: URL `verdict=regression` e a linha continua
4. Filtro Improvement: a linha some

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão do tráfego 1.0.0 aceita (HTTP 200) | ok | 200,200 |
| 3 | API | ingestão do tráfego 2.0.0 aceita (HTTP 200) | ok | 200,200 |
| 4 | API | API: deployment 2.0.0 detectado com previous 1.0.0 | ok | previous 1.0.0 |
| 5 | API | API: veredito regression | ok | regression (1/1 operações, checkpoint 5 min) |
| 6 | UX | abrir /deployments: utilizável em < 5 s | ok | 2.8 s |
| 7 | Tela | digitar "qa-s-s6af14d17001-api" em "Filter by service or version" | ok |  |
| 8 | Tela | tela mostra qa-s-s6af14d17001-api, 1.0.0, 2.0.0 | ok |  |
| 9 | Tela | 1 linha do api com 1.0.0 → 2.0.0 | ok | qa-s-s6af14d17001-api qa-scn 1.0.0 → 2.0.0 7 min ago Completed 100% Regression latest at 5 min 1 / 1 80 50% +50.00 pp 24 ms 0% |
| 10 | Tela | linha com selo Regression e Regressions 1 / 1 | ok | qa-s-s6af14d17001-api qa-scn 1.0.0 → 2.0.0 7 min ago Completed 100% Regression latest at 5 min 1 / 1 80 50% +50.00 pp 24 ms 0% |
| 11 | Tela | clicar em "Regression" | ok |  |
| 12 | Tela | URL contém /verdict=regression/ | ok | /deployments?range=1h&theme=kanagawa&verdict=regression |
| 13 | Tela | filtro Regression mantém o deploy do api | ok |  |
| 14 | Tela | clicar em "Improvement" | ok |  |
| 15 | Tela | URL contém /verdict=improvement/ | ok | /deployments?range=1h&theme=kanagawa&verdict=improvement |
| 16 | Tela | filtro Improvement esconde o deploy do api | ok |  |
| 17 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 18 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 19 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- erros enviados na 2.0.0: 40 de 80

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Deploy 1.0.0 → 2.0.0 marcado como regressão: [results/01-linha-regressao.png](results/01-linha-regressao.png)

  ![Deploy 1.0.0 → 2.0.0 marcado como regressão](results/01-linha-regressao.png)
- Saída completa: [results/result.json](results/result.json)
