# Events > Event explorer: SQL inválido e escrita recusada

> Teste de mesa gerado por `test.mjs` a partir da execução real contra https://nochaos.io
> em 2026-11-09 02:54 UTC (run `s6af135f9006`, conta `e2e-tests`, plano Pro).
> Para reexecutar: `node qa/scenarios/events/explorer/05-sql-invalido-e-escrita-recusada/test.mjs` (na raiz do repositório).

**Veredito: PASSOU** | 29 verificações ok, 0 falhas, 0 ressalvas de UX | 22 s

## Objetivo

O console é somente leitura: um erro de sintaxe e um INSERT/DROP aparecem como mensagem de erro legível, sem quebrar a tela nem apagar dados.

## Pré-condições

1. Conta `e2e-tests` com sessão

## Passos

1. Abrir Events > aba SQL
2. Executar `SELEC event_type FROM oop.events`
3. Executar `INSERT INTO oop.events (event_type) VALUES ('qa-s')`
4. Executar `DROP TABLE oop.events`
5. Executar `SELECT name FROM system.users`
6. Executar `SELECT count() FROM oop.events` para conferir que a tabela segue lá

## Entrada (valores exatos)

- consultas acima

`<RUN>` nesta execução: `s6af135f9006`.

## Resultado esperado

1. Cada uma: faixa de erro com a mensagem (sem "Results")
2. API responde 400 para as 4
3. Consulta final executa (1 rows)

## Resultado obtido

| # | Tipo | Verificação | Resultado | Detalhe |
|---|---|---|---|---|
| 1 | API | sign in as e2e-tests | ok | HTTP 200  |
| 2 | API | API: sintaxe recusado (400) | ok | HTTP 400 Code: 62. DB::Exception: Syntax error: failed at position 1 (SELEC): SELEC event_type FROM oop.event |
| 3 | API | API: INSERT recusado (400) | ok | HTTP 400 Code: 497. DB::Exception: grafana: Not enough privileges. To execute this query, it's necessary to h |
| 4 | API | API: DROP recusado (400) | ok | HTTP 400 Code: 497. DB::Exception: grafana: Not enough privileges. To execute this query, it's necessary to h |
| 5 | API | API: system.users recusado (400) | ok | HTTP 400 Code: 497. DB::Exception: grafana: Not enough privileges. To execute this query, it's necessary to h |
| 6 | UX | abrir /events: utilizável em < 5 s | ok | 2.5 s |
| 7 | Tela | tela mostra Query | ok |  |
| 8 | Tela | digitar "SELEC event_type FROM oop.events" em "#main textarea" | ok |  |
| 9 | Tela | clicar em "Run" | ok |  |
| 10 | Tela | sintaxe: mensagem de erro na tela | ok | Code: 62. DB::Exception: Syntax error: failed at position 1 (SELEC): SELEC event_type FROM oop.events. Expected one of: Query, Query with output, EXPLAIN, EXPLA |
| 11 | UX | sintaxe: mensagem explica o motivo | ok | Code: 62. DB::Exception: Syntax error: failed at position 1 (SELEC): SELEC event_type FROM oop.event |
| 12 | Tela | digitar "INSERT INTO oop.events (event_type) VALUES ('qa-s')" em "#main textarea" | ok |  |
| 13 | Tela | clicar em "Run" | ok |  |
| 14 | Tela | INSERT: mensagem de erro na tela | ok | Code: 497. DB::Exception: grafana: Not enough privileges. To execute this query, it's necessary to have the grant INSERT(event_type) ON oop.events. (ACCESS_DENI |
| 15 | UX | INSERT: mensagem explica o motivo | ok | Code: 497. DB::Exception: grafana: Not enough privileges. To execute this query, it's necessary to h |
| 16 | Tela | digitar "DROP TABLE oop.events" em "#main textarea" | ok |  |
| 17 | Tela | clicar em "Run" | ok |  |
| 18 | Tela | DROP: mensagem de erro na tela | ok | Code: 497. DB::Exception: grafana: Not enough privileges. To execute this query, it's necessary to have the grant DROP TABLE ON oop.events. (ACCESS_DENIED) (ver |
| 19 | UX | DROP: mensagem explica o motivo | ok | Code: 497. DB::Exception: grafana: Not enough privileges. To execute this query, it's necessary to h |
| 20 | Tela | digitar "SELECT name FROM system.users" em "#main textarea" | ok |  |
| 21 | Tela | clicar em "Run" | ok |  |
| 22 | Tela | system.users: mensagem de erro na tela | ok | Code: 497. DB::Exception: grafana: Not enough privileges. To execute this query, it's necessary to have the grant SELECT ON system.users. (ACCESS_DENIED) (versi |
| 23 | UX | system.users: mensagem explica o motivo | ok | Code: 497. DB::Exception: grafana: Not enough privileges. To execute this query, it's necessary to h |
| 24 | Tela | digitar "SELECT count() AS n FROM oop.events" em "#main textarea" | ok |  |
| 25 | Tela | clicar em "Run" | ok |  |
| 26 | Tela | consulta de leitura segue funcionando (1 rows) | ok |  |
| 27 | Tela | durante o cenário: sem exceção JavaScript | ok |  |
| 28 | Tela | durante o cenário: sem 5xx da API | ok |  |
| 29 | UX | durante o cenário: sem erros no console nem 4xx | ok |  |

### UI/UX por tela

| Tela | Variante | Utilizável | Dados na tela | Estado de carregando visto | Erros JS/console | APIs falhando | Rolagem horizontal |
|---|---|---|---|---|---|---|---|


## Veredito

**PASSOU**

## Evidências

- INSERT recusado: [results/01-sql-escrita-recusada.png](results/01-sql-escrita-recusada.png)

  ![INSERT recusado](results/01-sql-escrita-recusada.png)
- Saída completa: [results/result.json](results/result.json)
