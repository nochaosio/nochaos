# APM > Services

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:40 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/apm/services/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 41 verificações ok, 0 falhas, 0 ressalvas de UX | 84 s

## Objetivo

Verificar que a lista de serviços e o detalhe de um serviço mostram exatamente as chamadas, a taxa de erro e os endpoints do tráfego enviado (métricas RED derivadas de spans SERVER).

## Pré-condições

1. Conta `e2e-tests` (plano Pro) com sessão válida
2. Chave de API no ambiente `qa-feat` (criada pelo teste e revogada no fim)
3. Pipeline de traces do tenant ativo

## Passos

1. Enviar por OTLP/HTTP JSON 60 requisições `web -> api` (cada uma com span CLIENT no web, SERVER no api e um span de banco)
2. Consultar `GET /api/red/services?range=15m` até o serviço aparecer e comparar chamadas e taxa de erro
3. Consultar `GET /api/red/services/<api>?range=15m` e verificar os endpoints
4. Abrir `/services`, filtrar por `<RUN>` no campo "Filter services" e conferir as linhas (desktop escuro, claro e celular)
5. Abrir `/services/<api>` (KPIs) e a aba Endpoints
6. Abrir `/services` com filtro que não casa com nada para ver o estado vazio

## Entrada (valores exatos)

