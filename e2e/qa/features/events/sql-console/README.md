# Events > SQL console

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-05 23:41 UTC (run `q6aed13a9`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/features/events/sql-console/test.mjs` (na raiz do repositório).

**Veredito: PASSOU COM RESSALVAS** | 22 verificações ok, 0 falhas, 1 ressalvas de UX | 22 s

## Objetivo

Verificar agregações SQL sobre campos JSON dos eventos, caminhos aninhados, bloqueio de escrita e de tabelas de sistema, e o limite de 1000 linhas.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-feat`

## Passos

1. Enviar os 21 eventos de Events > Event explorer com `run=qasql-<RUN>`
2. POST `/api/events/sql` com agregação por event_type e soma de `body.amount`
3. Caminho aninhado `body.customer.country`
4. INSERT, DROP, `system.users`, `numbers(100000)` e consulta vazia
5. Abrir `/events?tab=sql`, executar a consulta pela tela e recortar o resultado

## Entrada (valores exatos)

`SELECT event_type, count() AS n, sum(toFloat64OrZero(toString(body.amount))) AS revenue FROM oop.events WHERE toString(body.run) = 'qasql-<RUN>' GROUP BY event_type ORDER BY event_type`

`<RUN>` nesta execução: `q6aed13a9`.

## Resultado esperado

1. checkout.completed n=10 revenue=550; payment.failed revenue=399,6
2. país BR 4, US 6
3. INSERT/DROP/system recusados com 400
4. 1000 linhas e `truncated=true`
5. consulta vazia 400
6. Tela executa e mostra as linhas

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | 21 eventos NDJSON aceitos (HTTP 200) | ok | HTTP 200  |
| 3 | API | agregação: checkout n=10, revenue=550 | ok | {"event_type":"qa.qasql-q6aed13a9.checkout.completed","n":10,"revenue":550} |
| 4 | API | agregação: payment.failed revenue 399,6 | ok | 399.6 |
| 5 | API | resposta traz colunas e estatísticas | ok |  |
| 6 | API | caminho aninhado: BR 4, US 6 | ok | [{"country":"BR","n":4},{"country":"US","n":6}] |
| 7 | API | INSERT recusado (400) | ok | HTTP 400 Code: 497. DB::Exception: grafana: Not enough privileges. To execute this query, |
| 8 | API | DROP recusado (400) | ok | HTTP 400 Code: 497. DB::Exception: grafana: Not enough privileges. To execute this query, |
| 9 | API | system.users recusado (400) | ok | HTTP 400 Code: 497. DB::Exception: grafana: Not enough privileges. To execute this query, |
| 10 | API | vazia recusado (400) | ok | HTTP 400 query is empty |
| 11 | API | limite 1000 linhas com truncated | ok | 1000 true |
| 12 | Tela | SQL console: renderiza sem erro de tela | ok | 1025 chars, em /events |
| 13 | Tela | SQL console: mostra os dados enviados | ok | qa.qasql-q6aed13a9.user.signup |
| 14 | UX | SQL console [dark]: sem erros no console | ok |  |
| 15 | UX | SQL console [dark]: sem chamadas de API falhando | ok |  |
| 16 | UX | SQL console [dark]: utilizável em < 5 s | ok | 0.5 s, dados em 3.6 s |
| 17 | UX | SQL console [light]: sem erros no console | ok |  |
| 18 | UX | SQL console [light]: sem chamadas de API falhando | ok |  |
| 19 | UX | SQL console [light]: utilizável em < 5 s | ressalva | 5.1 s, dados em 8.2 s |
| 20 | UX | SQL console [mobile]: sem erros no console | ok |  |
| 21 | UX | SQL console [mobile]: sem chamadas de API falhando | ok |  |
| 22 | UX | SQL console [mobile]: utilizável em < 5 s | ok | 0.3 s, dados em 3.4 s |
| 23 | UX | SQL console [390px]: sem rolagem horizontal | ok | 0px |

Observações da execução:

- chave de API: compartilhada do run (oop_gHg7lN, ambiente qa-feat)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|
| `/events?tab=sql&range=15m` | desktop, tema escuro | 0.5 s | 3.6 s | não | 0 | 0 | - |
| `/events?tab=sql&range=15m` | desktop, tema claro | 5.1 s | 8.2 s | sim | 0 | 0 | - |
| `/events?tab=sql&range=15m` | celular 390 px | 0.3 s | 3.4 s | sim | 0 | 0 | 0 px |

## Veredito

**PASSOU COM RESSALVAS**

## Evidências

- Resultado da consulta executada pela tela: [results/01-sql-resultado.png](results/01-sql-resultado.png)

  ![Resultado da consulta executada pela tela](results/01-sql-resultado.png)
- Editor SQL: [results/02-sql-editor.png](results/02-sql-editor.png)

  ![Editor SQL](results/02-sql-editor.png)
- Resultado da consulta executada pela tela (tema claro): [results/03-sql-resultado-light.png](results/03-sql-resultado-light.png)

  ![Resultado da consulta executada pela tela (tema claro)](results/03-sql-resultado-light.png)
- Resultado da consulta executada pela tela (celular 390 px): [results/04-sql-resultado-mobile.png](results/04-sql-resultado-mobile.png)

  ![Resultado da consulta executada pela tela (celular 390 px)](results/04-sql-resultado-mobile.png)
- Saída completa: [results/result.json](results/result.json)
