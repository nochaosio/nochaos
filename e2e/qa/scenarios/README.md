# qa/scenarios: individual scenarios per menu item

Each portal menu item has several scenarios, one per folder
(`<area>/<item>/<NN-name>/`), each with a `test.mjs` and a desk-test
`README.md` (goal, preconditions, steps, input, expected, actual, verdict,
screenshots). A scenario runs alone, in its own process, with its own data
(names carry the RUN_ID) and does what a manual tester does: opens the page,
clicks, types, checks what changed on screen and in the URL, and cross-checks
with the API.

It complements `qa/features/` (one view per page: data, themes, phone, timings).
Defects found: [FINDINGS.md](FINDINGS.md).

The scenarios and this catalog are in English. Per-scenario reports written
before the switch still show Portuguese titles and checks; reports regenerate
in English on the next run.

```
qa/scenarios/run.sh                      # all (3 in parallel), cleans up the account and regenerates this catalog
qa/scenarios/run.sh apm/traces           # the scenarios of one item
qa/scenarios/run.sh apm/traces/03        # one scenario
node qa/scenarios/apm/traces/03-*/test.mjs   # directly (creates its own key in the qa-scn environment)
```

Account `e2e-tests` (Pro plan), keys in the `qa-scn` environment (created and
deleted by the run). Verdict criteria are the same as in qa/features: **FAILED**
when a number differs from what was sent, the page breaks or the API answers 5xx;
**PASSED WITH NOTES** with UX notes or a recorded UX defect; **BLOCKED** when the
module is turned off for the account.

Totals: PASSED WITH NOTES 26, PASSED 94, BLOCKED 6 (126 scenarios in 35 menu items).

