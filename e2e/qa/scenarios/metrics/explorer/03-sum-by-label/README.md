# Metrics > Metrics explorer: somar por rótulo

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:54 UTC (run `s6af135e9004`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/metrics/explorer/03-somar-por-rotulo/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 15 verificações ok, 0 falhas, 0 ressalvas de UX | 17 s

## Objetivo

Agregações PromQL funcionam no explorer: `sum by (route)` dá uma série por rota e `sum` uma só, com valores exatos; um erro de sintaxe é explicado.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`
3. Celular 390 px

## Passos

1. Enviar o contador cumulativo `qa.s_<RUN>.pedidos` com rotas /api/a (0..1800) e /api/b (0..900)
2. Consultar `sum by (route) (last_over_time(qa_s_<RUN>_pedidos_total[5m]))`
3. Consultar `sum(last_over_time(...))`
4. Consultar `sum by (route (` (sintaxe inválida)

## Entrada (valores exatos)

- `/api/a`: 0, 300, ..., 1800
- `/api/b`: 0, 150, ..., 900

`<RUN>` nesta execução: `s6af135e9004`.

## Resultado esperado

1. sum by route: 2 series (API 1800 e 900)
2. sum: 1 series (API 2700)
3. sintaxe inválida: mensagem de erro

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | métricas aceitas (HTTP 200) | ok | HTTP 200 {"partialSuccess":{}} |
| 3 | API | API: séries no VictoriaMetrics (2 filas, contador 2700) | ok |  |
| 4 | API | API: /api/a 1800, /api/b 900 | ok | {"/api/a":1800,"/api/b":900} |
| 5 | API | API: soma 2700 | ok | [{"m":{},"v":2700}] |
| 6 | UX | abrir /metrics: utilizável em < 5 s | ok | 2.5 s |
| 7 | Tela | digitar "sum by (route) (last_over_time(qa_s_s6af135e9004_pedidos_tot" em "textarea[aria-label="Query"]" | ok |  |
| 8 | Tela | sum by (route): 2 séries | ok |  |
| 9 | Tela | digitar "sum(last_over_time(qa_s_s6af135e9004_pedidos_total[5m]))" em "textarea[aria-label="Query"]" | ok |  |
| 10 | Tela | sum: 1 série | ok |  |
| 11 | Tela | digitar "sum by (route (qa_s_s6af135e9004_pedidos_total" em "textarea[aria-label="Query"]" | ok |  |
| 12 | Tela | sintaxe inválida mostra erro | ok | metrics query failed: error when executing query="sum by (route (qa_s_s6af135e9004_pedidos_total" on the time range (start=1794191986000, end=1794192886000, step=60000): ModifierExpr: identList: unexp |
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

- sum by (route): uma série por rota: [results/01-soma-por-rota.png](results/01-soma-por-rota.png)

  ![sum by (route): uma série por rota](results/01-soma-por-rota.png)
- PromQL inválida: [results/02-sintaxe-invalida.png](results/02-sintaxe-invalida.png)

  ![PromQL inválida](results/02-sintaxe-invalida.png)
- Saída completa: [results/result.json](results/result.json)
