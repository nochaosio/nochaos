# Home > Overview

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:42 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/overview/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 21 verificações ok, 0 falhas, 0 ressalvas de UX | 50 s

## Objetivo

Verificar que a Overview reflete o tráfego enviado (serviço na saúde de serviços, throughput > 0), que a saúde dos componentes não mostra nenhum "down" e que a página funciona nos três formatos.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`

## Passos

1. Enviar 40 requisições (10 erros = 25 %), 6 logs e 3 eventos
2. Consultar `/api/red/services`, `/api/red/overview`, `/api/insights`, `/api/health`
3. Abrir `/` (escuro, claro, celular), recortar KPIs, "Service health" e "Stack health"
4. Abrir `/?env=qa-vazio` (estado vazio)

## Entrada (valores exatos)

- `qa-ov-<RUN>-web` -> `qa-ov-<RUN>`, 40 x `GET /api/orders`, 10 com erro

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. RED do serviço: 40 chamadas, 25 %
2. overview com rps > 0
3. health sem componente down
4. Overview lista o serviço

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão tráfego aceita (HTTP 200) | ok | 200,200 |
| 3 | API | logs aceitos | ok |  |
| 4 | API | eventos aceitos | ok |  |
| 5 | API | RED: 40 chamadas, 25 % de erro | ok | 40.0 / 0.25 |
| 6 | API | overview com rps > 0 | ok | {"apdex":0.8258196721311475,"error_rate":0.16188524590163936,"p95_ms":293.984,"rps":0.5422222222222223,"services":11} |
| 7 | API | insights responde | ok |  |
| 8 | API | health: nenhum componente down | ok | metrics=ok traces=ok logs=ok events=ok grafana=ok jaeger=ok |
| 9 | Tela | Overview: renderiza sem erro de tela | ok | 1997 chars, em / |
| 10 | Tela | Overview: mostra os dados enviados | ok | qa-ov-q6aed13a9, /Throughput/i |
| 11 | UX | Overview [dark]: sem erros no console | ok |  |
| 12 | UX | Overview [dark]: sem chamadas de API falhando | ok |  |
| 13 | UX | Overview [dark]: utilizável em < 5 s | ok | 0.9 s, dados em 0.9 s |
| 14 | UX | Overview [light]: sem erros no console | ok |  |
| 15 | UX | Overview [light]: sem chamadas de API falhando | ok |  |
| 16 | UX | Overview [light]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 17 | UX | Overview [mobile]: sem erros no console | ok |  |
| 18 | UX | Overview [mobile]: sem chamadas de API falhando | ok |  |
| 19 | UX | Overview [mobile]: utilizável em < 5 s | ok | 0.5 s, dados em 0.5 s |
| 20 | UX | Overview [390px]: sem rolagem horizontal | ok | 0px |
| 21 | UX | Overview em ambiente sem dados: estado vazio explicado | ok | Overview Pro plan, environment qa-vazio, past 15 minutes qa-vazio Past 15 minutes No services reporting in this range Health from error rate (≥ 1% degraded, ≥ 5 |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/?range=15m` | desktop, tema escuro | 0.9 s | 0.9 s | sim | 0 | 0 | - |
| `/?range=15m` | desktop, tema claro | 0.4 s | 0.4 s | sim | 0 | 0 | - |
| `/?range=15m` | celular 390 px | 0.5 s | 0.5 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- KPIs da Overview: [results/01-overview-kpis.png](results/01-overview-kpis.png)

  ![KPIs da Overview](results/01-overview-kpis.png)
- Saúde dos serviços (inclui o do run): [results/02-overview-service-health.png](results/02-overview-service-health.png)

  ![Saúde dos serviços (inclui o do run)](results/02-overview-service-health.png)
- Saúde da pilha do tenant: [results/03-overview-stack-health.png](results/03-overview-stack-health.png)

  ![Saúde da pilha do tenant](results/03-overview-stack-health.png)
- Ingestão de dados: [results/04-overview-ingestao.png](results/04-overview-ingestao.png)

  ![Ingestão de dados](results/04-overview-ingestao.png)
- KPIs da Overview (tema claro): [results/05-overview-kpis-light.png](results/05-overview-kpis-light.png)

  ![KPIs da Overview (tema claro)](results/05-overview-kpis-light.png)
- KPIs da Overview (celular 390 px): [results/06-overview-kpis-mobile.png](results/06-overview-kpis-mobile.png)

  ![KPIs da Overview (celular 390 px)](results/06-overview-kpis-mobile.png)
- Overview filtrada por um ambiente sem dados: [results/07-overview-vazio.png](results/07-overview-vazio.png)

  ![Overview filtrada por um ambiente sem dados](results/07-overview-vazio.png)
- Saída completa: [results/result.json](results/result.json)
