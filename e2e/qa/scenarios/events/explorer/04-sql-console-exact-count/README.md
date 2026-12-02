# Events > Event explorer: console SQL com contagem exata

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:54 UTC (run `s6af135e9005`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/events/explorer/04-console-sql-contagem-exata/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 19 verificações ok, 0 falhas, 0 ressalvas de UX | 16 s

## Objetivo

Na aba SQL a pessoa escreve uma agregação sobre os eventos, executa com Run (ou Ctrl+Enter) e vê linhas, colunas e o resumo "N rows" com os números exatos.

## Pré-condições

1. Conta `e2e-tests` com sessão
2. Chave no ambiente `qa-scn`

## Passos

1. Enviar os 21 eventos com `run=qa-s-<RUN>-evsql`
2. Abrir Events e clicar na aba "SQL"
3. Escrever a consulta de contagem e receita por tipo
4. Clicar em "Run"
5. Conferir a tabela e o resumo

## Entrada (valores exatos)

`SELECT event_type, count() AS n, sum(toFloat64OrZero(toString(body.amount))) AS revenue FROM oop.events WHERE toString(body.run) = '<run>' GROUP BY event_type ORDER BY event_type`

`<RUN>` nesta execução: `s6af135e9005`.

## Resultado esperado

1. URL `tab=sql`
2. 4 rows: checkout 10 / 550, deploy 1 / 0, payment 4 / 399.6, signup 6 / 0
3. cabeçalho com colunas event_type, n, revenue

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | 21 eventos NDJSON aceitos (HTTP 200) | ok | HTTP 200  |
| 3 | API | API: 4 tipos somando 21 | ok | [{"event_type":"qa.qa-s-s6af135e9005-evsql.checkout.completed","n":10,"revenue":550},{"event_type":"qa.qa-s-s6af135e9005-evsql.deploy.finished","n":1,"revenue":0},{"event_type":"qa.qa-s-s6af135e9005-evsql.payment.failed" |
| 4 | UX | abrir /events: utilizável em < 5 s | ok | 2.8 s |
| 5 | Tela | clicar em "SQL" | ok |  |
| 6 | Tela | URL contém /tab=sql/ | ok | /events?range=15m&theme=kanagawa&tab=sql |
| 7 | Tela | digitar "SELECT event_type, count() AS n, sum(toFloat64OrZero(toStrin" em "#main textarea" | ok |  |
| 8 | Tela | clicar em "Run" | ok |  |
| 9 | Tela | tela mostra 4 rows, qa.qa-s-s6af135e9005-evsql.user.signup | ok |  |
| 10 | Tela | checkout: 10 e 550 | ok | ["10","550"] |
| 11 | Tela | payment.failed: 4 e 399.6 | ok | ["4","399.6"] |
| 12 | Tela | signup 6, deploy 1 | ok | [["qa.qa-s-s6af135e9005-evsql.checkout.completed","10"],["qa.qa-s-s6af135e9005-evsql.deploy.finished","1"],["qa.qa-s-s6af135e9005-evsql.payment.failed","4"],["qa.qa-s-s6af135e9005-evsql.user.signup","6"]] |
| 13 | Tela | colunas event_type, n, revenue | ok | EVENT_TYPE,N,REVENUE |
| 14 | Tela | digitar "SELECT count() AS total FROM oop.events WHERE toString(body." em "#main textarea" | ok |  |
| 15 | Tela | Ctrl+Enter executa a consulta (1 rows) | ok |  |
| 16 | Tela | total = 21 | ok | 21 |
| 17 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 18 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 19 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

Observações da execução:

- chave de API: compartilhada do run (oop_y5OF6i, ambiente qa-scn)

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- Resultado da agregação: [results/01-sql-resultado.png](results/01-sql-resultado.png)

  ![Resultado da agregação](results/01-sql-resultado.png)
- Saída completa: [results/result.json](results/result.json)