### AI > Agent runs

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [execução de agente listada com seus passos](ai/agent-runs/01-run-with-steps/README.md) | **PASSED WITH NOTES** | 23 ok, 0 failed, 1 notes | 1 | 2026-11-09 03:40 |
| 02 | [loop de ferramenta detectado](ai/agent-runs/02-tool-loop/README.md) | **PASSED WITH NOTES** | 17 ok, 0 failed, 1 notes | 1 | 2026-11-09 03:09 |
| 03 | [execução descontrolada (runaway) marcada](ai/agent-runs/03-runaway-run/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:09 |

### AI > LLM overview

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [custo e tokens por modelo batem com os spans enviados](ai/llm-overview/01-cost-and-tokens-per-model/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:08 |
| 02 | [filtrar por modelo clicando na tabela Models](ai/llm-overview/02-filter-by-model-in-table/README.md) | **PASSED** | 20 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:08 |
| 03 | [filtrar por serviço pela tabela Services](ai/llm-overview/03-filter-by-service-and-clear/README.md) | **PASSED** | 21 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:09 |
| 04 | [modelo sem preço avisa, e filtro sem dados mostra o estado vazio](ai/llm-overview/04-unpriced-model-and-empty/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:09 |

### AI > Prices and budget

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [preço próprio de um modelo recalcula o custo](ai/prices/01-custom-price-recalculates-cost/README.md) | **PASSED** | 27 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:13 |
| 02 | [sobrescrever um preço de lista e restaurar o padrão](ai/prices/02-override-and-restore-list-price/README.md) | **PASSED WITH NOTES** | 31 ok, 0 failed, 1 notes | 1 | 2026-11-09 03:10 |
| 03 | [orçamento mensal estourado aparece no overview](ai/prices/03-budget-exceeded/README.md) | **PASSED WITH NOTES** | 23 ok, 0 failed, 1 notes | 1 | 2026-11-09 03:10 |
| 04 | [validação do formulário e busca no catálogo](ai/prices/04-validate-form-and-search/README.md) | **PASSED** | 31 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:10 |

### Alerts

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [criar regra APM de taxa de erro pelo editor](alerts/01-create-apm-rule-in-editor/README.md) | **PASSED** | 29 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:05 |
| 02 | [editar o limiar e ver a regra recuperar](alerts/02-edit-threshold-and-recover/README.md) | **PASSED** | 24 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:50 |
| 03 | [filtrar, silenciar e excluir pela lista](alerts/03-silence-filter-and-delete-from-list/README.md) | **PASSED** | 29 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:06 |
| 04 | [trocar o tipo da regra no editor mantém o formulário válido](alerts/04-switch-type-in-editor/README.md) | **PASSED** | 34 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:53 |

### APM > Deployments

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [versão com mais erros vira regressão](apm/deployments/01-regression-and-verdict-filter/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-11-09 04:33 |
| 02 | [detalhe compara a versão anterior com a nova](apm/deployments/02-detail-compares-versions/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-11-09 04:33 |
| 03 | [filtrar por serviço e por versão](apm/deployments/03-filter-by-service-and-version/README.md) | **PASSED WITH NOTES** | 18 ok, 0 failed, 2 notes | 1 | 2026-11-09 04:40 |

### APM > Errors

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [grupos de erro com a contagem exata](apm/errors/01-groups-with-exact-count/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-11-09 04:29 |
| 02 | [abrir um grupo e ver o stack trace](apm/errors/02-open-group-stack-trace/README.md) | **PASSED** | 20 ok, 0 failed, 0 notes | 0 | 2026-11-09 04:31 |
| 03 | [filtrar grupos por serviço, tipo e mensagem](apm/errors/03-filter-by-service-and-type/README.md) | **PASSED WITH NOTES** | 17 ok, 0 failed, 2 notes | 1 | 2026-11-09 04:31 |

### APM > Failure patterns

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [retry storm detectado e filtro por tipo](apm/failure-patterns/01-retry-storm-in-list-and-type-filter/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-11-09 04:42 |
| 02 | [detalhe do retry storm com os números](apm/failure-patterns/02-detail-with-retry-numbers/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-11-09 04:43 |
| 03 | [estados vazios e filtro de serviço](apm/failure-patterns/03-empty-states-and-service-filter/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-11-09 04:42 |

### APM > Service map

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [focar um serviço e ver as dependências em tabela](apm/service-map/01-focus-service-and-table/README.md) | **PASSED** | 22 ok, 0 failed, 0 notes | 0 | 2026-11-09 04:22 |
| 02 | [clicar num nó abre o painel do serviço](apm/service-map/02-click-node-opens-panel/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-11-09 04:23 |
| 03 | [aresta com erro marcada e filtro de bancos](apm/service-map/03-error-edge-and-databases/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-11-09 04:23 |

### APM > Services

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [filter services by name](apm/services/01-filter-services/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-11-09 16:01 |
| 02 | [ordenar por taxa de erro](apm/services/02-sort-by-error-rate/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-11-09 01:36 |
| 03 | [abrir o detalhe de um serviço pela lista](apm/services/03-open-detail-from-list/README.md) | **PASSED** | 14 ok, 0 failed, 0 notes | 0 | 2026-11-09 01:36 |
| 04 | [logs do serviço por severidade e texto](apm/services/04-service-logs-by-severity/README.md) | **PASSED** | 21 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:45 |

### APM > Traces

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [buscar por serviço, operação e duração mínima](apm/traces/01-search-by-service-operation-duration/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-11-09 04:27 |
| 02 | [filtrar só traces com erro](apm/traces/02-errors-only-filter/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-11-09 04:26 |
| 03 | [abrir um trace com erro e ver o waterfall e a exceção](apm/traces/03-open-trace-waterfall-exception/README.md) | **PASSED WITH NOTES** | 20 ok, 0 failed, 1 notes | 0 | 2026-11-09 04:28 |

### Events > Event explorer

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [eventos listados e detalhe](events/explorer/01-events-listed-and-detail/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:51 |
| 02 | [filtrar por tipo, status e origem](events/explorer/02-filter-by-type-and-status/README.md) | **PASSED** | 26 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:51 |
| 03 | [busca por texto livre](events/explorer/03-free-text-search/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:52 |
| 04 | [console SQL com contagem exata](events/explorer/04-sql-console-exact-count/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:54 |
| 05 | [SQL inválido e escrita recusada](events/explorer/05-invalid-sql-and-write-refused/README.md) | **PASSED** | 29 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:54 |

### Frontend > Sessions

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [sessão listada com páginas, erro e visitante identificado](frontend/sessions/01-session-with-pages-and-error/README.md) | **PASSED** | 20 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:12 |
| 02 | [buscar, filtrar por erro, ordenar, faceta e limpar filtros](frontend/sessions/02-filters-search-and-clear/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:12 |
| 03 | [sem replay no plano, sem link de compartilhamento, atributos clicáveis](frontend/sessions/03-no-replay-and-share/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:12 |
| 04 | [sessão inexistente, busca sem resultado e ambiente vazio](frontend/sessions/04-missing-session-and-empty/README.md) | **PASSED** | 12 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:12 |

### Frontend > Web vitals

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [LCP p75 por página bate com o medido no navegador](frontend/web-vitals/01-lcp-p75-per-page/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:13 |
| 02 | [CLS e INP por página batem com o medido no navegador](frontend/web-vitals/02-cls-and-inp-per-page/README.md) | **PASSED** | 14 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:10 |
| 03 | [da página lenta para as sessões que passaram por ela](frontend/web-vitals/03-page-opens-sessions/README.md) | **PASSED** | 21 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:11 |
| 04 | [dispositivos, drill-down para sessões e estado vazio](frontend/web-vitals/04-devices-and-empty-state/README.md) | **PASSED WITH NOTES** | 16 ok, 0 failed, 2 notes | 1 | 2026-11-09 03:11 |

### Heartbeats

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [criar um heartbeat pela tela](heartbeats/01-create-from-ui/README.md) | **PASSED WITH NOTES** | 17 ok, 0 failed, 0 notes | 1 | 2026-11-09 02:56 |
| 02 | [pingar pela URL mostrada no cartão](heartbeats/02-ping-via-shown-url/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:56 |
| 03 | [silêncio dispara e o próximo ping recupera](heartbeats/03-silence-fires-and-recovers/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:06 |
| 04 | [excluir pela tela](heartbeats/04-delete-from-ui/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:56 |

### Infrastructure > Hosts

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [filtrar hosts por nome e por sistema operacional](infrastructure/hosts/01-filter-hosts/README.md) | **PASSED WITH NOTES** | 20 ok, 0 failed, 2 notes | 1 | 2026-11-09 03:03 |
| 02 | [status pelo uso de CPU, memória e disco](infrastructure/hosts/02-status-from-usage/README.md) | **PASSED** | 22 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:03 |
| 03 | [abrir o detalhe de um host](infrastructure/hosts/03-open-host-detail/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:03 |
| 04 | [cabeçalhos alinhados com as colunas](infrastructure/hosts/04-aligned-columns/README.md) | **PASSED** | 38 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:03 |
| 05 | [host que parou de reportar](infrastructure/hosts/05-host-stopped-reporting/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:04 |

### Infrastructure > Kubernetes

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [nós e pods do cluster](infrastructure/kubernetes/01-cluster-nodes-and-pods/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:04 |
| 02 | [escolher o cluster](infrastructure/kubernetes/02-cluster-selector/README.md) | **PASSED** | 25 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:40 |
| 03 | [alternar entre pods e workloads](infrastructure/kubernetes/03-toggle-pods-and-workloads/README.md) | **PASSED WITH NOTES** | 19 ok, 0 failed, 1 notes | 0 | 2026-11-09 03:04 |
| 04 | [filtrar por namespace](infrastructure/kubernetes/04-filter-by-namespace/README.md) | **PASSED WITH NOTES** | 22 ok, 0 failed, 1 notes | 1 | 2026-11-09 03:04 |

### Logs > Log explorer

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [search by text](logs/explorer/01-search-by-text/README.md) | **PASSED WITH NOTES** | 14 ok, 0 failed, 1 notes | 0 | 2026-11-09 16:01 |
| 02 | [filtrar por severidade](logs/explorer/02-filter-by-severity/README.md) | **PASSED WITH NOTES** | 21 ok, 0 failed, 1 notes | 0 | 2026-11-09 03:41 |
| 03 | [log com trace_id abre o trace](logs/explorer/03-log-with-trace-opens-trace/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:45 |
| 04 | [explorer embutido e troca de intervalo](logs/explorer/04-embedded-explorer-and-range/README.md) | **PASSED WITH NOTES** | 15 ok, 0 failed, 1 notes | 0 | 2026-11-09 02:44 |
| 05 | [busca sem resultado](logs/explorer/05-search-without-results/README.md) | **PASSED** | 11 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:44 |

### Logs > Log patterns

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [três templates com contagens exatas](logs/patterns/01-three-templates-with-counts/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:52 |
| 02 | [filtrar por severidade](logs/patterns/02-filter-by-severity/README.md) | **PASSED WITH NOTES** | 21 ok, 0 failed, 1 notes | 1 | 2026-11-09 02:46 |
| 03 | [abrir um padrão e ir ao Log explorer](logs/patterns/03-open-pattern-and-go-to-explorer/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:46 |
| 04 | [ordenar e marcadores NEW/SURGE](logs/patterns/04-sort-and-markers/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:47 |
| 05 | [filtrar por serviço e busca sem resultado](logs/patterns/05-filter-without-results/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:47 |

### Metrics > Dashboards

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [lista de dashboards provisionados](metrics/dashboards/01-dashboard-list/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:53 |
| 02 | [abrir o RED e escolher o serviço (celular)](metrics/dashboards/02-open-service-red-on-phone/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:53 |
| 03 | [RED do serviço no desktop](metrics/dashboards/03-service-red-on-desktop/README.md) | **PASSED WITH NOTES** | 11 ok, 0 failed, 1 notes | 0 | 2026-11-09 02:53 |
| 04 | [trocar o intervalo do dashboard](metrics/dashboards/04-change-dashboard-range/README.md) | **PASSED** | 11 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:50 |

### Metrics > Metrics explorer

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [consultar uma métrica pelo nome](metrics/explorer/01-query-metric-by-name/README.md) | **PASSED** | 14 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:50 |
| 02 | [filtrar por rótulo](metrics/explorer/02-filter-by-label/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:51 |
| 03 | [somar por rótulo](metrics/explorer/03-sum-by-label/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:54 |
| 04 | [unidade no nome e autocompletar](metrics/explorer/04-unit-and-autocomplete/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:51 |
| 05 | [explorer embutido e troca de intervalo](metrics/explorer/05-embedded-explorer-and-range/README.md) | **PASSED** | 14 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:51 |

### Overview

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [KPIs refletem o tráfego enviado](overview/01-kpis-reflect-traffic/README.md) | **PASSED** | 13 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:49 |
| 02 | [serviço crítico na saúde dos serviços](overview/02-critical-service-in-service-health/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:44 |
| 03 | [alerta disparando aparece na faixa de saúde](overview/03-firing-alert-in-health-strip/README.md) | **PASSED** | 17 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:45 |
| 04 | [filtros de ambiente e de período](overview/04-environment-and-period-filters/README.md) | **PASSED** | 20 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:49 |

### Reliability > SLOs

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [criar SLO de disponibilidade pela tela](reliability/slos/01-create-availability-slo-from-ui/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:07 |
| 02 | [números do SLO de latência](reliability/slos/02-latency-slo-numbers/README.md) | **PASSED** | 14 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:08 |
| 03 | [filtrar a lista por texto e por estado](reliability/slos/03-list-filter-by-text-and-state/README.md) | **PASSED** | 25 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:01 |
| 04 | [editar o objetivo e excluir](reliability/slos/04-edit-objective-and-delete/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:08 |

### Settings > AI / MCP

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [módulo desligado, o que a tela mostra](settings/ai-mcp/01-module-off-in-ui/README.md) | **BLOCKED** | 4 ok, 0 failed, 1 notes | 1 | 2026-11-09 03:04 |
| 02 | [API de chaves e /mcp recusam com o módulo desligado](settings/ai-mcp/02-mcp-api-refused/README.md) | **BLOCKED** | 4 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:04 |

### Settings > API keys

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [criar, usar e revogar uma chave pela tela](settings/api-keys/01-create-use-and-revoke/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:04 |
| 02 | [limite de 3 chaves por ambiente](settings/api-keys/02-three-key-limit/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:04 |
| 03 | [filtrar a lista de chaves por ambiente](settings/api-keys/03-filter-by-environment/README.md) | **PASSED** | 13 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:04 |

### Settings > Appearance

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [trocar o tema e mantê-lo](settings/appearance/01-change-theme-and-persist/README.md) | **PASSED WITH NOTES** | 14 ok, 0 failed, 1 notes | 1 | 2026-11-09 03:06 |
| 02 | [atalho de teclado t para trocar o tema](settings/appearance/02-t-shortcut/README.md) | **PASSED** | 9 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:06 |

### Settings > Environments

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [criar um ambiente pela tela, usá-lo no seletor e excluí-lo](settings/environments/01-create-from-ui-and-delete/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:03 |
| 02 | [validação do nome do ambiente](settings/environments/02-name-validation/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:03 |
| 03 | [excluir ambiente com chave ativa é recusado](settings/environments/03-delete-with-active-key/README.md) | **PASSED** | 15 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:04 |

### Settings > Get started

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [cada método mostra o snippet com o endpoint da conta](settings/get-started/01-snippet-for-each-method/README.md) | **PASSED WITH NOTES** | 27 ok, 0 failed, 0 notes | 1 | 2026-11-09 03:02 |
| 02 | [copiar o snippet com um clique](settings/get-started/02-copy-snippet/README.md) | **PASSED** | 9 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:02 |
| 03 | ["Send test data" gera dados que aparecem no APM](settings/get-started/03-test-data-arrives/README.md) | **PASSED** | 16 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:02 |

### Settings > Members

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [convidar um colega e revogar o convite](settings/members/01-invite-and-revoke-invite/README.md) | **PASSED WITH NOTES** | 17 ok, 0 failed, 1 notes | 1 | 2026-11-09 03:04 |
| 02 | [e-mail inválido e convite repetido](settings/members/02-invalid-email-and-repeated-invite/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:05 |
| 03 | [limites de troca de papel](settings/members/03-role-limits/README.md) | **PASSED** | 10 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:05 |

### Settings > Notifications

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [URL inválida explica o erro](settings/notifications/01-invalid-url-explains-error/README.md) | **PASSED WITH NOTES** | 23 ok, 0 failed, 1 notes | 0 | 2026-11-09 03:05 |
| 02 | [canal Slack com teste falhando é explicado](settings/notifications/02-slack-failing-test-explained/README.md) | **PASSED WITH NOTES** | 19 ok, 0 failed, 1 notes | 0 | 2026-11-09 03:41 |
| 03 | [pausar, retomar e excluir um canal](settings/notifications/03-pause-resume-and-delete/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:56 |
| 04 | [webhook genérico valida endereços](settings/notifications/04-generic-webhook/README.md) | **PASSED WITH NOTES** | 35 ok, 0 failed, 1 notes | 1 | 2026-11-09 03:05 |

### Settings > Data privacy

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [mascarar um padrão próprio](settings/privacy/01-mask-custom-pattern/README.md) | **PASSED** | 21 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:05 |
| 02 | [hash agrupável de um padrão próprio](settings/privacy/02-groupable-hash/README.md) | **PASSED** | 20 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:05 |
| 03 | [descartar um atributo sensível](settings/privacy/03-drop-attribute/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:06 |
| 04 | [validação dos campos e alteração não salva](settings/privacy/04-validation-and-unsaved-change/README.md) | **PASSED WITH NOTES** | 24 ok, 0 failed, 1 notes | 0 | 2026-11-09 03:06 |

### Settings > Usage & billing

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [uso do mês acompanha a ingestão](settings/usage/01-month-reflects-ingestion/README.md) | **PASSED** | 14 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:07 |
| 02 | [plano atual e tabela de planos](settings/usage/02-current-plan-and-plans-table/README.md) | **PASSED** | 13 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:07 |

### Synthetics > Probe modules

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [lista dos módulos built-in](synthetics/probe-modules/01-built-in-modules/README.md) | **PASSED** | 19 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:00 |
| 02 | [criar um módulo pela tela](synthetics/probe-modules/02-create-module-from-ui/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:00 |
| 03 | [usar um módulo custom num probe](synthetics/probe-modules/03-use-module-in-probe/README.md) | **PASSED** | 24 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:01 |
| 04 | [excluir um módulo e nome reservado](synthetics/probe-modules/04-delete-module-and-reserved-name/README.md) | **PASSED WITH NOTES** | 17 ok, 0 failed, 1 notes | 0 | 2026-11-09 03:01 |

### Synthetics > Probes

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [criar um probe HTTP pela tela](synthetics/probes/01-create-http-probe-from-ui/README.md) | **PASSED** | 23 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:01 |
| 02 | [probe para host inexistente fica fora do ar](synthetics/probes/02-probe-with-missing-host-goes-down/README.md) | **PASSED** | 31 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:01 |
| 03 | [editar o intervalo de um probe](synthetics/probes/03-edit-interval/README.md) | **PASSED** | 31 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:42 |
| 04 | [pausar e excluir um probe](synthetics/probes/04-pause-and-delete/README.md) | **PASSED WITH NOTES** | 20 ok, 0 failed, 1 notes | 0 | 2026-11-09 03:02 |
| 05 | [filtrar a lista de probes](synthetics/probes/05-filter-the-list/README.md) | **PASSED** | 18 ok, 0 failed, 0 notes | 0 | 2026-11-09 03:02 |

### Telemetry > Telemetry flow

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [rota e menu com o módulo desligado](telemetry/flow/01-module-off-route-and-menu/README.md) | **BLOCKED** | 6 ok, 0 failed, 1 notes | 1 | 2026-11-09 02:49 |
| 02 | [API e busca com o módulo desligado](telemetry/flow/02-module-off-api-and-search/README.md) | **BLOCKED** | 8 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:49 |

### Telemetry > Schema changes

| # | Scenario | Verdict | Checks | Defects | Run (UTC) |
|---|---|---|---|---|---|
| 01 | [rota e menu com o módulo desligado](telemetry/schema/01-module-off-route-and-menu/README.md) | **BLOCKED** | 6 ok, 0 failed, 1 notes | 1 | 2026-11-09 02:49 |
| 02 | [API e busca com o módulo desligado](telemetry/schema/02-module-off-api-and-search/README.md) | **BLOCKED** | 9 ok, 0 failed, 0 notes | 0 | 2026-11-09 02:49 |
