# APM > Deployments

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:39 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/apm/deployments/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 31 verificações ok, 0 falhas, 0 ressalvas de UX | 76 s

## Objetivo

Verificar que uma nova `service.version` é detectada como deployment, com a versão anterior correta e o detalhe de rollout/regressões.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`
3. Job Flink de deployments ativo (o rastreador só considera deployment após 100 spans do serviço)

## Passos

1. Enviar 120 requisições do api em `service.version=1.0.0` (5 a 3 min atrás)
2. Enviar 30 requisições em `2.0.0` (agora), com latência maior (regressão)
3. Consultar `GET /api/deployments?range=1h` até api 2.0.0 aparecer (até 5 min)
4. Consultar o detalhe
5. Abrir `/deployments` e `/deployments/<id>`; estado vazio

## Entrada (valores exatos)

- `qa-dep-<RUN>-api` v1.0.0: 120 x `GET /api/items` 20 ms
- v2.0.0: 30 x `GET /api/items` 300 ms

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. Deployment api 2.0.0 com previous_version 1.0.0
2. Detalhe HTTP 200 com o serviço
3. Tela mostra 2.0.0 e o detalhe abre

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão v1.0.0 aceita (HTTP 200) | ok | 200,200 |
| 3 | API | ingestão v2.0.0 aceita (HTTP 200) | ok | 200,200 |
| 4 | API | deployment api 2.0.0 detectado | ok | previous 1.0.0, verdict pending |
| 5 | API | detalhe do deployment | ok | HTTP 200 |
| 6 | API | versão anterior 1.0.0 | ok | 1.0.0 |
| 7 | Tela | Deployments: renderiza sem erro de tela | ok | 700 chars, em /deployments |
| 8 | Tela | Deployments: mostra os dados enviados | ok | qa-dep-q6aed13a9-api, 2.0.0 |
| 9 | UX | Deployments [dark]: sem erros no console | ok |  |
| 10 | UX | Deployments [dark]: sem chamadas de API falhando | ok |  |
| 11 | UX | Deployments [dark]: utilizável em < 5 s | ok | 0.6 s, dados em 0.6 s |
| 12 | UX | Deployments [light]: sem erros no console | ok |  |
| 13 | UX | Deployments [light]: sem chamadas de API falhando | ok |  |
| 14 | UX | Deployments [light]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 15 | UX | Deployments [mobile]: sem erros no console | ok |  |
| 16 | UX | Deployments [mobile]: sem chamadas de API falhando | ok |  |
| 17 | UX | Deployments [mobile]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 18 | UX | Deployments [390px]: sem rolagem horizontal | ok | 0px |
| 19 | Tela | Deployment detail: renderiza sem erro de tela | ok | 1057 chars, em /deployments/1de476640c056a87 |
| 20 | Tela | Deployment detail: mostra os dados enviados | ok | 2.0.0, Compared with |
| 21 | UX | Deployment detail [dark]: sem erros no console | ok |  |
| 22 | UX | Deployment detail [dark]: sem chamadas de API falhando | ok |  |
| 23 | UX | Deployment detail [dark]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 24 | UX | Deployment detail [light]: sem erros no console | ok |  |
| 25 | UX | Deployment detail [light]: sem chamadas de API falhando | ok |  |
| 26 | UX | Deployment detail [light]: utilizável em < 5 s | ok | 0.3 s, dados em 0.3 s |
| 27 | UX | Deployment detail [mobile]: sem erros no console | ok |  |
| 28 | UX | Deployment detail [mobile]: sem chamadas de API falhando | ok |  |
| 29 | UX | Deployment detail [mobile]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 30 | UX | Deployment detail [390px]: sem rolagem horizontal | ok | 0px |
| 31 | UX | Deployments sem dados: estado vazio explicado | ok | APM Deployments Every new service.version, its rollout and whether it made any operation slower or more error-prone than the previous version. How verdicts work |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)
- veredito do deployment: pending (latência 20 ms -> 300 ms)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/deployments?range=1h` | desktop, tema escuro | 0.6 s | 0.6 s | sim | 0 | 0 | - |
| `/deployments?range=1h` | desktop, tema claro | 0.4 s | 0.4 s | sim | 0 | 0 | - |
| `/deployments?range=1h` | celular 390 px | 0.4 s | 0.4 s | sim | 0 | 0 | 0 px |
| `/deployments/1de476640c056a87` | desktop, tema escuro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/deployments/1de476640c056a87` | desktop, tema claro | 0.3 s | 0.3 s | sim | 0 | 0 | - |
| `/deployments/1de476640c056a87` | celular 390 px | 0.4 s | 0.4 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- KPIs de Deployments: [results/01-deployments-kpis.png](results/01-deployments-kpis.png)

  ![KPIs de Deployments](results/01-deployments-kpis.png)
- Linha do deployment qa-dep-q6aed13a9-api 2.0.0: [results/02-deployments-linha.png](results/02-deployments-linha.png)

  ![Linha do deployment qa-dep-q6aed13a9-api 2.0.0](results/02-deployments-linha.png)
- KPIs de Deployments (tema claro): [results/03-deployments-kpis-light.png](results/03-deployments-kpis-light.png)

  ![KPIs de Deployments (tema claro)](results/03-deployments-kpis-light.png)
- KPIs de Deployments (celular 390 px): [results/04-deployments-kpis-mobile.png](results/04-deployments-kpis-mobile.png)

  ![KPIs de Deployments (celular 390 px)](results/04-deployments-kpis-mobile.png)
- Veredito e comparação 1.0.0 -> 2.0.0: [results/05-deployment-resumo.png](results/05-deployment-resumo.png)

  ![Veredito e comparação 1.0.0 -> 2.0.0](results/05-deployment-resumo.png)
- Latência p95 antes e depois: [results/06-deployment-latencia.png](results/06-deployment-latencia.png)

  ![Latência p95 antes e depois](results/06-deployment-latencia.png)
- Veredito e comparação 1.0.0 -> 2.0.0 (tema claro): [results/07-deployment-resumo-light.png](results/07-deployment-resumo-light.png)

  ![Veredito e comparação 1.0.0 -> 2.0.0 (tema claro)](results/07-deployment-resumo-light.png)
- Veredito e comparação 1.0.0 -> 2.0.0 (celular 390 px): [results/08-deployment-resumo-mobile.png](results/08-deployment-resumo-mobile.png)

  ![Veredito e comparação 1.0.0 -> 2.0.0 (celular 390 px)](results/08-deployment-resumo-mobile.png)
- Estado vazio: [results/09-deployments-vazio.png](results/09-deployments-vazio.png)

  ![Estado vazio](results/09-deployments-vazio.png)
- Saída completa: [results/result.json](results/result.json)
