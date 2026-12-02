# Metrics > Metrics explorer

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:42 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/metrics/explorer/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 26 verificações ok, 0 falhas, 0 ressalvas de UX | 17 s

## Objetivo

Verificar que gauge, contador cumulativo, up-down counter e histograma OTLP chegam com os nomes Prometheus esperados (sufixos de unidade e _total), rótulos de recurso, rate e quantil exatos, e que o explorer embutido consulta a métrica.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`

## Passos

1. Enviar 7 pontos (a cada 30 s, de 4 min a 1 min atrás) de cada métrica
2. Consultar por PromQL (proxy do Grafana) último valor, rate, histograma e quantil
3. Consultar a API de séries e o autocomplete de nomes
4. Abrir `/metrics` (explorer embutido) e recortar o iframe

## Entrada (valores exatos)

- Recurso: `service.name=qa-met-<RUN>`, `cloud.region=sa-east-1`
- `qa.<RUN>.queue.depth` gauge `{item}`: 10..16, atributo `queue=emails`
- `qa.<RUN>.requests` soma cumulativa `{request}`: 0, 300, ..., 1800 (10/s)
- `qa.<RUN>.connections` up-down counter: 42
- `qa.<RUN>.payload.size` gauge `By`: 2048
- `qa.<RUN>.request.duration` histograma `s`: 100 amostras, limites [0.1, 0.5, 1], baldes [50, 40, 10, 0], soma 10

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. `qa_<RUN>_queue_depth` = 16 com rótulos `queue`, `cloud_region`
2. `qa_<RUN>_requests_total` = 1800 e rate 10/s (± 0,5)
3. `qa_<RUN>_connections` = 42 (sem _total)
4. `qa_<RUN>_payload_size_bytes` = 2048
5. histograma `_seconds_count` 100, `_sum` 10, baldes cumulativos 50/90/100/100, p50 = 0,1
6. séries e autocomplete incluem as métricas
7. explorer embutido carrega

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas aceitas (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | gauge: último valor 16 (unidade {item} sai do nome) | ok | 16 |
| 4 | API | rótulos de recurso e do ponto | ok | {"__name__":"qa_q6aed13a9_queue_depth","cloud_region":"sa-east-1","deployment_environment_name":"qa-feat","queue":"emails","scope_name":"nochaos-e2e","scope_version":"unknown","service_name":"q |
| 5 | API | contador: sufixo _total e valor 1800 | ok | 1800 |
| 6 | API | contador: rate 10/s | ok | 10 |
| 7 | API | up-down counter: 42 sem _total | ok | 42 |
| 8 | API | unidade By vira _bytes | ok | 2048 |
| 9 | API | histograma: _seconds_count 100 | ok | 100 |
| 10 | API | histograma: _sum 10 | ok | 10 |
| 11 | API | histograma: baldes cumulativos | ok | {"1":100,"+Inf":100,"0.1":50,"0.5":90} |
| 12 | API | histograma: p50 = 0,1 s | ok | 0.1 |
| 13 | API | API de séries lista as séries do run (>= 6) | ok | 10 |
| 14 | API | autocomplete de nomes inclui a métrica | ok | 220 nomes |
| 15 | Tela | Metrics explorer: renderiza sem erro de tela | ok | 312 chars, em /metrics |
| 16 | Tela | Metrics explorer: mostra os dados enviados | ok | /Metrics explorer/i |
| 17 | UX | Metrics explorer [dark]: sem erros no console | ok |  |
| 18 | UX | Metrics explorer [dark]: sem chamadas de API falhando | ok |  |
| 19 | UX | Metrics explorer [dark]: utilizável em < 5 s | ok | 1.5 s, dados em 1.5 s |
| 20 | UX | Metrics explorer [light]: sem erros no console | ok |  |
| 21 | UX | Metrics explorer [light]: sem chamadas de API falhando | ok |  |
| 22 | UX | Metrics explorer [light]: utilizável em < 5 s | ok | 0.9 s, dados em 0.9 s |
| 23 | UX | Metrics explorer [mobile]: sem erros no console | ok |  |
| 24 | UX | Metrics explorer [mobile]: sem chamadas de API falhando | ok |  |
| 25 | UX | Metrics explorer [mobile]: utilizável em < 5 s | ok | 0.7 s, dados em 0.7 s |
| 26 | UX | Metrics explorer [390px]: sem rolagem horizontal | ok | 0px |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/metrics?range=15m` | desktop, tema escuro | 1.5 s | 1.5 s | sim | 0 | 0 | - |
| `/metrics?range=15m` | desktop, tema claro | 0.9 s | 0.9 s | sim | 0 | 0 | - |
| `/metrics?range=15m` | celular 390 px | 0.7 s | 0.7 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU**

## Evidências

- Explorer de métricas (Grafana/VictoriaMetrics) embutido: [results/01-metrics-explorer.png](results/01-metrics-explorer.png)

  ![Explorer de métricas (Grafana/VictoriaMetrics) embutido](results/01-metrics-explorer.png)
- Explorer de métricas (Grafana/VictoriaMetrics) embutido (tema claro): [results/02-metrics-explorer-light.png](results/02-metrics-explorer-light.png)

  ![Explorer de métricas (Grafana/VictoriaMetrics) embutido (tema claro)](results/02-metrics-explorer-light.png)
- Explorer de métricas (Grafana/VictoriaMetrics) embutido (celular 390 px): [results/03-metrics-explorer-mobile.png](results/03-metrics-explorer-mobile.png)

  ![Explorer de métricas (Grafana/VictoriaMetrics) embutido (celular 390 px)](results/03-metrics-explorer-mobile.png)
- Saída completa: [results/result.json](results/result.json)