- Serviços: `qa-svc-<RUN>-web` (chamador) e `qa-svc-<RUN>-api` (chamado), `service.version=1.0.0`
- 40 x `GET /api/orders` (10 com erro HTTP 500, exceção `PaymentDeclined: card declined`), duração 40 ms, uma a cada 1 s, de 5 min atrás em diante
- 20 x `GET /api/users` (sem erro), 15 ms
- Total SERVER do api: 60 chamadas, 10 erros (16,67 %)

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. API: api com 60 chamadas em 15 min (rps x 900) e taxa de erro 0,1667 (± 0,005)
2. API: p50 <= p95 <= p99
3. API: detalhe lista `/api/orders` e `/api/users`
4. Tela: as duas linhas aparecem filtrando por `<RUN>`; detalhe mostra os KPIs; aba Endpoints mostra os dois endpoints
5. Sem erro de JavaScript, sem API falhando, sem rolagem horizontal no celular

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | ingestão OTLP aceita (HTTP 200) | ok | 200,200 |
| 3 | API | api: 60 chamadas em 15 min | ok | 60.00 de 60 |
| 4 | API | api: taxa de erro 10/60 | ok | 0.1667 de 0.1667 |
| 5 | API | api: percentis ordenados | ok | p50 38.912499999999994 p95 41.24125 p99 41.44825 |
| 6 | API | web também listado (spans SERVER próprios? não: só CLIENT) | ok | web não listado (só tem spans CLIENT; esperado) |
| 7 | API | detalhe: endpoints /api/orders e /api/users | ok | HTTP 200 |
| 8 | Tela | Services: renderiza sem erro de tela | ok | 1025 chars, em /services |
| 9 | Tela | Services: mostra os dados enviados | ok | qa-svc-q6aed13a9-api |
| 10 | UX | Services [dark]: sem erros no console | ok |  |
| 11 | UX | Services [dark]: sem chamadas de API falhando | ok |  |
| 12 | UX | Services [dark]: utilizável em < 5 s | ok | 0.6 s, dados em 1.4 s |
| 13 | UX | Services [light]: sem erros no console | ok |  |
| 14 | UX | Services [light]: sem chamadas de API falhando | ok |  |
| 15 | UX | Services [light]: utilizável em < 5 s | ok | 0.7 s, dados em 1.5 s |
| 16 | UX | Services [mobile]: sem erros no console | ok |  |
| 17 | UX | Services [mobile]: sem chamadas de API falhando | ok |  |
| 18 | UX | Services [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 1.1 s |
| 19 | UX | Services [390px]: sem rolagem horizontal | ok | 0px |
| 20 | Tela | Service detail: renderiza sem erro de tela | ok | 1027 chars, em /services/qa-svc-q6aed13a9-api |
| 21 | Tela | Service detail: mostra os dados enviados | ok | Throughput, Error rate |
| 22 | UX | Service detail [dark]: sem erros no console | ok |  |
| 23 | UX | Service detail [dark]: sem chamadas de API falhando | ok |  |
| 24 | UX | Service detail [dark]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 25 | UX | Service detail [light]: sem erros no console | ok |  |
| 26 | UX | Service detail [light]: sem chamadas de API falhando | ok |  |
| 27 | UX | Service detail [light]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 28 | UX | Service detail [mobile]: sem erros no console | ok |  |
| 29 | UX | Service detail [mobile]: sem chamadas de API falhando | ok |  |
| 30 | UX | Service detail [mobile]: utilizável em < 5 s | ok | 0.5 s, dados em 0.5 s |
| 31 | UX | Service detail [390px]: sem rolagem horizontal | ok | 0px |
| 32 | Tela | Service endpoints: renderiza sem erro de tela | ok | 386 chars, em /services/qa-svc-q6aed13a9-api |
| 33 | Tela | Service endpoints: mostra os dados enviados | ok | /api/orders, /api/users |
| 34 | UX | Service endpoints [dark]: sem erros no console | ok |  |
| 35 | UX | Service endpoints [dark]: sem chamadas de API falhando | ok |  |
| 36 | UX | Service endpoints [dark]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 37 | UX | Service endpoints [mobile]: sem erros no console | ok |  |
| 38 | UX | Service endpoints [mobile]: sem chamadas de API falhando | ok |  |
| 39 | UX | Service endpoints [mobile]: utilizável em < 5 s | ok | 0.4 s, dados em 0.4 s |
| 40 | UX | Service endpoints [390px]: sem rolagem horizontal | ok | 0px |
| 41 | UX | Services: filtro sem resultado mostra "No service matches the filter" | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/services?range=15m` | desktop, tema escuro | 0.6 s | 1.4 s | sim | 0 | 0 | - |
| `/services?range=15m` | desktop, tema claro | 0.7 s | 1.5 s | sim | 0 | 0 | - |
| `/services?range=15m` | celular 390 px | 0.3 s | 1.1 s | sim | 0 | 0 | 0 px |
| `/services/qa-svc-q6aed13a9-api?range=15m` | desktop, tema escuro | 0.4 s | 0.4 s | sim | 0 | 0 | - |
| `/services/qa-svc-q6aed13a9-api?range=15m` | desktop, tema claro | 0.4 s | 0.4 s | sim | 0 | 0 | - |
| `/services/qa-svc-q6aed13a9-api?range=15m` | celular 390 px | 0.5 s | 0.5 s | sim | 0 | 0 | 0 px |
| `/services/qa-svc-q6aed13a9-api?tab=endpoints&range=15m` | desktop, tema escuro | 0.4 s | 0.4 s | sim | 0 | 0 | - |
| `/services/qa-svc-q6aed13a9-api?tab=endpoints&range=15m` | celular 390 px | 0.4 s | 0.4 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

Critério: FALHOU se algum número da API ou da tela difere do enviado; ressalvas de UX não reprovam.

## Evidências

- Lista de serviços filtrada pelo run: api com taxa de erro e latências: [results/01-services-lista-filtrada.png](results/01-services-lista-filtrada.png)

  ![Lista de serviços filtrada pelo run: api com taxa de erro e latências](results/01-services-lista-filtrada.png)
- Lista de serviços filtrada pelo run: api com taxa de erro e latências (tema claro): [results/02-services-lista-filtrada-light.png](results/02-services-lista-filtrada-light.png)

  ![Lista de serviços filtrada pelo run: api com taxa de erro e latências (tema claro)](results/02-services-lista-filtrada-light.png)
- Lista de serviços filtrada pelo run: api com taxa de erro e latências (celular 390 px): [results/03-services-lista-filtrada-mobile.png](results/03-services-lista-filtrada-mobile.png)

  ![Lista de serviços filtrada pelo run: api com taxa de erro e latências (celular 390 px)](results/03-services-lista-filtrada-mobile.png)
- KPIs do serviço api (throughput, error rate, p95, apdex): [results/04-service-detail-kpis.png](results/04-service-detail-kpis.png)

  ![KPIs do serviço api (throughput, error rate, p95, apdex)](results/04-service-detail-kpis.png)
- KPIs do serviço api (throughput, error rate, p95, apdex) (tema claro): [results/05-service-detail-kpis-light.png](results/05-service-detail-kpis-light.png)

  ![KPIs do serviço api (throughput, error rate, p95, apdex) (tema claro)](results/05-service-detail-kpis-light.png)
- KPIs do serviço api (throughput, error rate, p95, apdex) (celular 390 px): [results/06-service-detail-kpis-mobile.png](results/06-service-detail-kpis-mobile.png)

  ![KPIs do serviço api (throughput, error rate, p95, apdex) (celular 390 px)](results/06-service-detail-kpis-mobile.png)
- Aba Endpoints: /api/orders e /api/users: [results/07-service-endpoints.png](results/07-service-endpoints.png)

  ![Aba Endpoints: /api/orders e /api/users](results/07-service-endpoints.png)
- Aba Endpoints: /api/orders e /api/users (celular 390 px): [results/08-service-endpoints-mobile.png](results/08-service-endpoints-mobile.png)

  ![Aba Endpoints: /api/orders e /api/users (celular 390 px)](results/08-service-endpoints-mobile.png)
- Estado vazio do filtro: [results/09-services-estado-vazio.png](results/09-services-estado-vazio.png)

  ![Estado vazio do filtro](results/09-services-estado-vazio.png)
- Saída completa: [results/result.json](results/result.json)
