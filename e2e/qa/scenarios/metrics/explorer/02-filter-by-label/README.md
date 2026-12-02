# Metrics > Metrics explorer: filtrar por rótulo

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:51 UTC (run `s6af13518010`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/metrics/explorer/02-filtrar-por-rotulo/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 15 verificações ok, 0 falhas, 0 ressalvas de UX | 26 s

## Objetivo

Um seletor de rótulo `{queue="sms"}` reduz o resultado a uma série; rótulos do recurso (`service_name`, `cloud_region`) também filtram.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Celular 390 px

## Passos

1. Enviar a gauge com 2 filas
2. Abrir Metrics explorer no celular
3. Consultar `qa_s_<RUN>_fila_tamanho{queue="sms"}`
4. Consultar `qa_s_<RUN>_fila_tamanho{cloud_region="sa-east-1"}`
5. Consultar `qa_s_<RUN>_fila_tamanho{queue="nao-existe"}`

## Entrada (valores exatos)

- emails 10..16, sms 4; recurso `cloud.region=sa-east-1`

`<RUN>` nesta execução: `s6af13518010`.

## Resultado esperado

1. `queue="sms"`: 1 series (API valor 4)
2. `cloud_region`: 2 series
3. rótulo inexistente: "No data for this query in the range."

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas aceitas (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | API: séries no VictoriaMetrics (2 filas, contador 2700) | ok |  |
| 4 | API | API: queue=sms 1 série = 4 | ok | [{"m":{"__name__":"qa_s_s6af13518010_fila_tamanho","cloud_region":"sa-east-1","deployment_environment_name":"qa-scn","queue":"sms","scope_name":"nochaos-e2e","scope_version":"unknown","service_name":"qa-s-s6af1351 |
| 5 | UX | abrir /metrics: utilizável em < 5 s | ok | 2.6 s |
| 6 | Tela | digitar "qa_s_s6af13518010_fila_tamanho{queue="sms"}" em "textarea[aria-label="Query"]" | ok |  |
| 7 | Tela | queue="sms": 1 série | ok |  |
| 8 | Tela | URL contém /queue="sms"/ | ok | /metrics?range=15m&theme=kanagawa&q=qa_s_s6af13518010_fila_tamanho{queue="sms"} |
| 9 | Tela | digitar "qa_s_s6af13518010_fila_tamanho{cloud_region="sa-east-1"}" em "textarea[aria-label="Query"]" | ok |  |
| 10 | Tela | rótulo do recurso cloud_region: 2 séries | ok |  |
| 11 | Tela | digitar "qa_s_s6af13518010_fila_tamanho{queue="nao-existe"}" em "textarea[aria-label="Query"]" | ok |  |
| 12 | Tela | rótulo sem série: "No data" | ok |  |
| 13 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 14 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 15 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Filtro queue="sms": 1 série: [results/01-rotulo-sms.png](results/01-rotulo-sms.png)

  ![Filtro queue="sms": 1 série](results/01-rotulo-sms.png)
- Saída completa: [results/result.json](results/result.json)
