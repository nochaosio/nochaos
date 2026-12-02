# Metrics > Metrics explorer: unidade no nome e autocompletar

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:51 UTC (run `s6af13535012`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/metrics/explorer/04-unidade-e-autocompletar/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 15 verificações ok, 0 falhas, 0 ressalvas de UX | 12 s

## Objetivo

Quem enviou `payload.tamanho` em `By` precisa achar o nome Prometheus (`_bytes`): o autocompletar da consulta lista o nome certo, o nome sem sufixo não tem dados, e o contador ganha `_total`.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Celular 390 px

## Passos

1. Enviar `qa.s_<RUN>.payload.tamanho` (By, 2048) e o contador `qa.s_<RUN>.pedidos`
2. Abrir Metrics explorer no celular
3. Conferir as opções do autocompletar (datalist) da consulta
4. Consultar o nome sem sufixo `qa_s_<RUN>_payload_tamanho`
5. Consultar `qa_s_<RUN>_payload_tamanho_bytes`

## Entrada (valores exatos)

- gauge `By` = 2048
- soma cumulativa `{request}`

`<RUN>` nesta execução: `s6af13535012`.

## Resultado esperado

1. autocompletar inclui `..._payload_tamanho_bytes` e `..._pedidos_total`
2. sem sufixo: "No data"
3. `_bytes`: 1 series (API 2048)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas aceitas (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | API: séries no VictoriaMetrics (2 filas, contador 2700) | ok |  |
| 4 | API | API: _bytes = 2048 | ok | [{"m":{"__name__":"qa_s_s6af13535012_payload_tamanho_bytes","cloud_region":"sa-east-1","deployment_environment_name":"qa-scn","scope_name":"nochaos-e2e","scope_version":"unknown","service_name":"qa-s-s6af13535012- |
| 5 | UX | abrir /metrics: utilizável em < 5 s | ok | 2.5 s |
| 6 | Tela | tela mostra Result | ok |  |
| 7 | Tela | autocompletar oferece o nome com _bytes | ok | 36 nomes |
| 8 | Tela | autocompletar oferece o contador com _total | ok | qa_s_s6af13535012_pedidos_total |
| 9 | Tela | digitar "qa_s_s6af13535012_payload_tamanho" em "textarea[aria-label="Query"]" | ok |  |
| 10 | Tela | nome sem sufixo de unidade: sem dados | ok |  |
| 11 | Tela | digitar "qa_s_s6af13535012_payload_tamanho_bytes" em "textarea[aria-label="Query"]" | ok |  |
| 12 | Tela | nome com _bytes: 1 série | ok |  |
| 13 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 14 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 15 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)
- lacuna: o explorer do celular não mostra a unidade no eixo (formatUnit("short")); Datadog/New Relic exibem a unidade da métrica

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Métrica em By consultada como _bytes: [results/01-unidade-bytes.png](results/01-unidade-bytes.png)

  ![Métrica em By consultada como _bytes](results/01-unidade-bytes.png)
- Saída completa: [results/result.json](results/result.json)
